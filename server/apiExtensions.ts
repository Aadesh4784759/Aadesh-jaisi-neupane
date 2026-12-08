import type { Express, Request, Response, NextFunction, RequestHandler } from 'express';
import {
  AccountSecurityState,
  getOwnerTelemetryOverview,
  invalidateAccountSecurityCache,
  recordTelemetryEvent,
  resolveAccountSecurityState,
  resolveAccountSecurityStore,
  revokeFirebaseRefreshTokensBestEffort,
  trackUserSessionFromRequest,
} from './accountSecurityService';
import {
  consumeUnifiedFeatureQuota,
  estimateTokenCountFromText,
  estimateUsageCostUsd,
  getUtcDateKey,
  getUserUsageLedgerSummary,
  MeteredFeatureType,
  resolveUsageLedgerStore,
} from './aiQuotaService';
import {
  broadcastNotificationToUsers,
  emitNotification,
  resolveNotificationStore,
} from './notificationService';
import {
  isBillingEnabled,
  ownerGrantUserPlan,
  processVerifiedBillingWebhook,
  resolveSubscriptionStore,
  SUBSCRIPTION_PLANS,
} from './subscriptionService';
import {
  createSupportTicket,
  listAllSupportTickets,
  listFeatureFlags,
  listProviderConfigs,
  listUserSupportTickets,
  replySupportTicket,
  upsertFeatureFlag,
  upsertProviderConfig,
} from './platformServices';
import {
  classifyFirebaseAdminError,
  getAdminDbService,
  recordOwnerAuditAction,
} from './firebaseAdmin';

export interface AuthUserLike {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified: boolean;
  isOwnerAdmin: boolean;
}

export interface ExtensionDeps {
  requireAuthenticatedUser: RequestHandler;
  requireAadeshAdmin: RequestHandler;
  invalidateTokenCache?: (uid?: string) => void;
}

export interface ActiveUsageContext {
  uid: string;
  feature: MeteredFeatureType;
  dailyDocId: string;
  monthlyDocId: string;
  dateUtc: string;
  monthUtc: string;
  startTime: number;
}

export function getDailyLimitForFeature(
  planTier: 'free' | 'pro' | 'enterprise',
  feature: MeteredFeatureType
): { dailyLimit: number; monthlyLimit?: number } {
  const plan = SUBSCRIPTION_PLANS[planTier] || SUBSCRIPTION_PLANS.free;
  switch (feature) {
    case 'image_generate':
      return { dailyLimit: plan.dailyImageGen };
    case 'image_edit':
      return { dailyLimit: plan.dailyImageEdit };
    case 'image_analyze':
      return { dailyLimit: plan.dailyImageAnalyze };
    case 'voice_tts':
      return { dailyLimit: plan.dailyVoiceTts };
    case 'voice_stt':
      return { dailyLimit: plan.dailyVoiceStt };
    case 'research':
      return { dailyLimit: plan.dailyResearch };
    case 'file_analyze':
      return { dailyLimit: plan.dailyFileAnalyze };
    case 'ai_chat':
    case 'study':
    case 'coding':
    case 'agent':
    case 'automation':
    case 'translate':
    default:
      return { dailyLimit: plan.dailyAiMessages, monthlyLimit: plan.monthlyAiMessages };
  }
}

