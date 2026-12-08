import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Request } from 'express';

process.env.AADESH_SKIP_SERVER_LISTEN = '1';
process.env.AADESH_TEST_MODE = '1';
process.env.NODE_ENV = 'test';

const { app, setFirebaseAuthVerifierForTests } = await import('../../server.ts');
const {
  createInMemoryAccountSecurityStore,
  invalidateAccountSecurityCache,
  setAccountSecurityStoreForTests,
} = await import('../../server/accountSecurityService.ts');
const {
  checkAndRecordIdempotency,
  consumeUnifiedFeatureQuota,
  createInMemoryTransactionalQuotaStore,
  createInMemoryUsageLedgerStore,
  setQuotaStoreForTests,
  setUsageLedgerStoreForTests,
} = await import('../../server/aiQuotaService.ts');
const {
  createInMemoryNotificationStore,
  emitNotification,
  setNotificationStoreForTests,
} = await import('../../server/notificationService.ts');
const {
  createInMemorySubscriptionStore,
  setSubscriptionStoreForTests,
} = await import('../../server/subscriptionService.ts');

interface TestIdentity {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified: boolean;
  isOwnerAdmin: boolean;
}

const IDENTITIES: Record<string, TestIdentity> = {
  'token-active-user': {
    uid: 'user-active-1',
    email: 'student@example.com',
    displayName: 'Student User',
    emailVerified: true,
    isOwnerAdmin: false,
  },
  'token-other-user': {
    uid: 'user-other-2',
    email: 'other@example.com',
    displayName: 'Other User',
    emailVerified: true,
    isOwnerAdmin: false,
  },
  'token-suspended-user': {
    uid: 'user-suspended-1',
    email: 'suspended@example.com',
    displayName: 'Suspended User',
    emailVerified: true,
    isOwnerAdmin: false,
  },
  'token-owner-admin': {
    uid: 'owner-uid-1',
    email: 'aadeshjaisi6@gmail.com',
    displayName: 'Aadesh Jaisi',
    emailVerified: true,
    isOwnerAdmin: true,
  },
};

function setupTestHarness() {
  const securityStore = createInMemoryAccountSecurityStore({
    'user-active-1': {
      status: 'active',
      role: 'user',
      planTier: 'free',
      bonusCredits: 0,
    },
    'user-other-2': {
      status: 'active',
      role: 'user',
      planTier: 'free',
      bonusCredits: 0,
    },
    'user-suspended-1': {
      status: 'suspended',
      suspendedReason: 'Automated test suspension',
      role: 'user',
      planTier: 'free',
      bonusCredits: 0,
    },
    'owner-uid-1': {
      status: 'active',
      role: 'admin',
      planTier: 'enterprise',
      bonusCredits: 0,
    },
  });
  const usageStore = createInMemoryUsageLedgerStore();
  const quotaStore = createInMemoryTransactionalQuotaStore();
  const notifStore = createInMemoryNotificationStore();
  const subStore = createInMemorySubscriptionStore();

  setAccountSecurityStoreForTests(securityStore);
  setUsageLedgerStoreForTests(usageStore);
  setQuotaStoreForTests(quotaStore);
  setNotificationStoreForTests(notifStore);
  setSubscriptionStoreForTests(subStore);
  invalidateAccountSecurityCache();

  setFirebaseAuthVerifierForTests(async (req: Request) => {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const identity = IDENTITIES[token];
    if (!identity) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_REQUIRED',
        error: 'Authentication required.',
      };
    }
    return {
      ok: true,
      status: 200,
      user: identity,
    };
  });

  return { securityStore, usageStore, quotaStore, notifStore, subStore };
}

