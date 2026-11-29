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