export async function beginMeteredUsage(
  req: Request,
  feature: MeteredFeatureType
): Promise<ActiveUsageContext | null> {
  const reqAny = req as Request & {
    authUser?: AuthUserLike;
    accountSecurity?: AccountSecurityState;
  };
  const authUser = reqAny.authUser;
  if (!authUser?.uid) return null;

  const security =
    reqAny.accountSecurity ||
    (await resolveAccountSecurityState({
      uid: authUser.uid,
      email: authUser.email,
      isOwnerAdmin: authUser.isOwnerAdmin,
    }));

  const limits = getDailyLimitForFeature(security.planTier, feature);
  const startTime = Date.now();

  const consumed = await consumeUnifiedFeatureQuota({
    uid: authUser.uid,
    feature,
    dailyLimit: limits.dailyLimit,
    monthlyLimit: limits.monthlyLimit,
    bonusCredits: security.bonusCredits,
    onThresholdCrossed: async (thresholdPercent, used, limit) => {
      const category = thresholdPercent >= 100 ? 'quota_exceeded' : 'quota_warning';
      await emitNotification({
        userId: authUser.uid,
        category,
        priority: thresholdPercent >= 100 ? 'critical' : 'warning',
        title:
          thresholdPercent >= 100
            ? `Daily ${feature.replace(/_/g, ' ')} limit reached`
            : `${thresholdPercent}% of daily ${feature.replace(/_/g, ' ')} quota used`,
        message: `You have used ${used} of ${limit} UTC requests for ${feature.replace(/_/g, ' ')}.`,
        actionTab: 'settings',
        dedupeKey: `quota_${thresholdPercent}_${feature}_${getUtcDateKey()}`,
      });
    },
  });

  return {
    uid: authUser.uid,
    feature,
    dailyDocId: consumed.dailyDocId,
    monthlyDocId: consumed.monthlyDocId,
    dateUtc: consumed.dateUtc,
    monthUtc: consumed.monthUtc,
    startTime,
  };
}

export async function finalizeMeteredUsage(
  ctx: ActiveUsageContext | null,
  params: {
    success: boolean;
    route: string;
    provider?: string;
    modelUsed?: string;
    inputText?: string;
    outputText?: string;
    statusCode?: number;
    errorCode?: string;
  }
): Promise<void> {
  if (!ctx) return;
  const ledger = resolveUsageLedgerStore();
  if (!params.success) {
    await ledger
      .rollbackFeatureIncrement({
        dailyDocId: ctx.dailyDocId,
        monthlyDocId: ctx.monthlyDocId,
        feature: ctx.feature,
      })
      .catch(() => {});
  } else {
    const inputTokens = estimateTokenCountFromText(params.inputText || '');
    const outputTokens = estimateTokenCountFromText(params.outputText || '');
    const estimatedCostUsd = estimateUsageCostUsd({
      provider: params.provider,
      inputTokens,
      outputTokens,
      feature: ctx.feature,
    });
    await ledger
      .reconcileUsage({
        dailyDocId: ctx.dailyDocId,
        monthlyDocId: ctx.monthlyDocId,
        uid: ctx.uid,
        dateUtc: ctx.dateUtc,
        monthUtc: ctx.monthUtc,
        provider: params.provider,
        inputTokens,
        outputTokens,
        estimatedCostUsd,
      })
      .catch(() => {});
  }

  await recordTelemetryEvent({
    uid: ctx.uid,
    route: params.route,
    method: 'POST',
    statusCode: params.statusCode ?? (params.success ? 200 : 500),
    latencyMs: Math.max(0, Date.now() - ctx.startTime),
    ...(params.provider ? { provider: params.provider } : {}),
    ...(params.modelUsed ? { modelUsed: params.modelUsed } : {}),
    ...(params.errorCode ? { errorCode: params.errorCode } : {}),
  });
}