function teardownTestHarness() {
  setFirebaseAuthVerifierForTests(null);
  setAccountSecurityStoreForTests(null);
  setUsageLedgerStoreForTests(null);
  setQuotaStoreForTests(null);
  setNotificationStoreForTests(null);
  setSubscriptionStoreForTests(null);
  invalidateAccountSecurityCache();
}

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('SEC1: Suspended users receive 403 ACCOUNT_SUSPENDED on AI endpoints while sessions & support remain accessible', async () => {
  setupTestHarness();
  try {
    await withServer(async (baseUrl) => {
      const headers = {
        Authorization: 'Bearer token-suspended-user',
        'Content-Type': 'application/json',
      };

      const endpoints: Array<{ path: string; body: Record<string, unknown> }> = [
        { path: '/api/chat', body: { currentMessage: 'Hello', targetLanguage: 'en' } },
        { path: '/api/chat/stream', body: { currentMessage: 'Hello', targetLanguage: 'en' } },
        { path: '/api/images/generate', body: { prompt: 'A mountain sunrise' } },
        { path: '/api/studio/image', body: { task: 'generate-image', prompt: 'Sunrise' } },
        { path: '/api/voice/tts', body: { text: 'Hello world' } },
        { path: '/api/study', body: { topic: 'Calculus' } },
      ];

      for (const ep of endpoints) {
        const res = await fetch(`${baseUrl}${ep.path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(ep.body),
        });
        assert.equal(res.status, 403, `Expected 403 on ${ep.path}, got ${res.status}`);
        const json = await res.json();
        assert.equal(json.code, 'ACCOUNT_SUSPENDED');
        assert.equal(json.supportAllowed, true);
      }

      // Permitted endpoints for suspended users: /api/auth/session, /api/sessions, /api/support/tickets
      const sessionRes = await fetch(`${baseUrl}/api/auth/session`, { headers });
      assert.equal(sessionRes.status, 200);
      const sessionJson = await sessionRes.json();
      assert.equal(sessionJson.accountSecurity?.status, 'suspended');

      const devicesRes = await fetch(`${baseUrl}/api/sessions`, { headers });
      assert.equal(devicesRes.status, 200);

      const supportRes = await fetch(`${baseUrl}/api/support/tickets`, { headers });
      assert.equal(supportRes.status, 200);
    });
  } finally {
    teardownTestHarness();
  }
});

test('SEC2: Owner routes reject non-owner with 403 and allow verified owner aadeshjaisi6@gmail.com', async () => {
  setupTestHarness();
  try {
    await withServer(async (baseUrl) => {
      const ownerEndpoints = [
        '/api/admin/owner/telemetry',
        '/api/admin/owner/billing',
        '/api/admin/owner/flags',
        '/api/admin/owner/support',
      ];

      for (const path of ownerEndpoints) {
        const nonOwnerRes = await fetch(`${baseUrl}${path}`, {
          headers: { Authorization: 'Bearer token-active-user' },
        });
        assert.equal(nonOwnerRes.status, 403, `Non-owner should get 403 on ${path}`);

        const ownerRes = await fetch(`${baseUrl}${path}`, {
          headers: { Authorization: 'Bearer token-owner-admin' },
        });
        assert.equal(ownerRes.status, 200, `Verified owner should get 200 on ${path}`);
      }
    });
  } finally {
    teardownTestHarness();
  }
});

test('SEC3: Account deletion protects owner account (403), requires DELETE confirmation (400), and deletes regular user', async () => {
  const { securityStore } = setupTestHarness();
  try {
    await withServer(async (baseUrl) => {
      const ownerDel = await fetch(`${baseUrl}/api/account/delete`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-owner-admin',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmText: 'DELETE' }),
      });
      assert.equal(ownerDel.status, 403);
      const ownerJson = await ownerDel.json();
      assert.equal(ownerJson.code, 'OWNER_ACCOUNT_PROTECTED');

      const badConfirm = await fetch(`${baseUrl}/api/account/delete`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-other-user',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmText: 'NOPE' }),
      });
      assert.equal(badConfirm.status, 400);

      const okDel = await fetch(`${baseUrl}/api/account/delete`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-other-user',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmText: 'DELETE' }),
      });
      assert.equal(okDel.status, 200);
      assert.equal(await securityStore.getUserSecurityDoc('user-other-2'), null);
    });
  } finally {
    teardownTestHarness();
  }
});

test('QUOTA1: Concurrent quota requests enforce atomic limit and reject overflow with 429 QUOTA_EXCEEDED', async () => {
  setupTestHarness();
  try {
    const thresholdHits: number[] = [];
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        consumeUnifiedFeatureQuota({
          uid: 'user-active-1',
          feature: 'image_generate',
          dailyLimit: 2,
          bonusCredits: 0,
          onThresholdCrossed: async (pct) => {
            thresholdHits.push(pct);
          },
        })
      )
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    assert.equal(fulfilled.length, 2);
    assert.equal(rejected.length, 3);
    for (const r of rejected) {
      assert.equal((r.reason as any)?.status, 429);
      assert.equal((r.reason as any)?.code, 'QUOTA_EXCEEDED');
    }
    assert.ok(thresholdHits.includes(50));
    assert.ok(thresholdHits.includes(100));
  } finally {
    teardownTestHarness();
  }
});

test('IDEM1: Idempotency replays completed results without re-execution and rejects concurrent duplicate in-flight with 409', async () => {
  setupTestHarness();
  try {
    let execCount = 0;
    const first = await checkAndRecordIdempotency(
      { uid: 'user-active-1', scope: 'chat', idempotencyKey: 'idem-key-001' },
      async () => {
        execCount += 1;
        return { reply: 'Cached response 1' };
      }
    );
    const replay = await checkAndRecordIdempotency(
      { uid: 'user-active-1', scope: 'chat', idempotencyKey: 'idem-key-001' },
      async () => {
        execCount += 1;
        return { reply: 'Should not execute' };
      }
    );
    assert.equal(execCount, 1);
    assert.deepEqual(first, replay);

    // Concurrent in-flight lock test -> 409 DUPLICATE_REQUEST_IN_PROGRESS
    let releaseFirst!: () => void;
    const firstPromise = checkAndRecordIdempotency(
      { uid: 'user-active-1', scope: 'chat', idempotencyKey: 'idem-key-concurrent' },
      () =>
        new Promise<{ ok: boolean }>((resolve) => {
          releaseFirst = () => resolve({ ok: true });
        })
    );
    await assert.rejects(
      () =>
        checkAndRecordIdempotency(
          { uid: 'user-active-1', scope: 'chat', idempotencyKey: 'idem-key-concurrent' },
          async () => ({ ok: true })
        ),
      (err: any) => err?.status === 409 && err?.code === 'DUPLICATE_REQUEST_IN_PROGRESS'
    );
    releaseFirst();
    await firstPromise;
  } finally {
    teardownTestHarness();
  }
});

test('STUDIO1: /api/studio/image blocks paid gemini-3-pro-image with 402 PAID_MODEL_DISABLED', async () => {
  setupTestHarness();
  const prevAllow = process.env.GEMINI_ALLOW_PAID_IMAGE;
  delete process.env.GEMINI_ALLOW_PAID_IMAGE;
  try {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/studio/image`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-active-user',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          task: 'generate-image',
          prompt: 'Futuristic Himalayan observatory',
          model: 'gemini-3-pro-image',
        }),
      });
      assert.equal(res.status, 402);
      const json = await res.json();
      assert.equal(json.code, 'PAID_MODEL_DISABLED');
    });
  } finally {
    if (prevAllow !== undefined) process.env.GEMINI_ALLOW_PAID_IMAGE = prevAllow;
    teardownTestHarness();
  }
});

