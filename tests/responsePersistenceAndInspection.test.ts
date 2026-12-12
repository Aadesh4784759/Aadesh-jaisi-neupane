import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.AADESH_SKIP_SERVER_LISTEN = '1';

import {
  applyAiGeneratingCheckpoint,
  applyConfirmedAiCompletion,
  applyTerminalPersistenceResult,
  applyUserSyncOutcome,
  buildCancelledAiResponse,
  buildFailedOrInterruptedAiResponse,
  classifyFailureLifecycleStatus,
  createPromptAndPendingResponsePair,
  reconcileUnfinishedSessions,
} from '../src/utils/chatPersistence';
import { validateRestoreBackupPayload } from '../src/utils/backupValidation';
import {
  normalizeAndOrderInspectedMessages,
} from '../server/firebaseAdmin';
import {
  createInMemoryTransactionalQuotaStore,
  setQuotaStoreForTests,
} from '../server/aiQuotaService';
import type { ChatMessage, ChatSession } from '../src/types';

const ROOT_DIR = process.cwd();
const { app, validateChatPayloadBounds } = await import('../server.ts');

function makeJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

test('R1: Successful generation tracks pending -> generating/checkpointed -> confirmed completed persistence lifecycle', () => {
  const { requestId, userMessage, aiPlaceholder } = createPromptAndPendingResponsePair({
    userId: 'uid-user-1',
    userName: 'Sagar',
    content: 'Explain black holes simply.',
    provider: 'gemini',
    modelUsed: 'gemini-3.1-flash-lite',
    isStreaming: true,
    nowMs: 1730000000000,
  });

  assert.ok(requestId.startsWith('req_'));
  assert.equal(userMessage.requestId, requestId);
  assert.equal(aiPlaceholder.requestId, requestId);
  assert.equal(userMessage.syncStatus, 'pending');
  assert.equal(aiPlaceholder.status, 'pending');
  assert.equal(aiPlaceholder.persistenceStatus, 'pending');
  assert.equal(aiPlaceholder.partialRecovered, false);

  const syncedUser = applyUserSyncOutcome(userMessage, { ok: true });
  assert.equal(syncedUser.syncStatus, 'synced');
  assert.equal(syncedUser.persistenceStatus, 'persisted');

  const generating = applyAiGeneratingCheckpoint(aiPlaceholder, {
    content: 'A black hole is a region of spacetime...',
    provider: 'groq',
    modelUsed: 'llama-3.3-70b-versatile',
    failoverOccurred: true,
    fallbackFromProvider: 'gemini',
    fallbackFromModel: 'gemini-3.1-flash-lite',
    isStreaming: true,
    checkpointedIso: '2026-11-30T10:00:05.000Z',
  });

  assert.equal(generating.status, 'generating');
  assert.equal(generating.persistenceStatus, 'checkpointed');
  assert.equal(generating.checkpointedAt, '2026-11-30T10:00:05.000Z');
  assert.equal(generating.fallbackFromProvider, 'gemini');
  assert.equal(generating.fallbackFromModel, 'gemini-3.1-flash-lite');

  const candidateFinal: ChatMessage = {
    ...generating,
    content: 'A black hole is a region of spacetime where gravity is so strong nothing can escape.',
    latencyMs: 840,
  };

  // Unconfirmed write must NEVER mark status === 'completed'
  const failedPersist = applyConfirmedAiCompletion(candidateFinal, {
    ok: false,
    error: 'DEADLINE_EXCEEDED',
  });
  assert.notEqual(failedPersist.status, 'completed');
  assert.equal(failedPersist.status, 'save_failed');
  assert.equal(failedPersist.persistenceStatus, 'save_failed');
  assert.equal(failedPersist.content, candidateFinal.content);

  // Confirmed write marks 'completed' + 'persisted'
  const confirmed = applyConfirmedAiCompletion(
    candidateFinal,
    { ok: true },
    '2026-11-30T10:00:08.000Z'
  );
  assert.equal(confirmed.status, 'completed');
  assert.equal(confirmed.persistenceStatus, 'persisted');
  assert.equal(confirmed.completedAt, '2026-11-30T10:00:08.000Z');
  assert.equal(confirmed.isError, false);
  assert.equal(confirmed.isStreaming, false);
});

