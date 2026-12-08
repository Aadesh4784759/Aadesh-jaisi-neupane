import { getAdminDbService } from './firebaseAdmin';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';

export interface QuotaReservationOptions {
  scope: string; // e.g. 'cloudflare_global', 'image_gen_<uid>', 'image_edit_<uid>'
  limit: number;
  dateUtc?: string;
  store?: QuotaStoreAdapter;
  releaseOnFailure?: boolean;
}

export interface DailyQuotaStatus {
  scope: string;
  dateUtc: string;
  used: number;
  limit: number;
  remaining: number;
}

export interface IdempotencyCheckOptions {
  idempotencyKey?: string;
  uid?: string;
  scope?: string;
  store?: QuotaStoreAdapter;
}

export interface QuotaStoreAdapter {
  reserveSlot(params: {
    quotaId: string;
    scope: string;
    dateUtc: string;
    limit: number;
  }): Promise<{ used: number; limit: number }>;
  releaseSlot(params: { quotaId: string }): Promise<{ used: number }>;
  getSlot(params: { quotaId: string; limit: number }): Promise<{ used: number; limit: number }>;
  acquireIdempotency(params: {
    docId: string;
    uid: string;
    key: string;
    scope: string;
  }): Promise<{ state: 'acquired' } | { state: 'completed'; result: unknown } | { state: 'pending' }>;
  completeIdempotency(params: { docId: string; result: unknown }): Promise<void>;
  failIdempotency(params: { docId: string; error: string }): Promise<void>;
}

/**
 * Production Firestore-backed transactional store shared across all Vercel/Node instances.
 */