test('BILLING1: /api/billing/checkout returns 503 when disabled and /api/billing/webhook enforces HMAC-SHA256 verification', async () => {
  const { securityStore, subStore } = setupTestHarness();
  const prevBilling = process.env.BILLING_ENABLED;
  const prevSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  process.env.BILLING_ENABLED = 'false';

  try {
    await withServer(async (baseUrl) => {
      const checkoutRes = await fetch(`${baseUrl}/api/billing/checkout`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-active-user',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ planTier: 'pro' }),
      });
      assert.equal(checkoutRes.status, 503);
      const checkoutJson = await checkoutRes.json();
      assert.equal(checkoutJson.code, 'BILLING_DISABLED');

      // Now simulate billing gateway enabled with HMAC secret to test signature guard
      process.env.BILLING_ENABLED = 'true';
      process.env.PAYMENT_WEBHOOK_SECRET = 'test_webhook_hmac_secret_2026';

      const payload = JSON.stringify({
        id: 'evt_test_001',
        type: 'subscription.activated',
        userId: 'user-active-1',
        planTier: 'pro',
        billingCycle: 'monthly',
      });

      const badSigRes = await fetch(`${baseUrl}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-aadesh-signature': 'sha256=deadbeefdeadbeef',
        },
        body: payload,
      });
      assert.equal(badSigRes.status, 401);

      const validHmac = crypto
        .createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
        .update(payload)
        .digest('hex');

      const goodSigRes = await fetch(`${baseUrl}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-aadesh-signature': `sha256=${validHmac}`,
        },
        body: payload,
      });
      assert.equal(goodSigRes.status, 200);
      const goodJson = await goodSigRes.json();
      assert.equal(goodJson.subscription?.planTier, 'pro');
      assert.equal((await subStore.getSubscription('user-active-1'))?.planTier, 'pro');
      assert.ok(await securityStore.getUserSecurityDoc('user-active-1'));
    });
  } finally {
    if (prevBilling === undefined) delete process.env.BILLING_ENABLED;
    else process.env.BILLING_ENABLED = prevBilling;
    if (prevSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = prevSecret;
    teardownTestHarness();
  }
});