test('R2: Generation failure retains empty record or partial response with sanitized failureReason', () => {
  const { aiPlaceholder } = createPromptAndPendingResponsePair({
    userId: 'uid-user-1',
    content: 'Test prompt',
    provider: 'gemini',
    modelUsed: 'gemini-3.1-flash-lite',
    nowMs: 1730000100000,
  });

  // 1. Failure before any token received -> empty content retained cleanly
  const syntheticLeakedKey = ['AIza', 'SyDUMMY_TEST_REDACTION_KEY_12345678'].join('');
  const emptyFail = buildFailedOrInterruptedAiResponse(aiPlaceholder, {
    partialContent: '',
    error: new Error(`Upstream error with leaked key ${syntheticLeakedKey}`),
    provider: 'gemini',
    modelUsed: 'gemini-3.1-flash-lite',
  });
  assert.equal(emptyFail.status, 'failed');
  assert.equal(emptyFail.content, '');
  assert.equal(emptyFail.partialRecovered, false);
  assert.equal(emptyFail.isError, true);
  assert.equal(emptyFail.isStreaming, false);
  assert.ok(emptyFail.failureReason);
  assert.equal(emptyFail.failureReason?.includes(syntheticLeakedKey), false);

  // 2. Failure mid-stream after partial output -> classified interrupted & partial preserved
  const partialInterrupted = buildFailedOrInterruptedAiResponse(aiPlaceholder, {
    partialContent: 'First two sentences streamed successfully...',
    error: new Error('Stream closed unexpectedly'),
    provider: 'groq',
    modelUsed: 'llama-3.3-70b-versatile',
  });
  assert.equal(partialInterrupted.status, 'interrupted');
  assert.equal(partialInterrupted.content, 'First two sentences streamed successfully...');
  assert.equal(partialInterrupted.partialRecovered, true);
});

test('R3: Timeouts and offline network disconnections classify as interrupted cleanly', () => {
  const { aiPlaceholder } = createPromptAndPendingResponsePair({
    userId: 'uid-user-1',
    content: 'Check network disconnection',
    provider: 'openrouter',
    modelUsed: 'meta-llama/llama-3.3-70b-instruct:free',
    nowMs: 1730000200000,
  });

  assert.equal(classifyFailureLifecycleStatus({ status: 504, message: 'Gateway timeout' }), 'interrupted');
  assert.equal(classifyFailureLifecycleStatus(new Error('Request timed out after 30s')), 'interrupted');
  assert.equal(classifyFailureLifecycleStatus(new Error('Failed to fetch'), { isOffline: true }), 'interrupted');

  const timeoutOutcome = buildFailedOrInterruptedAiResponse(aiPlaceholder, {
    partialContent: '',
    error: Object.assign(new Error('Request timed out after 30s'), { status: 504 }),
    provider: 'openrouter',
    modelUsed: 'meta-llama/llama-3.3-70b-instruct:free',
  });
  assert.equal(timeoutOutcome.status, 'interrupted');
  assert.equal(timeoutOutcome.content, '');
  assert.equal(timeoutOutcome.partialRecovered, false);

  const offlineOutcome = buildFailedOrInterruptedAiResponse(aiPlaceholder, {
    partialContent: 'Partial text before Wi-Fi dropped',
    error: new Error('Failed to fetch'),
    isOffline: true,
    provider: 'openrouter',
    modelUsed: 'meta-llama/llama-3.3-70b-instruct:free',
  });
  assert.equal(offlineOutcome.status, 'interrupted');
  assert.equal(offlineOutcome.partialRecovered, true);
  assert.equal(offlineOutcome.content, 'Partial text before Wi-Fi dropped');
});

