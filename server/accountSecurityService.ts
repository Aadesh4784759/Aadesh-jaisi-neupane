import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getAdminAuthService, getAdminDbService } from './firebaseAdmin';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';
import { SOLE_OWNER_EMAIL } from '../src/utils/ownerAdmin';

export type PlanTier = 'free' | 'pro' | 'enterprise';
export type AccountStatus = 'active' | 'suspended';

export interface AccountSecurityState {
  uid: string;
  email: string;
  status: AccountStatus;
  suspendedReason?: string;
  role: 'user' | 'admin';
  planTier: PlanTier;
  bonusCredits: number;
  quotaOverrides?: Record<string, number>;
  source: 'firestore' | 'test_store' | 'fallback';
  fetchedAtMs: number;
}

export interface UserSessionRecord {
  id: string;
  userId: string;
  deviceLabel: string;
  platform: string;
  browser: string;
  ipMasked: string;
  userAgentSummary: string;
  createdAt: string;
  lastSeenAt: string;
  revokedAt?: string;
  isCurrent?: boolean;
}

export interface ApiTelemetryRecord {
  id: string;
  uid?: string;
  route: string;
  method: string;
  statusCode: number;
  latencyMs: number;
  provider?: string;
  modelUsed?: string;
  errorCode?: string;
  timestamp: string;
}

export interface AccountSecurityStoreAdapter {
  getUserSecurityDoc(uid: string): Promise<Partial<AccountSecurityState> | null>;
  updateUserSecurityDoc(uid: string, patch: Record<string, unknown>): Promise<void>;
  deleteUserAccountData?(uid: string): Promise<void>;
  upsertSession(record: UserSessionRecord): Promise<void>;
  listSessions(uid: string): Promise<UserSessionRecord[]>;
  revokeSession(uid: string, sessionId: string): Promise<boolean>;
  revokeOtherSessions(uid: string, keepSessionId: string): Promise<number>;
  recordTelemetry?(entry: ApiTelemetryRecord): Promise<void>;
  listRecentTelemetry?(limit: number): Promise<ApiTelemetryRecord[]>;
}

const SECURITY_CACHE_TTL_MS = 15_000;
const securityCache = new Map<string, AccountSecurityState>();

export function invalidateAccountSecurityCache(uid?: string): void {
  if (!uid) {
    securityCache.clear();
    return;
  }
  securityCache.delete(uid);
}

export function normalizePlanTier(raw: unknown): PlanTier {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'enterprise') return 'enterprise';
  if (val === 'pro') return 'pro';
  return 'free';
}

export function normalizeAccountStatus(raw: unknown): AccountStatus {
  return String(raw || '').trim().toLowerCase() === 'suspended' ? 'suspended' : 'active';
}

const recentTelemetryBuffer: ApiTelemetryRecord[] = [];