export function registerPlatformApiExtensions(app: Express, deps: ExtensionDeps): void {
  const { requireAuthenticatedUser, requireAadeshAdmin } = deps;

  // =========================================================================
  // 1. USAGE & QUOTA SUMMARY (Server-Verified)
  // =========================================================================
  app.get('/api/usage/summary', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const security = await resolveAccountSecurityState({
      uid: authUser.uid,
      email: authUser.email,
      isOwnerAdmin: authUser.isOwnerAdmin,
    });
    const plan = SUBSCRIPTION_PLANS[security.planTier] || SUBSCRIPTION_PLANS.free;
    const summary = await getUserUsageLedgerSummary({
      uid: authUser.uid,
      planTier: security.planTier,
      dailyLimits: plan,
      bonusCredits: security.bonusCredits,
    });
    res.json({
      ok: true,
      accountStatus: security.status,
      role: security.role,
      plan,
      ...summary,
    });
  });

  // =========================================================================
  // 2. NOTIFICATIONS CENTER (In-App + Deduplicated Alerts + Delivery Status)
  // =========================================================================
  app.get('/api/notifications', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40) || 40));
    try {
      const items = await resolveNotificationStore().list(authUser.uid, limit);
      const unreadCount = items.filter((n) => !n.read).length;
      res.json({ ok: true, notifications: items, unreadCount });
    } catch {
      res.json({ ok: true, notifications: [], unreadCount: 0 });
    }
  });

  app.post('/api/notifications/:id/read', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const id = String(req.params.id || '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'Notification ID is required.' });
      return;
    }
    try {
      const ok = await resolveNotificationStore().markRead(authUser.uid, id);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'Notification not found.' });
        return;
      }
      await resolveNotificationStore()
        .recordDelivery({
          id: `del_read_${id}_${Date.now()}`,
          notificationId: id,
          userId: authUser.uid,
          channel: 'in_app',
          status: 'read',
          timestamp: new Date().toISOString(),
        })
        .catch(() => {});
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Unable to mark notification read.' });
    }
  });

  app.post('/api/notifications/read-all', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    try {
      const marked = await resolveNotificationStore().markAllRead(authUser.uid);
      res.json({ ok: true, marked });
    } catch {
      res.json({ ok: true, marked: 0 });
    }
  });

  app.delete('/api/notifications/:id', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const id = String(req.params.id || '').trim();
    try {
      const ok = await resolveNotificationStore().remove(authUser.uid, id);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'Notification not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Unable to delete notification.' });
    }
  });

  // =========================================================================
  // 3. SUBSCRIPTIONS & BILLING (Scaffolded behind BILLING_ENABLED=false)
  // =========================================================================
  app.get('/api/billing/plans', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const security = await resolveAccountSecurityState({
      uid: authUser.uid,
      email: authUser.email,
      isOwnerAdmin: authUser.isOwnerAdmin,
    });
    const subStore = resolveSubscriptionStore();
    const [subscription, invoices, payments] = await Promise.all([
      subStore.getSubscription(authUser.uid).catch(() => null),
      subStore.listInvoices(authUser.uid).catch(() => []),
      subStore.listPayments(authUser.uid).catch(() => []),
    ]);

    res.json({
      ok: true,
      billingEnabled: isBillingEnabled(),
      currentTier: security.planTier,
      plans: Object.values(SUBSCRIPTION_PLANS),
      subscription: subscription || {
        userId: authUser.uid,
        planTier: security.planTier,
        status: authUser.isOwnerAdmin ? 'owner_granted' : 'active',
        billingCycle: 'none',
        currentPeriodStart: new Date().toISOString(),
        provider: authUser.isOwnerAdmin ? 'owner_override' : 'none',
        updatedAt: new Date().toISOString(),
      },
      invoices,
      payments,
    });
  });

  app.post('/api/billing/checkout', requireAuthenticatedUser, async (_req: Request, res: Response): Promise<void> => {
    if (!isBillingEnabled()) {
      res.status(503).json({
        ok: false,
        code: 'BILLING_DISABLED',
        billingEnabled: false,
        error:
          'Paid checkout is currently disabled by platform policy (BILLING_ENABLED=false). No charges are active; contact the platform owner for Pro access.',
      });
      return;
    }
    res.status(501).json({
      ok: false,
      code: 'PAYMENT_PROVIDER_UNCONFIGURED',
      error: 'External checkout gateway session provider is not yet linked.',
    });
  });

  app.post('/api/billing/webhook', async (req: Request, res: Response): Promise<void> => {
    const sigHeader = String(req.headers['x-aadesh-signature'] || req.headers['stripe-signature'] || '');
    const rawPayload =
      typeof (req as any).rawBody === 'string'
        ? (req as any).rawBody
        : JSON.stringify(req.body || {});
    const outcome = await processVerifiedBillingWebhook({
      rawPayload,
      signatureHeader: sigHeader,
    });
    if (!outcome.ok) {
      res.status(outcome.status).json({ ok: false, code: outcome.code, error: outcome.error });
      return;
    }
    res.json({ ok: true, subscription: outcome.applied });
  });

  // =========================================================================
  // 4. SECURITY & DEVICE SESSIONS + DATA EXPORT + ACCOUNT DELETION
  // =========================================================================
  app.post('/api/sessions/heartbeat', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const ua = String(req.headers['user-agent'] || 'Unknown Device');
    const ip = String(req.ip || req.socket?.remoteAddress || 'Unknown');
    const clientSessionKey =
      typeof req.body?.clientSessionKey === 'string' ? req.body.clientSessionKey.slice(0, 64) : undefined;
    const { session, isNewDevice } = await trackUserSessionFromRequest({
      uid: authUser.uid,
      userAgent: ua,
      ip,
      clientSessionKey,
    });
    if (isNewDevice) {
      await emitNotification({
        userId: authUser.uid,
        category: 'security_login',
        priority: 'info',
        title: `New sign-in from ${session.deviceLabel}`,
        message: `Verified session started (${session.ipMasked}). Review Active Sessions in Settings if unfamiliar.`,
        actionTab: 'settings',
        dedupeKey: `login_${session.id}_${getUtcDateKey()}`,
      });
    }
    res.json({ ok: true, session, isNewDevice });
  });

  app.get('/api/sessions', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const sessions = await resolveAccountSecurityStore()
      .listSessions(authUser.uid)
      .catch(() => []);
    res.json({ ok: true, sessions });
  });

  app.delete('/api/sessions/:sessionId', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const sid = String(req.params.sessionId || '').trim();
    const revoked = await resolveAccountSecurityStore()
      .revokeSession(authUser.uid, sid)
      .catch(() => false);
    if (!revoked) {
      res.status(404).json({ ok: false, error: 'Session not found or already revoked.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/sessions/revoke-others', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const keepSessionId = String(req.body?.currentSessionId || '').trim();
    const count = await resolveAccountSecurityStore()
      .revokeOtherSessions(authUser.uid, keepSessionId)
      .catch(() => 0);
    await revokeFirebaseRefreshTokensBestEffort(authUser.uid);
    res.json({ ok: true, revokedCount: count });
  });

  app.get('/api/account/export', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const security = await resolveAccountSecurityState({
      uid: authUser.uid,
      email: authUser.email,
      isOwnerAdmin: authUser.isOwnerAdmin,
    });
    let profile: Record<string, unknown> | null = null;
    let projects: any[] = [];
    try {
      const db = await getAdminDbService();
      const [uDoc, projSnap] = await Promise.all([
        db.collection('users').doc(authUser.uid).get(),
        db.collection('users').doc(authUser.uid).collection('projects').limit(100).get(),
      ]);
      profile = uDoc.exists ? (uDoc.data() as Record<string, unknown>) : null;
      projects = projSnap.docs.map((d) => d.data());
    } catch {
      // Fallback gracefully when Admin IAM unavailable
    }

    const [sessions, notifications, tickets] = await Promise.all([
      resolveAccountSecurityStore().listSessions(authUser.uid).catch(() => []),
      resolveNotificationStore().list(authUser.uid, 100).catch(() => []),
      listUserSupportTickets(authUser.uid).catch(() => []),
    ]);

    res.json({
      ok: true,
      exportedAt: new Date().toISOString(),
      account: {
        uid: authUser.uid,
        email: authUser.email,
        status: security.status,
        planTier: security.planTier,
        role: security.role,
      },
      profile,
      projects,
      sessions,
      notifications,
      supportTickets: tickets,
    });
  });

  app.post('/api/account/delete', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    if (authUser.isOwnerAdmin) {
      res.status(403).json({
        ok: false,
        code: 'OWNER_ACCOUNT_PROTECTED',
        error: 'The verified platform owner account cannot be deleted via self-service.',
      });
      return;
    }
    if (String(req.body?.confirmText || '').trim().toUpperCase() !== 'DELETE') {
      res.status(400).json({
        ok: false,
        error: 'Type DELETE to confirm permanent account deletion.',
      });
      return;
    }
    try {
      await resolveAccountSecurityStore().deleteUserAccountData?.(authUser.uid);
      invalidateAccountSecurityCache(authUser.uid);
      deps.invalidateTokenCache?.(authUser.uid);
      res.json({ ok: true, deleted: true });
    } catch (err: any) {
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.message,
      });
    }
  });

  // =========================================================================
  // 5. SUPPORT & HELP DESK TICKETS (Also accessible to suspended users)
  // =========================================================================
  app.get('/api/support/tickets', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    try {
      const tickets = await listUserSupportTickets(authUser.uid);
      res.json({ ok: true, tickets });
    } catch {
      res.json({ ok: true, tickets: [] });
    }
  });

  app.post('/api/support/tickets', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    const categoryRaw = String(req.body?.category || 'other').trim();
    const category = [
      'account_appeal',
      'billing',
      'bug_report',
      'feature_request',
      'ai_quality',
      'other',
    ].includes(categoryRaw)
      ? (categoryRaw as any)
      : 'other';

    if (subject.length < 3 || message.length < 10) {
      res.status(400).json({
        ok: false,
        error: 'Please enter a descriptive subject and at least 10 characters in your message.',
      });
      return;
    }

    try {
      const ticket = await createSupportTicket({
        userId: authUser.uid,
        userEmail: authUser.email,
        userName: authUser.displayName,
        subject,
        category,
        message,
        diagnosticRef: typeof req.body?.diagnosticRef === 'string' ? req.body.diagnosticRef : undefined,
      });
      res.status(201).json({ ok: true, ticket });
    } catch (err: any) {
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.message,
      });
    }
  });

  // Public/authenticated feature flags list (read-only)
  app.get('/api/features', requireAuthenticatedUser, async (_req: Request, res: Response): Promise<void> => {
    const flags = await listFeatureFlags();
    res.json({ ok: true, flags });
  });

  // =========================================================================
  // 6. OWNER-ONLY PLATFORM ADMINISTRATION EXTENSIONS
  // =========================================================================
  app.patch(
    '/api/admin/owner/users/:uid/plan',
    requireAadeshAdmin,
    async (req: Request, res: Response): Promise<void> => {
      const actor = (req as Request & { authUser?: AuthUserLike }).authUser!;
      const uid = String(req.params.uid || '').trim();
      const rawTier = String(req.body?.planTier || '').trim().toLowerCase();
      const reason = String(req.body?.reason || '').trim();
      if (!['free', 'pro', 'enterprise'].includes(rawTier)) {
        res.status(400).json({ ok: false, error: 'planTier must be free, pro, or enterprise.' });
        return;
      }
      if (reason.length < 3) {
        res.status(400).json({ ok: false, error: 'Please provide an audit reason (min 3 characters).' });
        return;
      }
      try {
        const sub = await ownerGrantUserPlan({
          targetUid: uid,
          planTier: rawTier as 'free' | 'pro' | 'enterprise',
          actorEmail: actor.email,
          reason,
        });
        await emitNotification({
          userId: uid,
          category: 'subscription_update',
          priority: 'success',
          title: `Subscription updated to ${SUBSCRIPTION_PLANS[sub.planTier].name}`,
          message: `The platform owner updated your workspace plan to ${SUBSCRIPTION_PLANS[sub.planTier].name}.`,
          actionTab: 'settings',
        });
        const auditLog = await recordOwnerAuditAction({
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: uid,
          action: 'plan_override',
          reason,
          afterSnapshot: { planTier: sub.planTier, status: sub.status },
        });
        res.json({ ok: true, subscription: sub, auditLog });
      } catch (err: any) {
        const classified = classifyFirebaseAdminError(err);
        res.status(classified.status).json({ ok: false, code: classified.code, error: classified.message });
      }
    }
  );

  app.patch(
    '/api/admin/owner/users/:uid/quota',
    requireAadeshAdmin,
    async (req: Request, res: Response): Promise<void> => {
      const actor = (req as Request & { authUser?: AuthUserLike }).authUser!;
      const uid = String(req.params.uid || '').trim();
      const reason = String(req.body?.reason || '').trim();
      const resetToday = Boolean(req.body?.resetToday);
      const bonusCredits =
        req.body?.bonusCredits !== undefined ? Math.max(0, Math.min(50000, Number(req.body.bonusCredits) || 0)) : undefined;

      if (reason.length < 3) {
        res.status(400).json({ ok: false, error: 'Please provide an audit reason.' });
        return;
      }

      try {
        if (bonusCredits !== undefined) {
          await resolveAccountSecurityStore().updateUserSecurityDoc(uid, { bonusCredits });
          invalidateAccountSecurityCache(uid);
        }
        if (resetToday) {
          await resolveUsageLedgerStore().resetDailyLedger(uid, getUtcDateKey());
        }
        const auditLog = await recordOwnerAuditAction({
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: uid,
          action: resetToday ? 'quota_reset' : 'quota_bonus',
          reason,
          afterSnapshot: {
            ...(bonusCredits !== undefined ? { bonusCredits } : {}),
            resetToday,
          },
        });
        res.json({ ok: true, bonusCredits, resetToday, auditLog });
      } catch (err: any) {
        const classified = classifyFirebaseAdminError(err);
        res.status(classified.status).json({ ok: false, code: classified.code, error: classified.message });
      }
    }
  );

  app.get('/api/admin/owner/telemetry', requireAadeshAdmin, async (_req: Request, res: Response): Promise<void> => {
    const [telemetry, ledgerDocs] = await Promise.all([
      getOwnerTelemetryOverview(120),
      resolveUsageLedgerStore().listLedgerDocs(200).catch(() => []),
    ]);
    const totalEstimatedCostUsd = Number(
      ledgerDocs
        .filter((d) => d.periodType === 'monthly')
        .reduce((acc, d) => acc + Number(d.estimatedCostUsd || 0), 0)
        .toFixed(4)
    );
    const totalMonthlyTokens = ledgerDocs
      .filter((d) => d.periodType === 'monthly')
      .reduce((acc, d) => acc + Number(d.totalTokens || 0), 0);

    res.json({
      ok: true,
      telemetry,
      usageAggregates: {
        totalEstimatedCostUsd,
        totalMonthlyTokens,
        activeLedgers: ledgerDocs.length,
        ledgers: ledgerDocs.slice(0, 50),
      },
    });
  });

  app.get('/api/admin/owner/billing', requireAadeshAdmin, async (_req: Request, res: Response): Promise<void> => {
    const subStore = resolveSubscriptionStore();
    const [subscriptions, invoices] = await Promise.all([
      subStore.listSubscriptions(100).catch(() => []),
      subStore.listAllInvoices(100).catch(() => []),
    ]);
    const totalRevenueUsd = invoices
      .filter((i) => i.status === 'paid')
      .reduce((acc, i) => acc + Number(i.amountUsd || 0), 0);
    res.json({
      ok: true,
      billingEnabled: isBillingEnabled(),
      totalRevenueUsd,
      subscriptions,
      invoices,
    });
  });

  app.get('/api/admin/owner/flags', requireAadeshAdmin, async (_req: Request, res: Response): Promise<void> => {
    const [flags, providerConfigs] = await Promise.all([
      listFeatureFlags(),
      listProviderConfigs(),
    ]);
    res.json({ ok: true, flags, providerConfigs });
  });

  app.put('/api/admin/owner/flags/:key', requireAadeshAdmin, async (req: Request, res: Response): Promise<void> => {
    const actor = (req as Request & { authUser?: AuthUserLike }).authUser!;
    const key = String(req.params.key || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!key) {
      res.status(400).json({ ok: false, error: 'Feature flag key is required.' });
      return;
    }
    try {
      const saved = await upsertFeatureFlag({
        key,
        label: String(req.body?.label || key).slice(0, 100),
        description: String(req.body?.description || '').slice(0, 300),
        enabled: Boolean(req.body?.enabled),
        rolloutTier: ['all', 'pro', 'enterprise', 'owner_only'].includes(req.body?.rolloutTier)
          ? req.body.rolloutTier
          : 'all',
        updatedAt: new Date().toISOString(),
        updatedBy: actor.email,
      });
      await recordOwnerAuditAction({
        actorUid: actor.uid,
        actorEmail: actor.email,
        targetUid: actor.uid,
        action: 'feature_flag_update',
        reason: String(req.body?.reason || `Updated feature flag ${key}`),
        afterSnapshot: { key: saved.key, enabled: saved.enabled, rolloutTier: saved.rolloutTier },
      });
      res.json({ ok: true, flag: saved });
    } catch (err: any) {
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({ ok: false, code: classified.code, error: classified.message });
    }
  });

  app.put(
    '/api/admin/owner/provider-configs/:providerId',
    requireAadeshAdmin,
    async (req: Request, res: Response): Promise<void> => {
      const actor = (req as Request & { authUser?: AuthUserLike }).authUser!;
      const pid = String(req.params.providerId || '').trim();
      if (!['gemini', 'groq', 'openrouter', 'cloudflare'].includes(pid)) {
        res.status(400).json({ ok: false, error: 'Invalid providerId.' });
        return;
      }
      try {
        const saved = await upsertProviderConfig({
          providerId: pid as any,
          enabled: req.body?.enabled !== false,
          priorityOrder: Math.max(1, Math.min(10, Number(req.body?.priorityOrder || 1))),
          maxRequestsPerMinute: Math.max(1, Math.min(1000, Number(req.body?.maxRequestsPerMinute || 60))),
          allowPaidModels: Boolean(req.body?.allowPaidModels),
          notes: typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 200) : undefined,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.email,
        });
        await recordOwnerAuditAction({
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: actor.uid,
          action: 'provider_config_update',
          reason: String(req.body?.reason || `Updated provider config ${pid}`),
          afterSnapshot: {
            providerId: saved.providerId,
            enabled: saved.enabled,
            priorityOrder: saved.priorityOrder,
          },
        });
        res.json({ ok: true, providerConfig: saved });
      } catch (err: any) {
        const classified = classifyFirebaseAdminError(err);
        res.status(classified.status).json({ ok: false, code: classified.code, error: classified.message });
      }
    }
  );

  app.post(
    '/api/admin/owner/notifications/broadcast',
    requireAadeshAdmin,
    async (req: Request, res: Response): Promise<void> => {
      const actor = (req as Request & { authUser?: AuthUserLike }).authUser!;
      const title = String(req.body?.title || '').trim();
      const message = String(req.body?.message || '').trim();
      const priority = ['info', 'warning', 'critical', 'success'].includes(req.body?.priority)
        ? req.body.priority
        : 'info';

      if (title.length < 3 || message.length < 5) {
        res.status(400).json({ ok: false, error: 'Broadcast title and message are required.' });
        return;
      }

      try {
        let userIds: string[] = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
        if (userIds.length === 0) {
          const db = await getAdminDbService();
          const snap = await db.collection('users').limit(250).get();
          userIds = snap.docs.map((d) => d.id);
        }
        const result = await broadcastNotificationToUsers({
          userIds,
          title,
          message,
          priority,
        });
        const auditLog = await recordOwnerAuditAction({
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: actor.uid,
          action: 'broadcast_notification',
          reason: `Broadcast announcement: ${title}`,
          afterSnapshot: { sentCount: result.sentCount, priority },
        });
        res.json({ ok: true, ...result, auditLog });
      } catch (err: any) {
        const classified = classifyFirebaseAdminError(err);
        res.status(classified.status).json({ ok: false, code: classified.code, error: classified.message });
      }
    }
  );

  app.get('/api/admin/owner/support', requireAadeshAdmin, async (_req: Request, res: Response): Promise<void> => {
    try {
      const tickets = await listAllSupportTickets(120);
      res.json({ ok: true, tickets });
    } catch {
      res.json({ ok: true, tickets: [] });
    }
  });

  app.patch(
    '/api/admin/owner/support/:ticketId',
    requireAadeshAdmin,
    async (req: Request, res: Response): Promise<void> => {
      const actor = (req as Request & { authUser?: AuthUserLike }).authUser!;
      const ticketId = String(req.params.ticketId || '').trim();
      const ownerReply = String(req.body?.ownerReply || '').trim();
      const status = ['open', 'in_review', 'resolved', 'closed'].includes(req.body?.status)
        ? req.body.status
        : 'resolved';

      if (!ownerReply) {
        res.status(400).json({ ok: false, error: 'Reply text is required.' });
        return;
      }

      try {
        const updated = await replySupportTicket({
          ticketId,
          status,
          ownerReply,
          actorEmail: actor.email,
        });
        if (!updated) {
          res.status(404).json({ ok: false, error: 'Support ticket not found.' });
          return;
        }
        await emitNotification({
          userId: updated.userId,
          category: 'support_reply',
          priority: 'info',
          title: `Support reply: ${updated.subject.slice(0, 60)}`,
          message: ownerReply.slice(0, 300),
          actionTab: 'settings',
        });
        await recordOwnerAuditAction({
          actorUid: actor.uid,
          actorEmail: actor.email,
          targetUid: updated.userId,
          action: 'support_reply',
          reason: `Replied to support ticket ${ticketId} (${status})`,
          afterSnapshot: { ticketId, status },
        });
        res.json({ ok: true, ticket: updated });
      } catch (err: any) {
        const classified = classifyFirebaseAdminError(err);
        res.status(classified.status).json({ ok: false, code: classified.code, error: classified.message });
      }
    }
  );
}