test('R4: User cancellation preserves empty or partial response and distinguishes terminal DB persistence state', () => {
  const { aiPlaceholder } = createPromptAndPendingResponsePair({
    userId: 'uid-user-1',
    content: 'Cancel test',
    provider: 'gemini',
    modelUsed: 'gemini-3.1-flash-lite',
    nowMs: 1730000300000,
  });

  const cancelledEmpty = buildCancelledAiResponse(aiPlaceholder, {
    partialContent: '   ',
    provider: 'gemini',
    modelUsed: 'gemini-3.1-flash-lite',
    latencyMs: 210,
  });
  assert.equal(cancelledEmpty.status, 'cancelled');
  assert.equal(cancelledEmpty.content, '');
  assert.equal(cancelledEmpty.partialRecovered, false);
  assert.equal(cancelledEmpty.isError, false);

  const cancelledPartial = buildCancelledAiResponse(aiPlaceholder, {
    partialContent: 'Step 1: Initialize repository',
    provider: 'gemini',
    modelUsed: 'gemini-3.1-flash-lite',
    latencyMs: 650,
  });
  assert.equal(cancelledPartial.status, 'cancelled');
  assert.equal(cancelledPartial.content, 'Step 1: Initialize repository');
  assert.equal(cancelledPartial.partialRecovered, true);

  const savedCancelled = applyTerminalPersistenceResult(cancelledPartial, { ok: true });
  assert.equal(savedCancelled.persistenceStatus, 'persisted');
  assert.equal(savedCancelled.status, 'cancelled');

  const saveFailedCancelled = applyTerminalPersistenceResult(cancelledPartial, {
    ok: false,
    error: 'Missing or insufficient permissions.',
  });
  assert.equal(saveFailedCancelled.persistenceStatus, 'save_failed');
  assert.equal(saveFailedCancelled.status, 'cancelled');
  assert.match(saveFailedCancelled.persistenceError || '', /insufficient permissions/i);
});

test('R5: Browser refresh / reconnect reconciles unfinished pending/generating/streaming sessions as interrupted without false completion', () => {
  const sessions: ChatSession[] = [
    {
      id: 'sess-refresh-1',
      title: 'Interrupted Generation',
      updatedAt: 1730000400000,
      language: 'en',
      messages: [
        {
          id: 'u1',
          requestId: 'req_1',
          role: 'user',
          content: 'Write an essay',
          syncStatus: 'synced',
          timestamp: 1730000400000,
        },
        {
          id: 'm1',
          requestId: 'req_1',
          role: 'model',
          content: 'Here is paragraph one...',
          status: 'generating',
          persistenceStatus: 'checkpointed',
          isStreaming: true,
          timestamp: 1730000400001,
        },
        {
          id: 'm2',
          requestId: 'req_2',
          role: 'model',
          content: '',
          status: 'pending',
          persistenceStatus: 'pending',
          isStreaming: true,
          timestamp: 1730000400002,
        },
        {
          id: 'm3',
          requestId: 'req_3',
          role: 'model',
          content: 'Active stream in memory',
          status: 'generating',
          persistenceStatus: 'checkpointed',
          isStreaming: true,
          timestamp: 1730000400003,
        },
        {
          id: 'm4',
          requestId: 'req_4',
          role: 'model',
          content: 'Already finished answer',
          status: 'completed',
          persistenceStatus: 'persisted',
          isStreaming: false,
          timestamp: 1730000400004,
        },
      ],
    },
  ];

  const activeSet = new Set<string>(['req_3']);
  const result = reconcileUnfinishedSessions(sessions, {
    activeRequestIds: activeSet,
  });

  assert.equal(result.reconciledCount, 2);
  assert.equal(result.reconciledSessions.length, 1);

  const msgs = result.sessions[0].messages;
  assert.equal(msgs[1].status, 'interrupted');
  assert.equal(msgs[1].partialRecovered, true);
  assert.equal(msgs[1].isStreaming, false);
  assert.equal(msgs[1].persistenceStatus, 'checkpointed');

  assert.equal(msgs[2].status, 'interrupted');
  assert.equal(msgs[2].partialRecovered, false);
  assert.equal(msgs[2].isStreaming, false);
  assert.equal(msgs[2].persistenceStatus, 'pending');

  // Active in-flight request skipped cleanly
  assert.equal(msgs[3].status, 'generating');
  assert.equal(msgs[3].isStreaming, true);

  // Completed request untouched
  assert.equal(msgs[4].status, 'completed');
  assert.equal(msgs[4].persistenceStatus, 'persisted');
});