export const firestoreQuotaStore: QuotaStoreAdapter = {
  async reserveSlot({ quotaId, scope, dateUtc, limit }) {
    const db = await getAdminDbService();
    const quotaRef = db.collection('ai_usage_quotas').doc(quotaId);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(quotaRef);
      const currentUsed = snap.exists ? Number(snap.data()?.used || 0) : 0;
      if (currentUsed >= limit) {
        const err: any = new Error(
          `Daily usage ceiling reached for ${scope} (${currentUsed}/${limit} UTC requests).`
        );
        err.status = 429;
        err.code = 'DAILY_CEILING_REACHED';
        err.providerCode = 'DAILY_CEILING_REACHED';
        throw err;
      }
      const nextUsed = currentUsed + 1;
      tx.set(
        quotaRef,
        {
          scope,
          dateUtc,
          used: nextUsed,
          limit,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      return { used: nextUsed, limit };
    });
  },

  async releaseSlot({ quotaId }) {
    const db = await getAdminDbService();
    const quotaRef = db.collection('ai_usage_quotas').doc(quotaId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(quotaRef);
      if (!snap.exists) return { used: 0 };
      const current = Number(snap.data()?.used || 0);
      const next = Math.max(0, current - 1);
      tx.set(
        quotaRef,
        {
          used: next,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      return { used: next };
    });
  },

  async getSlot({ quotaId, limit }) {
    const db = await getAdminDbService();
    const snap = await db.collection('ai_usage_quotas').doc(quotaId).get();
    const used = snap.exists ? Math.max(0, Number(snap.data()?.used || 0)) : 0;
    return { used, limit };
  },

  async acquireIdempotency({ docId, uid, key, scope }) {
    const db = await getAdminDbService();
    const docRef = db.collection('ai_request_idempotency').doc(docId);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (snap.exists) {
        const data = snap.data();
        if (data?.status === 'completed' && data?.result !== undefined) {
          return { state: 'completed' as const, result: data.result };
        }
        if (data?.status === 'pending') {
          const createdAtMs = Date.parse(String(data?.createdAt || ''));
          // Release stale locks older than 2 minutes automatically
          if (!Number.isNaN(createdAtMs) && Date.now() - createdAtMs < 120_000) {
            return { state: 'pending' as const };
          }
        }
      }
      tx.set(docRef, {
        uid,
        scope,
        idempotencyKey: key,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      return { state: 'acquired' as const };
    });
  },

  async completeIdempotency({ docId, result }) {
    const db = await getAdminDbService();
    await db
      .collection('ai_request_idempotency')
      .doc(docId)
      .set(
        {
          status: 'completed',
          result,
          completedAt: new Date().toISOString(),
        },
        { merge: true }
      );
  },

  async failIdempotency({ docId, error }) {
    const db = await getAdminDbService();
    await db
      .collection('ai_request_idempotency')
      .doc(docId)
      .set(
        {
          status: 'failed',
          error: sanitizeProviderSecretText(error).slice(0, 300),
          failedAt: new Date().toISOString(),
        },
        { merge: true }
      );
  },
};

/**
 * Isolated in-memory transactional store strictly for automated unit & concurrency testing
 * when Firebase Admin credentials are not active in the test runner.
 */
export function createInMemoryTransactionalQuotaStore(): QuotaStoreAdapter {
  const quotas = new Map<string, { used: number; limit: number; scope: string; dateUtc: string }>();
  const idem = new Map<
    string,
    { status: 'pending' | 'completed' | 'failed'; result?: unknown; error?: string; createdAtMs: number }
  >();

  return {
    async reserveSlot({ quotaId, scope, dateUtc, limit }) {
      const row = quotas.get(quotaId) || { used: 0, limit, scope, dateUtc };
      if (row.used >= limit) {
        const err: any = new Error(
          `Daily usage ceiling reached for ${scope} (${row.used}/${limit} UTC requests).`
        );
        err.status = 429;
        err.code = 'DAILY_CEILING_REACHED';
        err.providerCode = 'DAILY_CEILING_REACHED';
        throw err;
      }
      const nextUsed = row.used + 1;
      quotas.set(quotaId, { used: nextUsed, limit, scope, dateUtc });
      return { used: nextUsed, limit };
    },
    async releaseSlot({ quotaId }) {
      const row = quotas.get(quotaId);
      if (!row) return { used: 0 };
      row.used = Math.max(0, row.used - 1);
      quotas.set(quotaId, row);
      return { used: row.used };
    },
    async getSlot({ quotaId, limit }) {
      const row = quotas.get(quotaId);
      return { used: row ? row.used : 0, limit };
    },
    async acquireIdempotency({ docId }) {
      const existing = idem.get(docId);
      if (existing) {
        if (existing.status === 'completed' && existing.result !== undefined) {
          return { state: 'completed' as const, result: existing.result };
        }
        if (existing.status === 'pending' && Date.now() - existing.createdAtMs < 120_000) {
          return { state: 'pending' as const };
        }
      }
      idem.set(docId, { status: 'pending', createdAtMs: Date.now() });
      return { state: 'acquired' as const };
    },
    async completeIdempotency({ docId, result }) {
      const existing = idem.get(docId);
      idem.set(docId, {
        status: 'completed',
        result,
        createdAtMs: existing?.createdAtMs || Date.now(),
      });
    },
    async failIdempotency({ docId, error }) {
      const existing = idem.get(docId);
      idem.set(docId, {
        status: 'failed',
        error,
        createdAtMs: existing?.createdAtMs || Date.now(),
      });
    },
  };
}

let testQuotaStoreOverride: QuotaStoreAdapter | null = null;

export function setQuotaStoreForTests(store: QuotaStoreAdapter | null): void {
  testQuotaStoreOverride = store;
}

export function resolveQuotaStore(explicitStore?: QuotaStoreAdapter): QuotaStoreAdapter {
  if (explicitStore) return explicitStore;
  if (testQuotaStoreOverride) return testQuotaStoreOverride;
  return firestoreQuotaStore;
}

export function getUtcDateKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function normalizeQuotaScopeId(rawScope: string): string {
  return String(rawScope || 'default')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
}

export async function getDailyQuotaStatus(params: {
  scope: string;
  limit: number;
  dateUtc?: string;
  store?: QuotaStoreAdapter;
}): Promise<DailyQuotaStatus> {
  const scope = normalizeQuotaScopeId(params.scope);
  const dateUtc = params.dateUtc || getUtcDateKey();
  const quotaId = `${scope}_${dateUtc}`;
  const store = resolveQuotaStore(params.store);
  const { used } = await store.getSlot({ quotaId, limit: params.limit });
  return {
    scope,
    dateUtc,
    used,
    limit: params.limit,
    remaining: Math.max(0, params.limit - used),
  };
}

export async function checkAndRecordIdempotency<T>(
  options: IdempotencyCheckOptions,
  operation: () => Promise<T>
): Promise<T> {
  const key = String(options.idempotencyKey || '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '_');
  if (!key || key.length < 4) {
    return operation();
  }

  const store = resolveQuotaStore(options.store);
  const safeUid = String(options.uid || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '_');
  const scope = normalizeQuotaScopeId(options.scope || 'ai');
  const docId = `${safeUid}_${scope}_${key.slice(0, 96)}`;

  const lock = await store.acquireIdempotency({
    docId,
    uid: safeUid,
    key,
    scope,
  });

  if (lock.state === 'completed') {
    return lock.result as T;
  }
  if (lock.state === 'pending') {
    const conflictErr: any = new Error(
      'Duplicate request is already in progress. Please wait for it to finish.'
    );
    conflictErr.status = 409;
    conflictErr.code = 'DUPLICATE_REQUEST_IN_PROGRESS';
    throw conflictErr;
  }

  try {
    const output = await operation();
    try {
      await store.completeIdempotency({ docId, result: output });
    } catch {
      // non-fatal caching write failure
    }
    return output;
  } catch (err: any) {
    try {
      await store.failIdempotency({
        docId,
        error: err?.message || 'Operation failed',
      });
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function atomicReserveAndExecuteQuota<T>(
  opts: QuotaReservationOptions,
  action: () => Promise<T>
): Promise<{ result: T; usage: DailyQuotaStatus }> {
  const scope = normalizeQuotaScopeId(opts.scope);
  const dateUtc = opts.dateUtc || getUtcDateKey();
  const quotaId = `${scope}_${dateUtc}`;
  const store = resolveQuotaStore(opts.store);
  const releaseOnFailure = opts.releaseOnFailure !== false;

  const reserved = await store.reserveSlot({
    quotaId,
    scope,
    dateUtc,
    limit: opts.limit,
  });

  try {
    const result = await action();
    return {
      result,
      usage: {
        scope,
        dateUtc,
        used: reserved.used,
        limit: opts.limit,
        remaining: Math.max(0, opts.limit - reserved.used),
      },
    };
  } catch (err) {
    if (releaseOnFailure) {
      try {
        await store.releaseSlot({ quotaId });
      } catch {
        // ignore rollback failure
      }
    }
    throw err;
  }
}

// =============================================================================
// CENTRALIZED PERSISTENT USAGE LEDGER (usage_ledger)
// =============================================================================

export type MeteredFeatureType =
  | 'ai_chat'
  | 'image_generate'
  | 'image_edit'
  | 'image_analyze'
  | 'voice_tts'
  | 'voice_stt'
  | 'research'
  | 'file_analyze'
  | 'study'
  | 'coding'
  | 'agent'
  | 'automation'
  | 'translate';

export interface UsageLedgerDocument {
  id: string;
  userId: string;
  periodType: 'daily' | 'monthly';
  periodKey: string;
  aiMessages: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  providerBreakdown: {
    gemini: number;
    groq: number;
    openrouter: number;
    cloudflare: number;
  };
  imageGenerations: number;
  imageEdits: number;
  imageAnalyses: number;
  voiceTts: number;
  voiceStt: number;
  fileAnalyses: number;
  researchRequests: number;
  studyRequests: number;
  codingRequests: number;
  agentRequests: number;
  automationRequests: number;
  translateRequests: number;
  apiRequests: number;
  estimatedCostUsd: number;
  updatedAt: string;
}

export interface UsageLedgerStoreAdapter {
  getLedgerDoc(docId: string): Promise<UsageLedgerDocument | null>;
  atomicConsumeAndIncrement(params: {
    dailyDocId: string;
    monthlyDocId: string;
    uid: string;
    dateUtc: string;
    monthUtc: string;
    feature: MeteredFeatureType;
    dailyLimit: number;
    monthlyLimit?: number;
    bonusCredits: number;
  }): Promise<{
    daily: UsageLedgerDocument;
    monthly: UsageLedgerDocument;
    usedAfter: number;
    effectiveLimit: number;
  }>;
  reconcileUsage(params: {
    dailyDocId: string;
    monthlyDocId: string;
    uid: string;
    dateUtc: string;
    monthUtc: string;
    provider?: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
  }): Promise<void>;
  rollbackFeatureIncrement(params: {
    dailyDocId: string;
    monthlyDocId: string;
    feature: MeteredFeatureType;
  }): Promise<void>;
  resetDailyLedger(uid: string, dateUtc: string): Promise<void>;
  listLedgerDocs(limit: number): Promise<UsageLedgerDocument[]>;
}

export function getUtcMonthKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 7);
}

export function createEmptyLedgerDoc(
  id: string,
  userId: string,
  periodType: 'daily' | 'monthly',
  periodKey: string
): UsageLedgerDocument {
  return {
    id,
    userId,
    periodType,
    periodKey,
    aiMessages: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    providerBreakdown: { gemini: 0, groq: 0, openrouter: 0, cloudflare: 0 },
    imageGenerations: 0,
    imageEdits: 0,
    imageAnalyses: 0,
    voiceTts: 0,
    voiceStt: 0,
    fileAnalyses: 0,
    researchRequests: 0,
    studyRequests: 0,
    codingRequests: 0,
    agentRequests: 0,
    automationRequests: 0,
    translateRequests: 0,
    apiRequests: 0,
    estimatedCostUsd: 0,
    updatedAt: new Date().toISOString(),
  };
}

function getFeatureFieldName(feature: MeteredFeatureType): keyof UsageLedgerDocument {
  switch (feature) {
    case 'image_generate':
      return 'imageGenerations';
    case 'image_edit':
      return 'imageEdits';
    case 'image_analyze':
      return 'imageAnalyses';
    case 'voice_tts':
      return 'voiceTts';
    case 'voice_stt':
      return 'voiceStt';
    case 'file_analyze':
      return 'fileAnalyses';
    case 'research':
      return 'researchRequests';
    case 'study':
      return 'studyRequests';
    case 'coding':
      return 'codingRequests';
    case 'agent':
      return 'agentRequests';
    case 'automation':
      return 'automationRequests';
    case 'translate':
      return 'translateRequests';
    case 'ai_chat':
    default:
      return 'aiMessages';
  }
}

export function isAiMessageMeteredFeature(feature: MeteredFeatureType): boolean {
  return (
    feature === 'ai_chat' ||
    feature === 'study' ||
    feature === 'coding' ||
    feature === 'agent' ||
    feature === 'automation' ||
    feature === 'translate'
  );
}

export function estimateUsageCostUsd(params: {
  provider?: string;
  inputTokens?: number;
  outputTokens?: number;
  feature?: MeteredFeatureType;
}): number {
  const inTok = Math.max(0, Number(params.inputTokens || 0));
  const outTok = Math.max(0, Number(params.outputTokens || 0));
  const prov = String(params.provider || 'gemini').toLowerCase();

  let tokenCost = 0;
  if (prov === 'gemini') {
    tokenCost = (inTok / 1_000_000) * 0.1 + (outTok / 1_000_000) * 0.4;
  } else if (prov === 'groq') {
    tokenCost = (inTok / 1_000_000) * 0.05 + (outTok / 1_000_000) * 0.1;
  } else if (prov === 'cloudflare') {
    tokenCost = (inTok / 1_000_000) * 0.02 + (outTok / 1_000_000) * 0.05;
  } else {
    tokenCost = (inTok / 1_000_000) * 0.15 + (outTok / 1_000_000) * 0.5;
  }

  let fixedFeatureCost = 0;
  if (params.feature === 'image_generate' || params.feature === 'image_edit') fixedFeatureCost = 0.02;
  else if (params.feature === 'voice_tts') fixedFeatureCost = 0.004;
  else if (params.feature === 'voice_stt') fixedFeatureCost = 0.002;

  return Number((tokenCost + fixedFeatureCost).toFixed(6));
}

export function estimateTokenCountFromText(text: string): number {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

const firestoreUsageLedgerStore: UsageLedgerStoreAdapter = {
  async getLedgerDoc(docId) {
    const db = await getAdminDbService();
    const snap = await db.collection('usage_ledger').doc(docId).get();
    return snap.exists ? (snap.data() as UsageLedgerDocument) : null;
  },

  async atomicConsumeAndIncrement({
    dailyDocId,
    monthlyDocId,
    uid,
    dateUtc,
    monthUtc,
    feature,
    dailyLimit,
    monthlyLimit,
    bonusCredits,
  }) {
    const db = await getAdminDbService();
    const dailyRef = db.collection('usage_ledger').doc(dailyDocId);
    const monthlyRef = db.collection('usage_ledger').doc(monthlyDocId);
    const field = getFeatureFieldName(feature);
    const countAsAiMsg = isAiMessageMeteredFeature(feature) && field !== 'aiMessages';
    const effectiveLimit = Math.max(1, dailyLimit + Math.max(0, bonusCredits));

    return db.runTransaction(async (tx) => {
      const [dSnap, mSnap] = await Promise.all([tx.get(dailyRef), tx.get(monthlyRef)]);
      const daily: UsageLedgerDocument = dSnap.exists
        ? {
            ...createEmptyLedgerDoc(dailyDocId, uid, 'daily', dateUtc),
            ...(dSnap.data() as Partial<UsageLedgerDocument>),
          }
        : createEmptyLedgerDoc(dailyDocId, uid, 'daily', dateUtc);
      const monthly: UsageLedgerDocument = mSnap.exists
        ? {
            ...createEmptyLedgerDoc(monthlyDocId, uid, 'monthly', monthUtc),
            ...(mSnap.data() as Partial<UsageLedgerDocument>),
          }
        : createEmptyLedgerDoc(monthlyDocId, uid, 'monthly', monthUtc);

      const currentDailyCount = isAiMessageMeteredFeature(feature)
        ? Number(daily.aiMessages || 0)
        : Number((daily as any)[field] || 0);

      if (currentDailyCount >= effectiveLimit) {
        const err: any = new Error(
          `Daily ${feature.replace(/_/g, ' ')} limit reached (${currentDailyCount}/${effectiveLimit} UTC). Upgrade your plan or wait for UTC reset.`
        );
        err.status = 429;
        err.code = 'QUOTA_EXCEEDED';
        err.feature = feature;
        err.used = currentDailyCount;
        err.limit = effectiveLimit;
        throw err;
      }

      if (monthlyLimit && isAiMessageMeteredFeature(feature) && monthly.aiMessages >= monthlyLimit + bonusCredits) {
        const err: any = new Error(
          `Monthly AI message quota reached (${monthly.aiMessages}/${monthlyLimit + bonusCredits} UTC).`
        );
        err.status = 429;
        err.code = 'MONTHLY_QUOTA_EXCEEDED';
        throw err;
      }

      const nextDaily: UsageLedgerDocument = {
        ...daily,
        [field]: Number((daily as any)[field] || 0) + 1,
        aiMessages: isAiMessageMeteredFeature(feature) ? daily.aiMessages + (countAsAiMsg ? 1 : 0) : daily.aiMessages,
        apiRequests: daily.apiRequests + 1,
        updatedAt: new Date().toISOString(),
      };
      if (field === 'aiMessages') {
        nextDaily.aiMessages = daily.aiMessages + 1;
      }

      const nextMonthly: UsageLedgerDocument = {
        ...monthly,
        [field]: Number((monthly as any)[field] || 0) + 1,
        aiMessages: isAiMessageMeteredFeature(feature) ? monthly.aiMessages + (countAsAiMsg ? 1 : 0) : monthly.aiMessages,
        apiRequests: monthly.apiRequests + 1,
        updatedAt: new Date().toISOString(),
      };
      if (field === 'aiMessages') {
        nextMonthly.aiMessages = monthly.aiMessages + 1;
      }

      tx.set(dailyRef, nextDaily, { merge: true });
      tx.set(monthlyRef, nextMonthly, { merge: true });

      return {
        daily: nextDaily,
        monthly: nextMonthly,
        usedAfter: currentDailyCount + 1,
        effectiveLimit,
      };
    });
  },

  async reconcileUsage({
    dailyDocId,
    monthlyDocId,
    uid,
    dateUtc,
    monthUtc,
    provider,
    inputTokens,
    outputTokens,
    estimatedCostUsd,
  }) {
    const db = await getAdminDbService();
    const dailyRef = db.collection('usage_ledger').doc(dailyDocId);
    const monthlyRef = db.collection('usage_ledger').doc(monthlyDocId);
    const provKey =
      provider === 'groq' || provider === 'openrouter' || provider === 'cloudflare'
        ? provider
        : 'gemini';

    await db.runTransaction(async (tx) => {
      const [dSnap, mSnap] = await Promise.all([tx.get(dailyRef), tx.get(monthlyRef)]);
      const daily = dSnap.exists
        ? { ...createEmptyLedgerDoc(dailyDocId, uid, 'daily', dateUtc), ...(dSnap.data() as any) }
        : createEmptyLedgerDoc(dailyDocId, uid, 'daily', dateUtc);
      const monthly = mSnap.exists
        ? { ...createEmptyLedgerDoc(monthlyDocId, uid, 'monthly', monthUtc), ...(mSnap.data() as any) }
        : createEmptyLedgerDoc(monthlyDocId, uid, 'monthly', monthUtc);

      for (const docObj of [daily, monthly]) {
        docObj.inputTokens = Number(docObj.inputTokens || 0) + inputTokens;
        docObj.outputTokens = Number(docObj.outputTokens || 0) + outputTokens;
        docObj.totalTokens = Number(docObj.totalTokens || 0) + inputTokens + outputTokens;
        docObj.estimatedCostUsd = Number((Number(docObj.estimatedCostUsd || 0) + estimatedCostUsd).toFixed(6));
        docObj.providerBreakdown = {
          gemini: Number(docObj.providerBreakdown?.gemini || 0),
          groq: Number(docObj.providerBreakdown?.groq || 0),
          openrouter: Number(docObj.providerBreakdown?.openrouter || 0),
          cloudflare: Number(docObj.providerBreakdown?.cloudflare || 0),
        };
        docObj.providerBreakdown[provKey] += 1;
        docObj.updatedAt = new Date().toISOString();
      }

      tx.set(dailyRef, daily, { merge: true });
      tx.set(monthlyRef, monthly, { merge: true });
    });
  },

  async rollbackFeatureIncrement({ dailyDocId, monthlyDocId, feature }) {
    const db = await getAdminDbService();
    const dailyRef = db.collection('usage_ledger').doc(dailyDocId);
    const monthlyRef = db.collection('usage_ledger').doc(monthlyDocId);
    const field = getFeatureFieldName(feature);
    const countAsAiMsg = isAiMessageMeteredFeature(feature);

    await db.runTransaction(async (tx) => {
      const [dSnap, mSnap] = await Promise.all([tx.get(dailyRef), tx.get(monthlyRef)]);
      for (const [snap, ref] of [
        [dSnap, dailyRef],
        [mSnap, monthlyRef],
      ] as const) {
        if (!snap.exists) continue;
        const data = snap.data() as UsageLedgerDocument;
        const patch: Record<string, unknown> = {
          [field]: Math.max(0, Number((data as any)[field] || 0) - 1),
          apiRequests: Math.max(0, Number(data.apiRequests || 0) - 1),
          updatedAt: new Date().toISOString(),
        };
        if (countAsAiMsg && field !== 'aiMessages') {
          patch.aiMessages = Math.max(0, Number(data.aiMessages || 0) - 1);
        }
        tx.set(ref, patch, { merge: true });
      }
    });
  },

  async resetDailyLedger(uid, dateUtc) {
    const db = await getAdminDbService();
    const docId = `${uid}_daily_${dateUtc}`;
    await db.collection('usage_ledger').doc(docId).set(createEmptyLedgerDoc(docId, uid, 'daily', dateUtc));
  },

  async listLedgerDocs(limit) {
    const db = await getAdminDbService();
    const snap = await db.collection('usage_ledger').limit(limit).get();
    return snap.docs.map((d) => d.data() as UsageLedgerDocument);
  },
};

export function createInMemoryUsageLedgerStore(): UsageLedgerStoreAdapter {
  const docs = new Map<string, UsageLedgerDocument>();
  return {
    async getLedgerDoc(docId) {
      return docs.get(docId) || null;
    },
    async atomicConsumeAndIncrement({
      dailyDocId,
      monthlyDocId,
      uid,
      dateUtc,
      monthUtc,
      feature,
      dailyLimit,
      monthlyLimit,
      bonusCredits,
    }) {
      const daily = docs.get(dailyDocId) || createEmptyLedgerDoc(dailyDocId, uid, 'daily', dateUtc);
      const monthly = docs.get(monthlyDocId) || createEmptyLedgerDoc(monthlyDocId, uid, 'monthly', monthUtc);
      const field = getFeatureFieldName(feature);
      const countAsAiMsg = isAiMessageMeteredFeature(feature) && field !== 'aiMessages';
      const effectiveLimit = Math.max(1, dailyLimit + Math.max(0, bonusCredits));
      const currentDailyCount = isAiMessageMeteredFeature(feature)
        ? daily.aiMessages
        : Number((daily as any)[field] || 0);

      if (currentDailyCount >= effectiveLimit) {
        const err: any = new Error(
          `Daily ${feature.replace(/_/g, ' ')} limit reached (${currentDailyCount}/${effectiveLimit} UTC).`
        );
        err.status = 429;
        err.code = 'QUOTA_EXCEEDED';
        err.feature = feature;
        throw err;
      }
      if (monthlyLimit && isAiMessageMeteredFeature(feature) && monthly.aiMessages >= monthlyLimit + bonusCredits) {
        const err: any = new Error('Monthly AI quota reached.');
        err.status = 429;
        err.code = 'MONTHLY_QUOTA_EXCEEDED';
        throw err;
      }

      const nextDaily: UsageLedgerDocument = {
        ...daily,
        [field]: Number((daily as any)[field] || 0) + 1,
        aiMessages:
          field === 'aiMessages'
            ? daily.aiMessages + 1
            : countAsAiMsg
            ? daily.aiMessages + 1
            : daily.aiMessages,
        apiRequests: daily.apiRequests + 1,
        updatedAt: new Date().toISOString(),
      };
      const nextMonthly: UsageLedgerDocument = {
        ...monthly,
        [field]: Number((monthly as any)[field] || 0) + 1,
        aiMessages:
          field === 'aiMessages'
            ? monthly.aiMessages + 1
            : countAsAiMsg
            ? monthly.aiMessages + 1
            : monthly.aiMessages,
        apiRequests: monthly.apiRequests + 1,
        updatedAt: new Date().toISOString(),
      };
      docs.set(dailyDocId, nextDaily);
      docs.set(monthlyDocId, nextMonthly);
      return {
        daily: nextDaily,
        monthly: nextMonthly,
        usedAfter: currentDailyCount + 1,
        effectiveLimit,
      };
    },
    async reconcileUsage({ dailyDocId, monthlyDocId, uid, dateUtc, monthUtc, provider, inputTokens, outputTokens, estimatedCostUsd }) {
      const provKey =
        provider === 'groq' || provider === 'openrouter' || provider === 'cloudflare' ? provider : 'gemini';
      const daily = docs.get(dailyDocId) || createEmptyLedgerDoc(dailyDocId, uid, 'daily', dateUtc);
      const monthly = docs.get(monthlyDocId) || createEmptyLedgerDoc(monthlyDocId, uid, 'monthly', monthUtc);
      for (const obj of [daily, monthly]) {
        obj.inputTokens += inputTokens;
        obj.outputTokens += outputTokens;
        obj.totalTokens += inputTokens + outputTokens;
        obj.estimatedCostUsd = Number((obj.estimatedCostUsd + estimatedCostUsd).toFixed(6));
        obj.providerBreakdown[provKey] += 1;
        obj.updatedAt = new Date().toISOString();
      }
      docs.set(dailyDocId, daily);
      docs.set(monthlyDocId, monthly);
    },
    async rollbackFeatureIncrement({ dailyDocId, monthlyDocId, feature }) {
      const field = getFeatureFieldName(feature);
      const countAsAiMsg = isAiMessageMeteredFeature(feature);
      for (const id of [dailyDocId, monthlyDocId]) {
        const cur = docs.get(id);
        if (!cur) continue;
        (cur as any)[field] = Math.max(0, Number((cur as any)[field] || 0) - 1);
        if (countAsAiMsg && field !== 'aiMessages') {
          cur.aiMessages = Math.max(0, cur.aiMessages - 1);
        }
        cur.apiRequests = Math.max(0, cur.apiRequests - 1);
      }
    },
    async resetDailyLedger(uid, dateUtc) {
      const id = `${uid}_daily_${dateUtc}`;
      docs.set(id, createEmptyLedgerDoc(id, uid, 'daily', dateUtc));
    },
    async listLedgerDocs(limit) {
      return Array.from(docs.values()).slice(0, limit);
    },
  };
}

let testUsageLedgerStoreOverride: UsageLedgerStoreAdapter | null = null;
export function setUsageLedgerStoreForTests(store: UsageLedgerStoreAdapter | null): void {
  testUsageLedgerStoreOverride = store;
}
export function resolveUsageLedgerStore(): UsageLedgerStoreAdapter {
  return testUsageLedgerStoreOverride || firestoreUsageLedgerStore;
}

export async function consumeUnifiedFeatureQuota(params: {
  uid: string;
  feature: MeteredFeatureType;
  dailyLimit: number;
  monthlyLimit?: number;
  bonusCredits?: number;
  onThresholdCrossed?: (thresholdPercent: 50 | 80 | 100, used: number, limit: number) => Promise<void>;
}): Promise<{ usedAfter: number; effectiveLimit: number; dailyDocId: string; monthlyDocId: string; dateUtc: string; monthUtc: string }> {
  const dateUtc = getUtcDateKey();
  const monthUtc = getUtcMonthKey();
  const safeUid = String(params.uid || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '_');
  const dailyDocId = `${safeUid}_daily_${dateUtc}`;
  const monthlyDocId = `${safeUid}_monthly_${monthUtc}`;
  const store = resolveUsageLedgerStore();

  const res = await store.atomicConsumeAndIncrement({
    dailyDocId,
    monthlyDocId,
    uid: safeUid,
    dateUtc,
    monthUtc,
    feature: params.feature,
    dailyLimit: params.dailyLimit,
    monthlyLimit: params.monthlyLimit,
    bonusCredits: params.bonusCredits || 0,
  });

  if (params.onThresholdCrossed) {
    const pct = (res.usedAfter / Math.max(1, res.effectiveLimit)) * 100;
    const prevPct = ((res.usedAfter - 1) / Math.max(1, res.effectiveLimit)) * 100;
    if (pct >= 100 && prevPct < 100) {
      await params.onThresholdCrossed(100, res.usedAfter, res.effectiveLimit).catch(() => {});
    } else if (pct >= 80 && prevPct < 80) {
      await params.onThresholdCrossed(80, res.usedAfter, res.effectiveLimit).catch(() => {});
    } else if (pct >= 50 && prevPct < 50) {
      await params.onThresholdCrossed(50, res.usedAfter, res.effectiveLimit).catch(() => {});
    }
  }

  return {
    usedAfter: res.usedAfter,
    effectiveLimit: res.effectiveLimit,
    dailyDocId,
    monthlyDocId,
    dateUtc,
    monthUtc,
  };
}

export async function getUserUsageLedgerSummary(params: {
  uid: string;
  planTier: string;
  dailyLimits: {
    dailyAiMessages: number;
    monthlyAiMessages: number;
    dailyImageGen: number;
    dailyImageEdit: number;
    dailyImageAnalyze: number;
    dailyVoiceTts: number;
    dailyVoiceStt: number;
    dailyResearch: number;
    dailyFileAnalyze: number;
  };
  bonusCredits?: number;
}) {
  const dateUtc = getUtcDateKey();
  const monthUtc = getUtcMonthKey();
  const safeUid = String(params.uid || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '_');
  const dailyDocId = `${safeUid}_daily_${dateUtc}`;
  const monthlyDocId = `${safeUid}_monthly_${monthUtc}`;
  const store = resolveUsageLedgerStore();
  const bonus = Math.max(0, Number(params.bonusCredits || 0));

  let daily: UsageLedgerDocument | null = null;
  let monthly: UsageLedgerDocument | null = null;
  try {
    [daily, monthly] = await Promise.all([
      store.getLedgerDoc(dailyDocId),
      store.getLedgerDoc(monthlyDocId),
    ]);
  } catch {
    // Graceful empty fallback if Admin IAM unavailable
  }

  const d = daily || createEmptyLedgerDoc(dailyDocId, safeUid, 'daily', dateUtc);
  const m = monthly || createEmptyLedgerDoc(monthlyDocId, safeUid, 'monthly', monthUtc);

  return {
    dateUtc,
    monthUtc,
    planTier: params.planTier,
    bonusCredits: bonus,
    daily: d,
    monthly: m,
    quotas: {
      aiChat: {
        used: d.aiMessages,
        limit: params.dailyLimits.dailyAiMessages + bonus,
        remaining: Math.max(0, params.dailyLimits.dailyAiMessages + bonus - d.aiMessages),
      },
      monthlyAiChat: {
        used: m.aiMessages,
        limit: params.dailyLimits.monthlyAiMessages + bonus,
        remaining: Math.max(0, params.dailyLimits.monthlyAiMessages + bonus - m.aiMessages),
      },
      imageGenerate: {
        used: d.imageGenerations,
        limit: params.dailyLimits.dailyImageGen,
        remaining: Math.max(0, params.dailyLimits.dailyImageGen - d.imageGenerations),
      },
      imageEdit: {
        used: d.imageEdits,
        limit: params.dailyLimits.dailyImageEdit,
        remaining: Math.max(0, params.dailyLimits.dailyImageEdit - d.imageEdits),
      },
      voiceTts: {
        used: d.voiceTts,
        limit: params.dailyLimits.dailyVoiceTts,
        remaining: Math.max(0, params.dailyLimits.dailyVoiceTts - d.voiceTts),
      },
      voiceStt: {
        used: d.voiceStt,
        limit: params.dailyLimits.dailyVoiceStt,
        remaining: Math.max(0, params.dailyLimits.dailyVoiceStt - d.voiceStt),
      },
      research: {
        used: d.researchRequests,
        limit: params.dailyLimits.dailyResearch,
        remaining: Math.max(0, params.dailyLimits.dailyResearch - d.researchRequests),
      },
      fileAnalyze: {
        used: d.fileAnalyses,
        limit: params.dailyLimits.dailyFileAnalyze,
        remaining: Math.max(0, params.dailyLimits.dailyFileAnalyze - d.fileAnalyses),
      },
    },
  };
}