const firestoreSecurityStore: AccountSecurityStoreAdapter = {
  async getUserSecurityDoc(uid: string) {
    const db = await getAdminDbService();
    const snap = await db.collection('users').doc(uid).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    return {
      status: normalizeAccountStatus(data.status),
      suspendedReason: typeof data.suspendedReason === 'string' ? data.suspendedReason : undefined,
      role: data.role === 'admin' ? 'admin' : 'user',
      planTier: normalizePlanTier(data.planTier),
      bonusCredits: Math.max(0, Number(data.bonusCredits || 0)),
      quotaOverrides:
        data.quotaOverrides && typeof data.quotaOverrides === 'object'
          ? (data.quotaOverrides as Record<string, number>)
          : undefined,
    };
  },

  async updateUserSecurityDoc(uid: string, patch: Record<string, unknown>) {
    const db = await getAdminDbService();
    await db
      .collection('users')
      .doc(uid)
      .set(
        {
          ...patch,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
  },

  async deleteUserAccountData(uid: string) {
    const db = await getAdminDbService();
    const auth = await getAdminAuthService();

    // Soft/cleanup of private user subcollections in safe batches, plus profile doc
    const userRef = db.collection('users').doc(uid);
    const subcollections = [
      'memories',
      'focusSessions',
      'generatedImages',
      'automationSchedules',
      'automationLogs',
      'suggestionAnalytics',
      'projects',
    ];
    for (const sub of subcollections) {
      const snap = await userRef.collection(sub).limit(200).get().catch(() => null);
      if (snap && !snap.empty) {
        const batch = db.batch();
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }

    const convSnap = await db.collection('conversations').where('userId', '==', uid).limit(200).get().catch(() => null);
    if (convSnap && !convSnap.empty) {
      for (const convDoc of convSnap.docs) {
        const msgSnap = await convDoc.ref.collection('messages').limit(250).get().catch(() => null);
        if (msgSnap && !msgSnap.empty) {
          const msgBatch = db.batch();
          msgSnap.docs.forEach((m) => msgBatch.delete(m.ref));
          await msgBatch.commit();
        }
        await convDoc.ref.delete().catch(() => {});
      }
    }

    const sessionsSnap = await db.collection('user_sessions').where('userId', '==', uid).limit(100).get().catch(() => null);
    if (sessionsSnap && !sessionsSnap.empty) {
      const sBatch = db.batch();
      sessionsSnap.docs.forEach((s) => sBatch.delete(s.ref));
      await sBatch.commit();
    }

    await db.collection('streak_leaderboard').doc(uid).delete().catch(() => {});
    await userRef.delete();

    try {
      await auth.revokeRefreshTokens(uid);
      await auth.deleteUser(uid);
    } catch {
      // If Auth Admin IAM is unavailable, Firestore profile & subcollections are already purged
    }
  },

  async upsertSession(record: UserSessionRecord) {
    const db = await getAdminDbService();
    await db.collection('user_sessions').doc(record.id).set(record, { merge: true });
  },

  async listSessions(uid: string) {
    const db = await getAdminDbService();
    const snap = await db
      .collection('user_sessions')
      .where('userId', '==', uid)
      .limit(50)
      .get();
    const items = snap.docs.map((d) => d.data() as UserSessionRecord);
    return items.sort((a, b) => Date.parse(b.lastSeenAt || '') - Date.parse(a.lastSeenAt || ''));
  },

  async revokeSession(uid: string, sessionId: string) {
    const db = await getAdminDbService();
    const ref = db.collection('user_sessions').doc(sessionId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    const data = snap.data() as UserSessionRecord;
    if (data.userId !== uid) return false;
    await ref.set({ revokedAt: new Date().toISOString() }, { merge: true });
    return true;
  },

  async revokeOtherSessions(uid: string, keepSessionId: string) {
    const db = await getAdminDbService();
    const snap = await db.collection('user_sessions').where('userId', '==', uid).limit(50).get();
    const nowIso = new Date().toISOString();
    let count = 0;
    const batch = db.batch();
    for (const d of snap.docs) {
      const data = d.data() as UserSessionRecord;
      if (d.id !== keepSessionId && !data.revokedAt) {
        batch.set(d.ref, { revokedAt: nowIso }, { merge: true });
        count += 1;
      }
    }
    if (count > 0) await batch.commit();
    return count;
  },

  async recordTelemetry(entry: ApiTelemetryRecord) {
    recentTelemetryBuffer.unshift(entry);
    if (recentTelemetryBuffer.length > 250) {
      recentTelemetryBuffer.length = 250;
    }
    try {
      const db = await getAdminDbService();
      await db.collection('api_telemetry').doc(entry.id).set(entry);
    } catch {
      // Non-fatal telemetry failure if IAM unavailable
    }
  },

  async listRecentTelemetry(limit: number) {
    try {
      const db = await getAdminDbService();
      const snap = await db
        .collection('api_telemetry')
        .orderBy('timestamp', 'desc')
        .limit(Math.min(200, Math.max(1, limit)))
        .get();
      if (!snap.empty) {
        return snap.docs.map((d) => d.data() as ApiTelemetryRecord);
      }
    } catch {
      // Fall back to process buffer
    }
    return recentTelemetryBuffer.slice(0, limit);
  },
};

export function createInMemoryAccountSecurityStore(
  seedUsers: Record<string, Partial<AccountSecurityState>> = {}
): AccountSecurityStoreAdapter {
  const users = new Map<string, Partial<AccountSecurityState>>(Object.entries(seedUsers));
  const sessions = new Map<string, UserSessionRecord>();
  const telemetry: ApiTelemetryRecord[] = [];

  return {
    async getUserSecurityDoc(uid: string) {
      return users.get(uid) || null;
    },
    async updateUserSecurityDoc(uid: string, patch: Record<string, unknown>) {
      const prev = users.get(uid) || {};
      users.set(uid, { ...prev, ...(patch as Partial<AccountSecurityState>) });
    },
    async deleteUserAccountData(uid: string) {
      users.delete(uid);
      for (const [sid, s] of sessions.entries()) {
        if (s.userId === uid) sessions.delete(sid);
      }
    },
    async upsertSession(record: UserSessionRecord) {
      sessions.set(record.id, { ...record });
    },
    async listSessions(uid: string) {
      return Array.from(sessions.values())
        .filter((s) => s.userId === uid)
        .sort((a, b) => Date.parse(b.lastSeenAt || '') - Date.parse(a.lastSeenAt || ''));
    },
    async revokeSession(uid: string, sessionId: string) {
      const s = sessions.get(sessionId);
      if (!s || s.userId !== uid) return false;
      sessions.set(sessionId, { ...s, revokedAt: new Date().toISOString() });
      return true;
    },
    async revokeOtherSessions(uid: string, keepSessionId: string) {
      let count = 0;
      const nowIso = new Date().toISOString();
      for (const [sid, s] of sessions.entries()) {
        if (s.userId === uid && sid !== keepSessionId && !s.revokedAt) {
          sessions.set(sid, { ...s, revokedAt: nowIso });
          count += 1;
        }
      }
      return count;
    },
    async recordTelemetry(entry: ApiTelemetryRecord) {
      telemetry.unshift(entry);
      if (telemetry.length > 250) telemetry.length = 250;
    },
    async listRecentTelemetry(limit: number) {
      return telemetry.slice(0, limit);
    },
  };
}

let testSecurityStoreOverride: AccountSecurityStoreAdapter | null = null;

export function setAccountSecurityStoreForTests(store: AccountSecurityStoreAdapter | null): void {
  testSecurityStoreOverride = store;
  invalidateAccountSecurityCache();
}

export function resolveAccountSecurityStore(): AccountSecurityStoreAdapter {
  return testSecurityStoreOverride || firestoreSecurityStore;
}

export async function resolveAccountSecurityState(params: {
  uid: string;
  email?: string;
  isOwnerAdmin?: boolean;
  bypassCache?: boolean;
}): Promise<AccountSecurityState> {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  const isTrustedOwner = Boolean(
    params.isOwnerAdmin || cleanEmail === SOLE_OWNER_EMAIL.toLowerCase()
  );
  const nowMs = Date.now();

  if (!params.bypassCache) {
    const cached = securityCache.get(params.uid);
    if (cached && nowMs - cached.fetchedAtMs < SECURITY_CACHE_TTL_MS) {
      return cached;
    }
  }

  const store = resolveAccountSecurityStore();
  try {
    const doc = await store.getUserSecurityDoc(params.uid);
    const state: AccountSecurityState = {
      uid: params.uid,
      email: cleanEmail,
      // Owner account is never suspended automatically or by misconfiguration
      status: isTrustedOwner ? 'active' : normalizeAccountStatus(doc?.status),
      suspendedReason: isTrustedOwner ? undefined : doc?.suspendedReason,
      role: isTrustedOwner ? 'admin' : 'user',
      planTier: isTrustedOwner ? 'enterprise' : normalizePlanTier(doc?.planTier),
      bonusCredits: Math.max(0, Number(doc?.bonusCredits || 0)),
      quotaOverrides: doc?.quotaOverrides,
      source: testSecurityStoreOverride ? 'test_store' : 'firestore',
      fetchedAtMs: nowMs,
    };
    securityCache.set(params.uid, state);
    return state;
  } catch {
    const fallback: AccountSecurityState = {
      uid: params.uid,
      email: cleanEmail,
      status: 'active',
      role: isTrustedOwner ? 'admin' : 'user',
      planTier: isTrustedOwner ? 'enterprise' : 'free',
      bonusCredits: 0,
      source: 'fallback',
      fetchedAtMs: nowMs,
    };
    return fallback;
  }
}

export async function revokeFirebaseRefreshTokensBestEffort(uid: string): Promise<boolean> {
  try {
    const auth = await getAdminAuthService();
    await auth.revokeRefreshTokens(uid);
    return true;
  } catch {
    return false;
  }
}

export async function requireActiveAccount(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authUser = (
    req as Request & {
      authUser?: { uid: string; email: string; isOwnerAdmin?: boolean };
      accountSecurity?: AccountSecurityState;
    }
  ).authUser;

  if (!authUser?.uid) {
    res.status(401).json({
      ok: false,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required.',
    });
    return;
  }

  const state = await resolveAccountSecurityState({
    uid: authUser.uid,
    email: authUser.email,
    isOwnerAdmin: authUser.isOwnerAdmin,
  });

  (req as Request & { accountSecurity?: AccountSecurityState }).accountSecurity = state;

  if (state.status === 'suspended') {
    res.status(403).json({
      ok: false,
      code: 'ACCOUNT_SUSPENDED',
      status: 'suspended',
      reason: state.suspendedReason || 'Suspended by administrator',
      supportAllowed: true,
      error:
        'Your account is currently suspended. AI generation is disabled, but you may review sessions, export your data, or submit a support appeal.',
    });
    return;
  }

  next();
}

export function maskIpAddress(rawIp: string): string {
  const clean = String(rawIp || '').trim();
  if (!clean) return 'Unknown';
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 2).join(':')}::*`;
  }
  return 'Masked';
}

export function parseUserAgentInfo(ua: string): {
  deviceLabel: string;
  platform: string;
  browser: string;
} {
  const raw = String(ua || '');
  let browser = 'Web Browser';
  if (/Edg\//i.test(raw)) browser = 'Microsoft Edge';
  else if (/Chrome\//i.test(raw) && !/Chromium/i.test(raw)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(raw)) browser = 'Mozilla Firefox';
  else if (/Safari\//i.test(raw) && !/Chrome\//i.test(raw)) browser = 'Safari';

  let platform = 'Desktop';
  if (/Android/i.test(raw)) platform = 'Android';
  else if (/iPhone|iPad|iPod/i.test(raw)) platform = 'iOS';
  else if (/Mac OS X/i.test(raw)) platform = 'macOS';
  else if (/Windows/i.test(raw)) platform = 'Windows';
  else if (/Linux/i.test(raw)) platform = 'Linux';

  return {
    deviceLabel: `${browser} on ${platform}`,
    platform,
    browser,
  };
}

export function deriveSessionId(uid: string, rawTokenOrClientKey: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${uid}:${rawTokenOrClientKey}`)
    .digest('hex')
    .slice(0, 24);
  return `sess_${digest}`;
}

export async function trackUserSessionFromRequest(params: {
  uid: string;
  userAgent: string;
  ip: string;
  clientSessionKey?: string;
}): Promise<{ session: UserSessionRecord; isNewDevice: boolean }> {
  const store = resolveAccountSecurityStore();
  const uaInfo = parseUserAgentInfo(params.userAgent);
  const fingerprintSource = params.clientSessionKey || `${uaInfo.platform}|${uaInfo.browser}`;
  const sessionId = deriveSessionId(params.uid, fingerprintSource);
  const existing = await store.listSessions(params.uid).catch(() => []);
  const matched = existing.find((s) => s.id === sessionId);
  const nowIso = new Date().toISOString();

  const record: UserSessionRecord = {
    id: sessionId,
    userId: params.uid,
    deviceLabel: uaInfo.deviceLabel,
    platform: uaInfo.platform,
    browser: uaInfo.browser,
    ipMasked: maskIpAddress(params.ip),
    userAgentSummary: sanitizeProviderSecretText(params.userAgent).slice(0, 140),
    createdAt: matched?.createdAt || nowIso,
    lastSeenAt: nowIso,
    ...(matched?.revokedAt ? {} : {}),
  };

  await store.upsertSession(record).catch(() => {});
  return { session: record, isNewDevice: !matched };
}

export async function recordTelemetryEvent(entry: Omit<ApiTelemetryRecord, 'id' | 'timestamp'>): Promise<void> {
  const store = resolveAccountSecurityStore();
  const record: ApiTelemetryRecord = {
    id: `tel_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    ...entry,
    timestamp: new Date().toISOString(),
  };
  await store.recordTelemetry?.(record).catch(() => {});
}

export async function getOwnerTelemetryOverview(limit: number = 100) {
  const store = resolveAccountSecurityStore();
  const events = (await store.listRecentTelemetry?.(limit).catch(() => [])) || [];
  const total = events.length;
  const errors = events.filter((e) => e.statusCode >= 400).length;
  const avgLatencyMs =
    total > 0 ? Math.round(events.reduce((acc, e) => acc + (e.latencyMs || 0), 0) / total) : 0;
  return {
    totalSampled: total,
    errorCount: errors,
    errorRatePercent: total > 0 ? Number(((errors / total) * 100).toFixed(1)) : 0,
    avgLatencyMs,
    events: events.slice(0, 50),
  };
}