test('R6: Server-side requestId bounds and idempotency block concurrent duplicates and replay completed responses without double upstream calls', async () => {
  assert.equal(validateChatPayloadBounds({ currentMessage: 'Hi', requestId: 'req_1730000000_abcd' }).ok, true);
  assert.equal(validateChatPayloadBounds({ currentMessage: 'Hi', requestId: 'bad id with spaces' }).ok, false);
  assert.equal(validateChatPayloadBounds({ currentMessage: 'Hi', requestId: 'x'.repeat(200) }).ok, false);

  const store = createInMemoryTransactionalQuotaStore();
  setQuotaStoreForTests(store);
  const prevFetch = globalThis.fetch;
  const prevGroqKey = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'gsk_TEST_SYNTHETIC_GROQ_KEY_1234567890';

  let upstreamChatCalls = 0;
  let releaseFirstCall: (() => void) | null = null;
  const firstCallStarted = new Promise<void>((resolve) => {
    releaseFirstCall = resolve;
  });
  let unblockFirstCall: (() => void) | null = null;
  const firstCallWaitGate = new Promise<void>((resolve) => {
    unblockFirstCall = resolve;
  });

  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(baseUrl)) {
        return prevFetch(input as any, init);
      }
      if (url.includes('identitytoolkit.googleapis.com')) {
        return makeJsonResponse(200, {
          users: [
            {
              localId: 'uid-regular-1',
              email: 'sagarjaisi92@gmail.com',
              emailVerified: true,
              displayName: 'Sagar',
            },
          ],
        });
      }
      if (url.includes('api.groq.com/openai/v1/models')) {
        return makeJsonResponse(200, {
          data: [{ id: 'llama-3.3-70b-versatile', active: true }],
        });
      }
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        upstreamChatCalls += 1;
        releaseFirstCall?.();
        await firstCallWaitGate;
        return makeJsonResponse(200, {
          model: 'llama-3.3-70b-versatile',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: 'Idempotent hello from Groq!',
                  translation: '',
                  detectedLanguage: 'en',
                  sentiment: 'positive',
                  suggestedQuestions: ['Tell me more'],
                }),
              },
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch URL in idempotency test: ${url}`);
    }) as typeof fetch;

    const reqId = `req_idem_${Date.now()}`;
    const body = JSON.stringify({
      currentMessage: 'Hello idempotency',
      aiProvider: 'groq',
      aiModel: 'llama-3.3-70b-versatile',
      autoFailover: false,
      requestId: reqId,
    });

    const p1 = fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer regular-user-token-r6',
      },
      body,
    });

    await firstCallStarted;

    // Concurrent duplicate request with identical requestId must return HTTP 409 DUPLICATE_REQUEST_IN_PROGRESS
    const resDuplicatePending = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer regular-user-token-r6',
      },
      body,
    });
    assert.equal(resDuplicatePending.status, 409);
    const dupJson = await resDuplicatePending.json();
    assert.equal(dupJson.code, 'DUPLICATE_REQUEST_IN_PROGRESS');

    // Finish initial request
    unblockFirstCall?.();
    const res1 = await p1;
    assert.equal(res1.status, 200);
    const json1 = await res1.json();
    assert.equal(json1.reply, 'Idempotent hello from Groq!');
    assert.equal(json1.requestId, reqId);
    assert.equal(upstreamChatCalls, 1);

    // Retry after completion replays cached response without calling Groq again
    const resReplay = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer regular-user-token-r6',
      },
      body,
    });
    assert.equal(resReplay.status, 200);
    const replayJson = await resReplay.json();
    assert.equal(replayJson.idempotentReplay, true);
    assert.equal(replayJson.reply, 'Idempotent hello from Groq!');
    assert.equal(upstreamChatCalls, 1);
  } finally {
    globalThis.fetch = prevFetch;
    setQuotaStoreForTests(null);
    if (prevGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroqKey;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('R7: Owner conversation inspection endpoints strictly enforce aadeshjaisi6@gmail.com RBAC server-side (401/403 vs owner 200)', async () => {
  const prevFetch = globalThis.fetch;
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith(baseUrl)) {
        return prevFetch(input as any, init);
      }
      if (url.includes('identitytoolkit.googleapis.com')) {
        const parsed = JSON.parse(String(init?.body || '{}'));
        if (parsed.idToken === 'normal-user-token') {
          return makeJsonResponse(200, {
            users: [{ localId: 'uid-normal', email: 'sagarjaisi92@gmail.com', emailVerified: true }],
          });
        }
        if (parsed.idToken === 'unverified-owner-token') {
          return makeJsonResponse(200, {
            users: [{ localId: 'uid-owner', email: 'aadeshjaisi6@gmail.com', emailVerified: false }],
          });
        }
        if (parsed.idToken === 'verified-owner-token') {
          return makeJsonResponse(200, {
            users: [{ localId: 'uid-owner', email: 'aadeshjaisi6@gmail.com', emailVerified: true }],
          });
        }
        return makeJsonResponse(400, { error: { message: 'INVALID_ID_TOKEN' } });
      }
      throw new Error(`Unexpected fetch URL in RBAC test: ${url}`);
    }) as typeof fetch;

    const ownerRoutes = [
      '/api/admin/overview',
      '/api/admin/owner/users',
      '/api/admin/owner/conversations/search?query=sagar',
      '/api/admin/owner/users/uid-normal/conversations/conv-1/messages',
    ];

    for (const route of ownerRoutes) {
      const unauthRes = await fetch(`${baseUrl}${route}`);
      assert.equal(unauthRes.status, 401, `Expected 401 unauthenticated for ${route}`);

      const normalRes = await fetch(`${baseUrl}${route}`, {
        headers: { Authorization: 'Bearer normal-user-token' },
      });
      assert.equal(normalRes.status, 403, `Expected 403 for non-owner on ${route}`);

      const unverifiedOwnerRes = await fetch(`${baseUrl}${route}`, {
        headers: { Authorization: 'Bearer unverified-owner-token' },
      });
      assert.equal(unverifiedOwnerRes.status, 403, `Expected 403 for unverified owner on ${route}`);
    }

    const ownerOverviewRes = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: 'Bearer verified-owner-token' },
    });
    assert.equal(ownerOverviewRes.status, 200);
    const ownerJson = await ownerOverviewRes.json();
    assert.equal(ownerJson.authorized, true);
    assert.equal(ownerJson.owner.email, 'aadeshjaisi6@gmail.com');
  } finally {
    globalThis.fetch = prevFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('R8: Inspected conversation normalization preserves Phase 19 persistence, fallback model, voice/image metadata without fabricating missing fields', () => {
  const ordered = normalizeAndOrderInspectedMessages([
    {
      id: 'legacy-ai-no-meta',
      data: {
        id: 'legacy-ai-no-meta',
        role: 'model',
        content: 'Historical response without metadata.',
        timestamp: '2026-10-01T08:00:00.000Z',
      },
    },
    {
      id: 'ai-save-failed',
      data: {
        id: 'ai-save-failed',
        requestId: 'req_100',
        role: 'model',
        content: 'Generated output that failed DB write',
        status: 'save_failed',
        persistenceStatus: 'save_failed',
        persistenceError: 'Firestore permission denied',
        failureReason: 'Database persistence failed after generation completed.',
        provider: 'openrouter',
        modelUsed: 'meta-llama/llama-3.3-70b-instruct:free',
        failoverOccurred: true,
        fallbackFromProvider: 'gemini',
        fallbackFromModel: 'gemini-3.1-flash-lite',
        partialRecovered: false,
        timestamp: '2026-11-30T09:00:02.000Z',
      },
    },
    {
      id: 'user-voice-synced',
      data: {
        id: 'user-voice-synced',
        requestId: 'req_100',
        role: 'user',
        content: 'Read my voice prompt',
        syncStatus: 'synced',
        persistenceStatus: 'persisted',
        isVoice: true,
        voiceStatus: 'completed',
        timestamp: '2026-11-30T09:00:01.000Z',
      },
    },
  ]);

  assert.deepEqual(
    ordered.map((m) => m.id),
    ['legacy-ai-no-meta', 'user-voice-synced', 'ai-save-failed']
  );

  // Legacy doc must NOT fabricate status/provider/modelUsed
  assert.equal(ordered[0].status, undefined);
  assert.equal(ordered[0].provider, undefined);
  assert.equal(ordered[0].modelUsed, undefined);

  // User voice prompt preserves syncStatus + voiceStatus
  assert.equal(ordered[1].syncStatus, 'synced');
  assert.equal(ordered[1].persistenceStatus, 'persisted');
  assert.equal(ordered[1].isVoice, true);
  assert.equal(ordered[1].voiceStatus, 'completed');

  // Failed persistence AI record preserves exact save_failed + fallback model metadata
  assert.equal(ordered[2].status, 'save_failed');
  assert.equal(ordered[2].persistenceStatus, 'save_failed');
  assert.equal(ordered[2].persistenceError, 'Firestore permission denied');
  assert.equal(ordered[2].fallbackFromProvider, 'gemini');
  assert.equal(ordered[2].fallbackFromModel, 'gemini-3.1-flash-lite');
});

test('R9: Backup validation, Firestore rules, and blueprint allow all Phase 19 & Voice tracking fields safely', () => {
  const backupResult = validateRestoreBackupPayload({
    metadata: {
      projectIdentifier: 'aadesh-ai-global',
      schemaVersion: '1.0',
      backupTimestamp: '2026-11-30T10:00:00.000Z',
      totalDocuments: 2,
    },
    collectionManifest: [
      'users/{userId}/conversations/{convId}/messages',
      'users/{userId}/voiceHistory',
    ],
    collections: {
      'users/{userId}/conversations/{convId}/messages': [
        {
          id: 'm1',
          userId: 'u1',
          conversationId: 'c1',
          requestId: 'req_backup_1',
          role: 'model',
          content: 'Partial content',
          status: 'interrupted',
          persistenceStatus: 'checkpointed',
          failureReason: 'Stream closed',
          partialRecovered: true,
          fallbackFromProvider: 'gemini',
          fallbackFromModel: 'gemini-3.1-flash-lite',
          timestamp: '2026-11-30T10:00:00.000Z',
        },
      ],
      'users/{userId}/voiceHistory': [
        {
          id: 'v1',
          userId: 'u1',
          transcript: 'Hello voice',
          language: 'en-US',
          durationSeconds: 3,
          timestamp: '2026-11-30T10:00:00.000Z',
          requestType: 'stt',
          status: 'completed',
          provider: 'gemini',
          modelUsed: 'gemini-2.5-flash',
        },
      ],
    },
  });
  assert.equal(backupResult.valid, true, `Expected valid backup, got errors: ${backupResult.errors.join('; ')}`);

  const rules = fs.readFileSync(path.join(ROOT_DIR, 'firestore.rules'), 'utf-8');
  const blueprint = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'firebase-blueprint.json'), 'utf-8'));

  for (const field of [
    'requestId',
    'syncStatus',
    'persistenceStatus',
    'persistenceError',
    'failureReason',
    'partialRecovered',
    'checkpointedAt',
    'completedAt',
    'voiceStatus',
    'fallbackFromModel',
  ]) {
    assert.ok(blueprint.entities.ChatMessage.properties[field], `Blueprint missing ChatMessage.${field}`);
    assert.ok(rules.includes(`'${field}'`), `firestore.rules missing ${field}`);
  }
  for (const status of ['pending', 'generating', 'completed', 'failed', 'interrupted', 'cancelled', 'save_failed']) {
    assert.ok(rules.includes(`'${status}'`), `firestore.rules missing status ${status}`);
  }
});
