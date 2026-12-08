import { buildApiUrl } from './apiConfig';
import { getAuthHeaders } from './firebase';
import {
  AccountSecuritySummary,
  FeatureFlagItem,
  NotificationItem,
  PlanTier,
  ProviderConfigItem,
  SubscriptionPlanSpec,
  SubscriptionRecord,
  SupportTicketCategory,
  SupportTicketItem,
  UsageSummaryPayload,
  UserSessionItem,
} from '../types';

const CLIENT_SESSION_KEY_STORAGE = 'aadesh_client_device_session_key';

export function getOrCreateClientSessionKey(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_SESSION_KEY_STORAGE);
    if (existing && existing.trim().length >= 8) return existing;
    const next = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(CLIENT_SESSION_KEY_STORAGE, next);
    return next;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<{ ok: boolean; status: number; data: T & { error?: string; code?: string } }> {
  const extraHeaders: Record<string, string> = {};
  if (options.body && !(options.body instanceof FormData)) {
    extraHeaders['Content-Type'] = 'application/json';
  }
  const headers = await getAuthHeaders({
    ...extraHeaders,
    ...((options.headers as Record<string, string>) || {}),
  });
  const response = await fetch(buildApiUrl(path), {
    ...options,
    headers,
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

export async function fetchVerifiedSessionStatus(): Promise<{
  ok: boolean;
  authenticated?: boolean;
  isOwnerAdmin?: boolean;
  accountSecurity?: AccountSecuritySummary;
}> {
  const res = await apiRequest<{
    ok?: boolean;
    authenticated?: boolean;
    isOwnerAdmin?: boolean;
    accountSecurity?: AccountSecuritySummary;
  }>('/api/auth/session');
  return {
    ok: res.ok && Boolean(res.data?.ok),
    authenticated: res.data?.authenticated,
    isOwnerAdmin: res.data?.isOwnerAdmin,
    accountSecurity: res.data?.accountSecurity,
  };
}

export async function fetchUsageSummary(): Promise<UsageSummaryPayload | null> {
  const res = await apiRequest<UsageSummaryPayload>('/api/usage/summary');
  if (!res.ok || !res.data?.daily) return null;
  return res.data;
}

export async function fetchNotifications(limit: number = 40): Promise<{
  notifications: NotificationItem[];
  unreadCount: number;
}> {
  const res = await apiRequest<{ notifications?: NotificationItem[]; unreadCount?: number }>(
    `/api/notifications?limit=${encodeURIComponent(String(limit))}`
  );
  if (!res.ok) return { notifications: [], unreadCount: 0 };
  const notifications = Array.isArray(res.data.notifications) ? res.data.notifications : [];
  return {
    notifications,
    unreadCount: typeof res.data.unreadCount === 'number'
      ? res.data.unreadCount
      : notifications.filter((n) => !n.read).length,
  };
}

export async function markNotificationRead(id: string): Promise<boolean> {
  const res = await apiRequest<{ ok?: boolean }>(
    `/api/notifications/${encodeURIComponent(id)}/read`,
    { method: 'POST' }
  );
  return res.ok;
}

export async function markAllNotificationsRead(): Promise<boolean> {
  const res = await apiRequest<{ ok?: boolean }>('/api/notifications/read-all', {
    method: 'POST',
  });
  return res.ok;
}

export async function deleteNotificationById(id: string): Promise<boolean> {
  const res = await apiRequest<{ ok?: boolean }>(`/api/notifications/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function fetchBillingPlans(): Promise<{
  billingEnabled: boolean;
  currentTier: PlanTier;
  plans: SubscriptionPlanSpec[];
  subscription: SubscriptionRecord | null;
  invoices: any[];
  payments: any[];
} | null> {
  const res = await apiRequest<{
    billingEnabled?: boolean;
    currentTier?: PlanTier;
    plans?: SubscriptionPlanSpec[];
    subscription?: SubscriptionRecord;
    invoices?: any[];
    payments?: any[];
  }>('/api/billing/plans');
  if (!res.ok) return null;
  return {
    billingEnabled: Boolean(res.data.billingEnabled),
    currentTier: res.data.currentTier || 'free',
    plans: Array.isArray(res.data.plans) ? res.data.plans : [],
    subscription: res.data.subscription || null,
    invoices: Array.isArray(res.data.invoices) ? res.data.invoices : [],
    payments: Array.isArray(res.data.payments) ? res.data.payments : [],
  };
}

export async function requestBillingCheckout(planTier: PlanTier): Promise<{
  ok: boolean;
  code?: string;
  error?: string;
}> {
  const res = await apiRequest<{ ok?: boolean; code?: string; error?: string }>(
    '/api/billing/checkout',
    {
      method: 'POST',
      body: JSON.stringify({ planTier }),
    }
  );
  return {
    ok: res.ok && Boolean(res.data?.ok),
    code: res.data?.code,
    error: res.data?.error,
  };
}

export async function sendDeviceSessionHeartbeat(): Promise<{
  session?: UserSessionItem;
  isNewDevice?: boolean;
} | null> {
  const clientSessionKey = getOrCreateClientSessionKey();
  const res = await apiRequest<{ session?: UserSessionItem; isNewDevice?: boolean }>(
    '/api/sessions/heartbeat',
    {
      method: 'POST',
      body: JSON.stringify({ clientSessionKey }),
    }
  );
  if (!res.ok) return null;
  return { session: res.data.session, isNewDevice: res.data.isNewDevice };
}

export async function fetchActiveSessions(): Promise<UserSessionItem[]> {
  const res = await apiRequest<{ sessions?: UserSessionItem[] }>('/api/sessions');
  return res.ok && Array.isArray(res.data.sessions) ? res.data.sessions : [];
}

export async function revokeDeviceSession(sessionId: string): Promise<boolean> {
  const res = await apiRequest<{ ok?: boolean }>(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' }
  );
  return res.ok;
}

export async function revokeOtherDeviceSessions(currentSessionId?: string): Promise<number> {
  const res = await apiRequest<{ revokedCount?: number }>('/api/sessions/revoke-others', {
    method: 'POST',
    body: JSON.stringify({ currentSessionId: currentSessionId || '' }),
  });
  return res.ok ? Number(res.data.revokedCount || 0) : 0;
}

export async function fetchServerAccountExport(): Promise<Record<string, unknown> | null> {
  const res = await apiRequest<Record<string, unknown>>('/api/account/export');
  return res.ok ? res.data : null;
}

export async function requestAccountDeletion(confirmText: string): Promise<{
  ok: boolean;
  error?: string;
  code?: string;
}> {
  const res = await apiRequest<{ ok?: boolean; error?: string; code?: string }>(
    '/api/account/delete',
    {
      method: 'POST',
      body: JSON.stringify({ confirmText }),
    }
  );
  return {
    ok: res.ok && Boolean(res.data?.ok),
    error: res.data?.error,
    code: res.data?.code,
  };
}

export async function fetchMySupportTickets(): Promise<SupportTicketItem[]> {
  const res = await apiRequest<{ tickets?: SupportTicketItem[] }>('/api/support/tickets');
  return res.ok && Array.isArray(res.data.tickets) ? res.data.tickets : [];
}

export async function submitSupportTicket(input: {
  subject: string;
  category: SupportTicketCategory;
  message: string;
  diagnosticRef?: string;
}): Promise<{ ok: boolean; ticket?: SupportTicketItem; error?: string }> {
  const res = await apiRequest<{ ticket?: SupportTicketItem; error?: string }>(
    '/api/support/tickets',
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return {
    ok: res.ok && Boolean(res.data?.ticket),
    ticket: res.data?.ticket,
    error: res.data?.error,
  };
}

export async function fetchFeatureFlagsPublic(): Promise<FeatureFlagItem[]> {
  const res = await apiRequest<{ flags?: FeatureFlagItem[] }>('/api/features');
  return res.ok && Array.isArray(res.data.flags) ? res.data.flags : [];
}

// =========================================================================
// OWNER CONSOLE API EXTENSIONS
// =========================================================================

export async function ownerGrantPlanTier(input: {
  uid: string;
  planTier: PlanTier;
  reason: string;
}): Promise<{ ok: boolean; error?: string; auditLog?: any; subscription?: SubscriptionRecord }> {
  const res = await apiRequest<{ auditLog?: any; subscription?: SubscriptionRecord; error?: string }>(
    `/api/admin/owner/users/${encodeURIComponent(input.uid)}/plan`,
    {
      method: 'PATCH',
      body: JSON.stringify({ planTier: input.planTier, reason: input.reason }),
    }
  );
  return {
    ok: res.ok,
    error: res.data?.error,
    auditLog: res.data?.auditLog,
    subscription: res.data?.subscription,
  };
}

export async function ownerAdjustUserQuota(input: {
  uid: string;
  bonusCredits?: number;
  resetToday?: boolean;
  reason: string;
}): Promise<{ ok: boolean; error?: string; auditLog?: any }> {
  const res = await apiRequest<{ auditLog?: any; error?: string }>(
    `/api/admin/owner/users/${encodeURIComponent(input.uid)}/quota`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        ...(input.bonusCredits !== undefined ? { bonusCredits: input.bonusCredits } : {}),
        resetToday: Boolean(input.resetToday),
        reason: input.reason,
      }),
    }
  );
  return { ok: res.ok, error: res.data?.error, auditLog: res.data?.auditLog };
}

export async function ownerFetchTelemetryOverview(): Promise<{
  telemetry: {
    totalEvents: number;
    errorCount: number;
    avgLatencyMs: number;
    byRoute: Record<string, number>;
    byProvider: Record<string, number>;
    recentEvents: any[];
  };
  usageAggregates: {
    totalEstimatedCostUsd: number;
    totalMonthlyTokens: number;
    activeLedgers: number;
    ledgers: any[];
  };
} | null> {
  const res = await apiRequest<any>('/api/admin/owner/telemetry');
  return res.ok ? res.data : null;
}

export async function ownerFetchBillingOverview(): Promise<{
  billingEnabled: boolean;
  totalRevenueUsd: number;
  subscriptions: SubscriptionRecord[];
  invoices: any[];
} | null> {
  const res = await apiRequest<any>('/api/admin/owner/billing');
  return res.ok ? res.data : null;
}

export async function ownerFetchFlagsAndProviders(): Promise<{
  flags: FeatureFlagItem[];
  providerConfigs: ProviderConfigItem[];
} | null> {
  const res = await apiRequest<{ flags?: FeatureFlagItem[]; providerConfigs?: ProviderConfigItem[] }>(
    '/api/admin/owner/flags'
  );
  if (!res.ok) return null;
  return {
    flags: Array.isArray(res.data.flags) ? res.data.flags : [],
    providerConfigs: Array.isArray(res.data.providerConfigs) ? res.data.providerConfigs : [],
  };
}

export async function ownerSaveFeatureFlag(flag: {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  rolloutTier: 'all' | 'pro' | 'enterprise' | 'owner_only';
  reason?: string;
}): Promise<{ ok: boolean; flag?: FeatureFlagItem; error?: string }> {
  const res = await apiRequest<{ flag?: FeatureFlagItem; error?: string }>(
    `/api/admin/owner/flags/${encodeURIComponent(flag.key)}`,
    {
      method: 'PUT',
      body: JSON.stringify(flag),
    }
  );
  return { ok: res.ok, flag: res.data?.flag, error: res.data?.error };
}

export async function ownerSaveProviderConfig(cfg: {
  providerId: 'gemini' | 'groq' | 'openrouter' | 'cloudflare';
  enabled: boolean;
  priorityOrder: number;
  maxRequestsPerMinute: number;
  allowPaidModels: boolean;
  notes?: string;
  reason?: string;
}): Promise<{ ok: boolean; providerConfig?: ProviderConfigItem; error?: string }> {
  const res = await apiRequest<{ providerConfig?: ProviderConfigItem; error?: string }>(
    `/api/admin/owner/provider-configs/${encodeURIComponent(cfg.providerId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(cfg),
    }
  );
  return { ok: res.ok, providerConfig: res.data?.providerConfig, error: res.data?.error };
}

export async function ownerBroadcastNotification(input: {
  title: string;
  message: string;
  priority: 'info' | 'warning' | 'critical' | 'success';
  userIds?: string[];
}): Promise<{ ok: boolean; sentCount?: number; error?: string }> {
  const res = await apiRequest<{ sentCount?: number; error?: string }>(
    '/api/admin/owner/notifications/broadcast',
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return { ok: res.ok, sentCount: res.data?.sentCount, error: res.data?.error };
}

export async function ownerFetchSupportTickets(): Promise<SupportTicketItem[]> {
  const res = await apiRequest<{ tickets?: SupportTicketItem[] }>('/api/admin/owner/support');
  return res.ok && Array.isArray(res.data.tickets) ? res.data.tickets : [];
}

export async function ownerReplySupportTicket(input: {
  ticketId: string;
  status: 'open' | 'in_review' | 'resolved' | 'closed';
  ownerReply: string;
}): Promise<{ ok: boolean; ticket?: SupportTicketItem; error?: string }> {
  const res = await apiRequest<{ ticket?: SupportTicketItem; error?: string }>(
    `/api/admin/owner/support/${encodeURIComponent(input.ticketId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status: input.status, ownerReply: input.ownerReply }),
    }
  );
  return { ok: res.ok, ticket: res.data?.ticket, error: res.data?.error };
}