test('NOTIF1 & SESS1: Cross-user isolation, deduplication, and device session lifecycle are strictly enforced', async () => {
  setupTestHarness();
  try {
    await withServer(async (baseUrl) => {
      // Deduplicated notifications for User 1
      const first = await emitNotification({
        userId: 'user-active-1',
        category: 'quota_warning',
        priority: 'warning',
        title: '80% Quota Alert',
        message: 'You reached 80% of daily chat quota.',
        dedupeKey: 'quota_80_test',
      });
      const dup = await emitNotification({
        userId: 'user-active-1',
        category: 'quota_warning',
        priority: 'warning',
        title: '80% Quota Alert Duplicate',
        message: 'Should be deduplicated.',
        dedupeKey: 'quota_80_test',
      });
      assert.equal(first.created, true);
      assert.equal(dup.created, false);
      const notifId = first.item!.id;

      // User 2 cannot read/mark/delete User 1's notification
      const user2ListRes = await fetch(`${baseUrl}/api/notifications`, {
        headers: { Authorization: 'Bearer token-other-user' },
      });
      const user2List = await user2ListRes.json();
      assert.equal(user2List.notifications.length, 0);

      const user2ReadRes = await fetch(`${baseUrl}/api/notifications/${notifId}/read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-other-user' },
      });
      assert.equal(user2ReadRes.status, 404);

      const user2DelRes = await fetch(`${baseUrl}/api/notifications/${notifId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-other-user' },
      });
      assert.equal(user2DelRes.status, 404);

      // User 1 can mark and read their own notification
      const user1ReadRes = await fetch(`${baseUrl}/api/notifications/${notifId}/read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-active-user' },
      });
      assert.equal(user1ReadRes.status, 200);

      // Device session isolation
      const hb1 = await fetch(`${baseUrl}/api/sessions/heartbeat`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-active-user',
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 Chrome/130.0',
        },
        body: JSON.stringify({ clientSessionKey: 'device-key-alpha-1234' }),
      });
      assert.equal(hb1.status, 200);
      const hb1Json = await hb1.json();
      const sessionId = hb1Json.session.id;

      const user2RevokeRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-other-user' },
      });
      assert.equal(user2RevokeRes.status, 404);

      const user1RevokeRes = await fetch(`${baseUrl}/api/sessions/${sessionId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-active-user' },
      });
      assert.equal(user1RevokeRes.status, 200);
    });
  } finally {
    teardownTestHarness();
  }
});

test('RATE1: Rate limiter enforces limits per UID without affecting other authenticated users', async () => {
  setupTestHarness();
  try {
    await withServer(async (baseUrl) => {
      // Trigger provider test endpoint (>15 requests/min limit) as active user -> hits 429
      // Use cloudflare so test immediately responds 403 OWNER_ONLY_TEST without external network calls
      let hit429 = false;
      for (let i = 0; i < 18; i += 1) {
        const res = await fetch(`${baseUrl}/api/providers/test`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-active-user',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ provider: 'cloudflare' }),
        });
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true, 'Expected active user to hit 429 rate limit');

      // Other distinct UID must NOT be rate-limited by active user's bucket
      const otherUserRes = await fetch(`${baseUrl}/api/providers/test`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-other-user',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ provider: 'cloudflare' }),
      });
      assert.notEqual(otherUserRes.status, 429);
      assert.equal(otherUserRes.status, 403);
    });
  } finally {
    teardownTestHarness();
  }
});
