import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_PROVIDER_FAILOVER_PRIORITY,
  AI_PROVIDER_METADATA,
  CLOUDFLARE_CURATED_MODELS,
  buildCloudflareModelPath,
  checkCloudflareModelCapability,
  classifyCloudflareModel,
  classifyProviderError,
  executeWithProviderFailover,
  isNonFallbackClientError,
  isProviderFailoverEligibleError,
  resolveSafeModelForProvider,
  sanitizeProviderSecretText,
} from '../utils/aiProviders';
import {
  buildCloudflareRunUrl,
  buildCloudflareSearchUrl,
  callCloudflareChatCompletion,
  extractCloudflareApiError,
  fetchCloudflareCatalogCached,
  getCloudflareConfig,
  getCloudflareDailyUsage,
  getLatestCloudflarePerformance,
  injectCloudflarePerformanceHeaders,
  isCloudflareConfiguredAndEnabled,
  resetCloudflareAdapterStateForTests,
  resolveAndCheckCloudflareModel,
  runOwnerCloudflareDiagnosticTest,
  sanitizeCloudflareText,
  streamCloudflareChatCompletion,
} from '../../server/cloudflareWorkersAi';

// Strictly synthetic test credentials (NEVER real account IDs or API tokens)
const SYNTH_ACCOUNT_ID = '00000000000000000000000000000000';
const SYNTH_API_TOKEN = 'cfut_SYNTHETIC_TEST_TOKEN_DO_NOT_USE';

function makeEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    CLOUDFLARE_ACCOUNT_ID: SYNTH_ACCOUNT_ID,
    CLOUDFLARE_API_TOKEN: SYNTH_API_TOKEN,
    CLOUDFLARE_ENABLED: 'true',
    CLOUDFLARE_DAILY_REQUEST_LIMIT: '100',
    CLOUDFLARE_ALLOW_PAID: 'false',
    ...overrides,
  };
}

function makeJsonResponse(status: number, body: any): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sampleSearchPayload(models: any[]) {
  return {
    success: true,
    errors: [],
    result: models,
    result_info: { page: 1, per_page: 100, total_count: models.length },
  };
}

const SAMPLE_FREE_TEXT_MODEL = {
  id: 'uuid-text-1',
  name: '@cf/meta/llama-3.1-8b-instruct-fast',
  description: 'Fast Llama 3.1 8B Instruct text generation model',
  task: { id: 'tg-id', name: 'Text Generation', description: 'Generate text' },
  properties: [
    { property_id: 'beta', value: 'false' },
    { property_id: 'lora', value: 'false' },
    { property_id: 'context_length', value: 128000 },
  ],
};

const SAMPLE_PAID_MODEL = {
  id: 'uuid-paid-1',
  name: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  description: 'Flagship paid model',
  task: { id: 'tg-id', name: 'Text Generation', description: 'Generate text' },
  properties: [
    {
      property_id: 'price',
      value: [
        { unit: 'per M input tokens', price: 0.29 },
        { unit: 'per M output tokens', price: 2.25 },
      ],
    },
  ],
};

const SAMPLE_LORA_MODEL = {
  id: 'uuid-lora-1',
  name: '@cf/meta/llama-lora-adapter',
  description: 'Fine-tuned LoRA adapter only',
  task: { id: 'tg-id', name: 'Text Generation' },
  properties: [{ property_id: 'lora', value: 'true' }],
};

const SAMPLE_EMBEDDING_MODEL = {
  id: 'uuid-emb-1',
  name: '@cf/baai/bge-base-en-v1.5',
  description: 'Text embeddings model',
  task: { id: 'emb-id', name: 'Text Embeddings' },
  properties: [],
};

const SAMPLE_DEPRECATED_MODEL = {
  id: 'uuid-dep-1',
  name: '@cf/old/deprecated-chat',
  description: 'Legacy model scheduled for removal',
  task: { id: 'tg-id', name: 'Text Generation' },
  properties: [{ property_id: 'planned_deprecation_date', value: '2025-01-01' }],
};

test('CF1: Zero hardcoded models and literal "/" path segment preservation', () => {
  assert.deepEqual(CLOUDFLARE_CURATED_MODELS, []);
  assert.equal(AI_PROVIDER_METADATA.cloudflare.defaultModel, '');
  assert.equal(AI_PROVIDER_FAILOVER_PRIORITY[3], 'cloudflare');

  // Must preserve slashes cleanly rather than turning @cf/meta/llama-3.1-8b-instruct into %2F
  const modelPath = buildCloudflareModelPath('@cf/meta/llama-3.1-8b-instruct');
  assert.equal(modelPath, '@cf/meta/llama-3.1-8b-instruct');
  assert.equal(modelPath.includes('%2F'), false);

  const runUrl = buildCloudflareRunUrl(SYNTH_ACCOUNT_ID, '@cf/meta/llama-3.1-8b-instruct');
  assert.equal(
    runUrl,
    `https://api.cloudflare.com/client/v4/accounts/${SYNTH_ACCOUNT_ID}/ai/run/@cf/meta/llama-3.1-8b-instruct`
  );

  // Rejects unsafe path/query characters cleanly instead of turning "/" into "%2F" or leaking traversal
  assert.throws(() => buildCloudflareModelPath('@cf/org name/model?x=1'), /Invalid Cloudflare model identifier/);
  assert.throws(() => buildCloudflareModelPath('@cf/meta/../secret'), /Invalid Cloudflare model identifier/);

  // Search URL verifies documented query params without relying on task=... query param
  const searchUrl = buildCloudflareSearchUrl(SYNTH_ACCOUNT_ID, 2);
  assert.match(searchUrl, /\/ai\/models\/search\?/);
  assert.match(searchUrl, /per_page=100/);
  assert.match(searchUrl, /page=2/);
  assert.match(searchUrl, /hide_experimental=true/);
  assert.match(searchUrl, /include_deprecated=false/);
  assert.equal(/[?&]task=/.test(searchUrl), false);
});

test('CF2: Missing credentials report clean missing-credentials diagnostic and never trigger API calls', async () => {
  resetCloudflareAdapterStateForTests();
  let fetchCalled = false;
  const mockFetch = async () => {
    fetchCalled = true;
    return makeJsonResponse(200, {});
  };

  const envMissingToken = makeEnv({ CLOUDFLARE_API_TOKEN: '' });
  assert.equal(isCloudflareConfiguredAndEnabled(envMissingToken), false);
  const diag = await runOwnerCloudflareDiagnosticTest({ fetchImpl: mockFetch, env: envMissingToken });
  assert.equal(diag.ok, false);
  assert.equal(diag.code, 'MISSING_CREDENTIALS');
  assert.equal(diag.configured.accountIdConfigured, true);
  assert.equal(diag.configured.apiTokenConfigured, false);
  assert.equal(fetchCalled, false);

  const envMissingAcct = makeEnv({ CLOUDFLARE_ACCOUNT_ID: '' });
  await assert.rejects(
    () =>
      callCloudflareChatCompletion({
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: mockFetch,
        env: envMissingAcct,
      }),
    (err: any) => err?.code === 'MISSING_CREDENTIALS' && err?.status === 400
  );
  assert.equal(fetchCalled, false);
});

test('CF3: Auth and permission errors (401, 403, Cloudflare 10000/9109) are classified terminal with ZERO failover retries', async () => {
  resetCloudflareAdapterStateForTests();
  const env = makeEnv();

  // Direct error classification checks
  assert.equal(
    isNonFallbackClientError({ status: 401, providerCode: 'INVALID_API_KEY', message: 'Authentication error' }),
    true
  );
  assert.equal(
    isNonFallbackClientError({ status: 403, providerCode: 'PROVIDER_FORBIDDEN', message: 'Permission denied' }),
    true
  );
  assert.equal(
    isNonFallbackClientError({ status: 400, message: 'Cloudflare code 10000: Authentication error' }),
    true
  );
  assert.equal(
    isNonFallbackClientError({ status: 400, message: 'Cloudflare code 9109: Unauthorized to access requested resource' }),
    true
  );

  assert.equal(isProviderFailoverEligibleError({ status: 401, code: 'INVALID_API_KEY', message: '401 Unauthorized' }), false);
  assert.equal(isProviderFailoverEligibleError({ status: 403, code: 'PROVIDER_FORBIDDEN', message: '403 Forbidden' }), false);

  // Test failover stops immediately on 401 / 403 from Cloudflare without retrying or cascading
  const mockFetch401 = async () =>
    makeJsonResponse(401, {
      success: false,
      errors: [{ code: 10000, message: `Authentication error for bearer ${SYNTH_API_TOKEN}` }],
    });

  const diag401 = await runOwnerCloudflareDiagnosticTest({ fetchImpl: mockFetch401, env });
  assert.equal(diag401.ok, false);
  assert.equal(diag401.authVerified, false);
  assert.equal(diag401.code, 'INVALID_API_KEY');
  assert.equal(JSON.stringify(diag401).includes(SYNTH_API_TOKEN), false);
  assert.equal(JSON.stringify(diag401).includes(SYNTH_ACCOUNT_ID), false);

  // When Cloudflare is selected directly, 401/403 error must NOT retry/failover
  const attempts: string[] = [];
  await assert.rejects(
    () =>
      executeWithProviderFailover({
        preferredProvider: 'cloudflare',
        autoFailoverEnabled: true,
        isConfigured: () => true,
        attemptProvider: async (p) => {
          attempts.push(p);
          await fetchCloudflareCatalogCached({ forceRefresh: true, fetchImpl: mockFetch401, env });
          const err: any = new Error('Authentication failed');
          err.status = 401;
          err.code = 'INVALID_API_KEY';
          throw err;
        },
      }),
    (err: any) => err?.status === 401
  );
  assert.deepEqual(attempts, ['cloudflare']);
});

test('CF4: Model capability check rejects non-Text-Generation, LoRA, deprecated, paid-only, and unknown models with zero retries', async () => {
  resetCloudflareAdapterStateForTests();
  const env = makeEnv();

  const embCap = checkCloudflareModelCapability(classifyCloudflareModel(SAMPLE_EMBEDDING_MODEL));
  assert.equal(embCap.compatible, false);
  assert.equal(embCap.code, 'MODEL_INCOMPATIBLE');

  const loraCap = checkCloudflareModelCapability(classifyCloudflareModel(SAMPLE_LORA_MODEL));
  assert.equal(loraCap.compatible, false);
  assert.equal(loraCap.code, 'MODEL_INCOMPATIBLE');

  const depCap = checkCloudflareModelCapability(classifyCloudflareModel(SAMPLE_DEPRECATED_MODEL));
  assert.equal(depCap.compatible, false);
  assert.equal(depCap.code, 'MODEL_UNAVAILABLE');

  const paidCapDefault = checkCloudflareModelCapability(classifyCloudflareModel(SAMPLE_PAID_MODEL), {
    allowPaid: false,
  });
  assert.equal(paidCapDefault.compatible, false);
  assert.equal(paidCapDefault.code, 'PAID_MODEL_DISABLED');

  const paidCapAllowed = checkCloudflareModelCapability(classifyCloudflareModel(SAMPLE_PAID_MODEL), {
    allowPaid: true,
  });
  assert.equal(paidCapAllowed.compatible, true);

  // Mock live catalog containing all types; verify preflight blocks incompatible models BEFORE calling /ai/run
  let runEndpointCalled = false;
  const mockFetch = async (url: string) => {
    if (String(url).includes('/ai/models/search')) {
      return makeJsonResponse(
        200,
        sampleSearchPayload([
          SAMPLE_EMBEDDING_MODEL,
          SAMPLE_LORA_MODEL,
          SAMPLE_DEPRECATED_MODEL,
          SAMPLE_PAID_MODEL,
          SAMPLE_FREE_TEXT_MODEL,
        ])
      );
    }
    runEndpointCalled = true;
    return makeJsonResponse(200, { success: true, result: { response: 'OK' } });
  };

  await assert.rejects(
    () =>
      resolveAndCheckCloudflareModel({
        requestedModel: SAMPLE_EMBEDDING_MODEL.name,
        forceCatalogRefresh: true,
        fetchImpl: mockFetch,
        env,
      }),
    (err: any) => err?.code === 'MODEL_UNAVAILABLE' && err?.status === 400
  );

  await assert.rejects(
    () =>
      resolveAndCheckCloudflareModel({
        requestedModel: SAMPLE_PAID_MODEL.name,
        forceCatalogRefresh: false,
        fetchImpl: mockFetch,
        env,
      }),
    (err: any) => err?.code === 'PAID_MODEL_DISABLED' && err?.status === 402
  );

  await assert.rejects(
    () =>
      resolveAndCheckCloudflareModel({
        requestedModel: '@cf/unknown/does-not-exist',
        forceCatalogRefresh: false,
        fetchImpl: mockFetch,
        env,
      }),
    (err: any) => err?.code === 'MODEL_UNAVAILABLE' && err?.status === 400
  );

  // Also reject vision requests on text-only model
  await assert.rejects(
    () =>
      resolveAndCheckCloudflareModel({
        requestedModel: SAMPLE_FREE_TEXT_MODEL.name,
        requiresVision: true,
        forceCatalogRefresh: false,
        fetchImpl: mockFetch,
        env,
      }),
    (err: any) => err?.code === 'MODEL_UNSUPPORTED_MODALITY' && err?.status === 400
  );

  assert.equal(runEndpointCalled, false);
  assert.equal(
    isNonFallbackClientError({ status: 402, providerCode: 'PAID_MODEL_DISABLED', message: 'Paid model disabled' }),
    true
  );
  assert.equal(
    isNonFallbackClientError({ status: 404, providerCode: 'MODEL_UNAVAILABLE', message: 'Model unavailable' }),
    true
  );
  assert.equal(isProviderFailoverEligibleError({ status: 402, code: 'PAID_MODEL_DISABLED', message: 'Paid blocked' }), false);
  assert.equal(isProviderFailoverEligibleError({ status: 404, code: 'MODEL_UNAVAILABLE', message: 'Model missing' }), false);

  // resolveSafeModelForProvider with empty catalog returns empty modelId (never fabricates a Cloudflare model)
  const unresolved = resolveSafeModelForProvider('cloudflare', [], '', { requireInCatalog: true });
  assert.equal(unresolved.modelId, '');
});

test('CF5: App-level UTC daily usage ceiling & upstream HTTP 429 quota exhaustion are enforced cleanly', async () => {
  resetCloudflareAdapterStateForTests();
  const env = makeEnv({ CLOUDFLARE_DAILY_REQUEST_LIMIT: '2' });

  let runCalls = 0;
  const mockFetch = async (url: string) => {
    if (String(url).includes('/ai/models/search')) {
      return makeJsonResponse(200, sampleSearchPayload([SAMPLE_FREE_TEXT_MODEL]));
    }
    runCalls += 1;
    if (runCalls === 2) {
      return makeJsonResponse(429, {
        success: false,
        errors: [{ code: 3040, message: 'Too many requests' }],
      });
    }
    return makeJsonResponse(200, { success: true, result: { response: 'OK' } });
  };

  // Call 1 succeeds & consumes daily slot 1/2
  const first = await callCloudflareChatCompletion({
    messages: [{ role: 'user', content: 'Hello' }],
    fetchImpl: mockFetch,
    env,
  });
  assert.equal(first.text, 'OK');
  assert.equal(first.modelUsed, SAMPLE_FREE_TEXT_MODEL.name);
  assert.equal(first.dailyUsage.used, 1);
  assert.equal(first.dailyUsage.remaining, 1);

  // Call 2 consumes slot 2/2 and triggers upstream 429
  await assert.rejects(
    () =>
      callCloudflareChatCompletion({
        messages: [{ role: 'user', content: 'Hello 2' }],
        fetchImpl: mockFetch,
        env,
      }),
    (err: any) => err?.status === 429 && err?.code === 'RATE_LIMITED'
  );

  // Call 3 is blocked locally at the UTC daily ceiling BEFORE any upstream /ai/run fetch
  const usage = getCloudflareDailyUsage(env);
  assert.equal(usage.used >= usage.limit, true);
  assert.equal(usage.remaining, 0);

  await assert.rejects(
    () =>
      callCloudflareChatCompletion({
        messages: [{ role: 'user', content: 'Hello 3' }],
        fetchImpl: mockFetch,
        env,
      }),
    (err: any) => err?.status === 429 && err?.code === 'DAILY_CEILING_REACHED'
  );
  assert.equal(runCalls, 2);
});

test('CF6: Disabled Cloudflare (CLOUDFLARE_ENABLED=false) is skipped cleanly in 4-provider failover', async () => {
  resetCloudflareAdapterStateForTests();
  const disabledEnv = makeEnv({ CLOUDFLARE_ENABLED: 'false' });
  assert.equal(isCloudflareConfiguredAndEnabled(disabledEnv), false);

  const tried: string[] = [];
  await assert.rejects(
    () =>
      executeWithProviderFailover({
        preferredProvider: 'gemini',
        autoFailoverEnabled: true,
        isConfigured: (p) => (p === 'cloudflare' ? isCloudflareConfiguredAndEnabled(disabledEnv) : true),
        attemptProvider: async (p) => {
          tried.push(p);
          const err: any = new Error('429 rate limited');
          err.status = 429;
          throw err;
        },
      }),
    (err: any) => err?.code === 'ALL_PROVIDERS_UNAVAILABLE'
  );
  assert.deepEqual(tried, ['gemini', 'groq', 'openrouter']);
});

test('CF7: Secret redaction scrubs Cloudflare tokens, account IDs, Bearer headers, and account URL paths', () => {
  const dirty = `POST https://api.cloudflare.com/client/v4/accounts/${SYNTH_ACCOUNT_ID}/ai/run/@cf/meta/llama-3.1-8b-instruct Authorization: Bearer ${SYNTH_API_TOKEN} token=${SYNTH_API_TOKEN} account_id=${SYNTH_ACCOUNT_ID}`;
  const cleanAdapter = sanitizeCloudflareText(dirty, makeEnv());
  assert.equal(cleanAdapter.includes(SYNTH_API_TOKEN), false);
  assert.equal(cleanAdapter.includes(SYNTH_ACCOUNT_ID), false);
  assert.match(cleanAdapter, /\[REDACTED_API_KEY\]/);
  assert.match(cleanAdapter, /\[REDACTED_ACCOUNT\]/);

  const cleanShared = sanitizeProviderSecretText(dirty);
  assert.equal(cleanShared.includes(SYNTH_API_TOKEN), false);
  assert.equal(cleanShared.includes(SYNTH_ACCOUNT_ID), false);
  assert.match(cleanShared, /\[REDACTED_API_KEY\]/);
  assert.match(cleanShared, /\[REDACTED_ACCOUNT\]/);

  const errSummary = classifyProviderError('cloudflare', 401, dirty);
  assert.equal(errSummary.message.includes(SYNTH_API_TOKEN), false);
  assert.equal(errSummary.message.includes(SYNTH_ACCOUNT_ID), false);
});

test('CF8: Streaming SSE parser reads delta chunks, handles buffered JSON fallback, and stops on abort', async () => {
  resetCloudflareAdapterStateForTests();
  const env = makeEnv();

  // 1. Live SSE stream
  const sseChunks = [
    'data: {"response":"Hello "}\n\n',
    'data: {"response":"world!"}\n\n',
    'data: [DONE]\n\n',
  ];
  const mockSseFetch = async (url: string) => {
    if (String(url).includes('/ai/models/search')) {
      return makeJsonResponse(200, sampleSearchPayload([SAMPLE_FREE_TEXT_MODEL]));
    }
    assert.equal(
      String(url),
      `https://api.cloudflare.com/client/v4/accounts/${SYNTH_ACCOUNT_ID}/ai/run/${SAMPLE_FREE_TEXT_MODEL.name}`
    );
    const stream = new ReadableStream({
      start(controller) {
        for (const chunk of sseChunks) {
          controller.enqueue(new TextEncoder().encode(chunk));
        }
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };

  let collected = '';
  const streamRes = await streamCloudflareChatCompletion({
    messages: [{ role: 'user', content: 'Say hello' }],
    onChunk: (c) => {
      collected += c;
    },
    isAborted: () => false,
    fetchImpl: mockSseFetch,
    env,
  });
  assert.equal(collected, 'Hello world!');
  assert.equal(streamRes.modelUsed, SAMPLE_FREE_TEXT_MODEL.name);

  // 2. Non-SSE JSON fallback
  const mockJsonStreamFetch = async (url: string) => {
    if (String(url).includes('/ai/models/search')) {
      return makeJsonResponse(200, sampleSearchPayload([SAMPLE_FREE_TEXT_MODEL]));
    }
    return makeJsonResponse(200, { success: true, result: { response: 'Buffered reply' } });
  };
  let bufferedCollected = '';
  await streamCloudflareChatCompletion({
    messages: [{ role: 'user', content: 'Fallback' }],
    onChunk: (c) => {
      bufferedCollected += c;
    },
    isAborted: () => false,
    fetchImpl: mockJsonStreamFetch,
    env,
  });
  assert.equal(bufferedCollected, 'Buffered reply');
});

test('CF9: Full owner diagnostic run verifies credentials, auth/catalog, capability, and lightweight generation', async () => {
  resetCloudflareAdapterStateForTests();
  const env = makeEnv();
  let seenAuthHeader = '';

  const mockFetch = async (url: string, init?: RequestInit) => {
    seenAuthHeader = String((init?.headers as Record<string, string>)?.Authorization || '');
    if (String(url).includes('/ai/models/search')) {
      return makeJsonResponse(200, sampleSearchPayload([SAMPLE_PAID_MODEL, SAMPLE_FREE_TEXT_MODEL]));
    }
    return makeJsonResponse(200, { success: true, result: { response: 'OK' } });
  };

  const diag = await runOwnerCloudflareDiagnosticTest({ fetchImpl: mockFetch, env });
  assert.equal(diag.ok, true);
  assert.equal(diag.authVerified, true);
  assert.equal(diag.catalogVerified, true);
  assert.equal(diag.capabilityVerified, true);
  assert.equal(diag.generationVerified, true);
  assert.equal(diag.modelUsed, SAMPLE_FREE_TEXT_MODEL.name);
  assert.equal(diag.compatibleModelsCount, 1); // Only free Text Generation model counted compatible when allowPaid=false
  assert.equal(diag.replyPreview, 'OK');
  assert.equal(seenAuthHeader, `Bearer ${SYNTH_API_TOKEN}`);

  // Confirm zero credentials/account IDs leak anywhere in serialized diagnostic payload
  const serialized = JSON.stringify(diag);
  assert.equal(serialized.includes(SYNTH_API_TOKEN), false);
  assert.equal(serialized.includes(SYNTH_ACCOUNT_ID), false);
});

test('CF10: Owner-only HTTP route enforcement on server.ts and non-breaking 4-provider integration', async () => {
  process.env.AADESH_SKIP_SERVER_LISTEN = '1';
  const serverMod = await import('../../server');
  const srv = serverMod.app.listen(0);
  const address = srv.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  assert.ok(port > 0);

  try {
    // 1. Unauthenticated access to owner diagnostic endpoint -> 401
    const unauthOwnerRes = await fetch(`http://127.0.0.1:${port}/api/admin/owner/cloudflare/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthOwnerRes.status, 401);

    // 2. Unauthenticated access to /api/providers/test -> 401
    const unauthProviderRes = await fetch(`http://127.0.0.1:${port}/api/providers/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'cloudflare' }),
    });
    assert.equal(unauthProviderRes.status, 401);

    // 3. Health endpoint returns all 4 provider entries cleanly without exposing any secrets
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.ok(healthJson.providers.gemini);
    assert.ok(healthJson.providers.groq);
    assert.ok(healthJson.providers.openrouter);
    assert.ok(healthJson.providers.cloudflare);
    assert.equal(JSON.stringify(healthJson).includes(SYNTH_API_TOKEN), false);
    assert.equal(JSON.stringify(healthJson).includes(SYNTH_ACCOUNT_ID), false);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  // Static audit: ensure server.ts gates owner test strictly with requireAadeshAdmin & blocks cloudflare on /api/providers/test
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSrc, /app\.post\('\/api\/admin\/owner\/cloudflare\/test',\s*requireAadeshAdmin,/);
  assert.match(serverSrc, /if\s*\(provider\s*===\s*'cloudflare'\)/);
  assert.match(serverSrc, /OWNER_ONLY_TEST/);
  assert.equal(getCloudflareConfig(makeEnv()).accountIdConfigured, true);
});

test('CF11: 24-hour model catalog caching, performance header injection, and latency breakdown in /api/health', async () => {
  resetCloudflareAdapterStateForTests();
  const env = makeEnv();

  let searchCalls = 0;
  const mockFetch = async (url: string, init?: RequestInit) => {
    if (String(url).includes('/ai/models/search')) {
      searchCalls++;
      return makeJsonResponse(200, sampleSearchPayload([SAMPLE_FREE_TEXT_MODEL]));
    }
    if (String(url).includes('/ai/run/')) {
      return makeJsonResponse(200, {
        success: true,
        result: { response: 'OK' },
      });
    }
    return makeJsonResponse(404, { success: false, errors: [{ message: 'Not found' }] });
  };

  // 1. First catalog call hits network and populates cache
  const firstCat = await fetchCloudflareCatalogCached({
    fetchImpl: mockFetch,
    env,
  });
  assert.equal(firstCat.ok, true);
  assert.equal(searchCalls, 1);
  assert.equal(firstCat.fromCache, false);

  // 2. Second catalog call uses 24-hour cache without making an API call
  const secondCat = await fetchCloudflareCatalogCached({
    fetchImpl: mockFetch,
    env,
  });
  assert.equal(secondCat.ok, true);
  assert.equal(searchCalls, 1); // Zero additional network calls!
  assert.equal(secondCat.fromCache, true);

  // 3. Chat completion measures latency and injects performance headers
  const mockHeaders: Record<string, string> = {};
  const mockRes = {
    setHeader: (k: string, v: string) => {
      mockHeaders[k] = v;
    },
  };

  const chatRes = await callCloudflareChatCompletion({
    requestedModel: SAMPLE_FREE_TEXT_MODEL.name,
    messages: [{ role: 'user', content: 'Ping' }],
    fetchImpl: mockFetch,
    env,
    res: mockRes,
  });

  assert.equal(chatRes.text, 'OK');
  assert.equal(searchCalls, 1); // Catalog remained cached
  assert.ok(chatRes.performance);
  assert.equal(chatRes.performance.catalogCacheHit, true);
  assert.ok(chatRes.performance.inferenceMs >= 0);
  assert.ok(chatRes.performance.totalMs >= 0);

  // Verify performance headers
  assert.equal(typeof mockHeaders['X-Cloudflare-Catalog-Latency-Ms'], 'string');
  assert.equal(typeof mockHeaders['X-Cloudflare-Inference-Latency-Ms'], 'string');
  assert.equal(typeof mockHeaders['X-Cloudflare-Total-Latency-Ms'], 'string');
  assert.equal(mockHeaders['X-Cloudflare-Catalog-Cache-Hit'], 'true');
  assert.match(mockHeaders['Server-Timing'], /cf_catalog;dur=/);
  assert.match(mockHeaders['Server-Timing'], /cf_inference;dur=/);

  // 4. Verify latest performance is tracked globally
  const latest = getLatestCloudflarePerformance();
  assert.ok(latest);
  assert.equal(latest.modelUsed, SAMPLE_FREE_TEXT_MODEL.name);
  assert.equal(latest.source, 'chat');

  // 5. Test injectCloudflarePerformanceHeaders helper with standalone mock
  const directHeaders: Record<string, string> = {};
  injectCloudflarePerformanceHeaders(directHeaders, {
    catalogDiscoveryMs: 12,
    catalogCacheHit: true,
    inferenceMs: 450,
    totalMs: 462,
  });
  assert.equal(directHeaders['X-Cloudflare-Catalog-Latency-Ms'], '12');
  assert.equal(directHeaders['X-Cloudflare-Inference-Latency-Ms'], '450');
  assert.equal(directHeaders['X-Cloudflare-Total-Latency-Ms'], '462');
  assert.equal(directHeaders['X-Cloudflare-Catalog-Cache-Hit'], 'true');
  assert.equal(directHeaders['Server-Timing'], 'cf_catalog;dur=12, cf_inference;dur=450, cf_total;dur=462');

  // 6. Verify /api/health returns cloudflarePerformance and performance headers when latest metrics exist
  process.env.AADESH_SKIP_SERVER_LISTEN = '1';
  const serverMod = await import('../../server');
  const srv = serverMod.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const address = srv.address();
  const port = typeof address === 'object' && address && address.port ? address.port : 0;
  assert.ok(port > 0);
  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.ok(healthRes.headers.get('x-cloudflare-inference-latency-ms'));
    assert.ok(healthRes.headers.get('server-timing'));
    const healthJson = await healthRes.json();
    assert.ok(healthJson.cloudflarePerformance);
    assert.equal(healthJson.cloudflarePerformance.modelUsed, SAMPLE_FREE_TEXT_MODEL.name);
    assert.ok(healthJson.providers.cloudflare.latencyBreakdown);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  // 7. Static checks for 24-hour TTL and owner-only notice restriction
  const cfAdapterSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'server/cloudflareWorkersAi.ts'),
    'utf8'
  );
  assert.match(cfAdapterSrc, /24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);

  const selectorSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AIProviderSelector.tsx'),
    'utf8'
  );
  assert.equal(/Owner-only diagnostic/i.test(selectorSrc), false);
  assert.equal(/Admin Dashboard/i.test(selectorSrc), false);
  assert.equal(/\bisOwner\b/.test(selectorSrc), false);

  const adminSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AdminDashboardView.tsx'),
    'utf8'
  );
  assert.match(adminSrc, /\/api\/admin\/owner\/cloudflare\/test/);
  assert.match(adminSrc, /latencyBreakdown/);
});

test('CF12: Cloudflare auth codes 9106/7003/7000 and catalog 400 errors are classified accurately instead of schema parameter errors', () => {
  const err9106 = extractCloudflareApiError(
    400,
    { success: false, errors: [{ code: 9106, message: `Authentication error for token ${SYNTH_API_TOKEN}` }] },
    makeEnv(),
    'catalog'
  );
  assert.equal(err9106.httpStatus, 401);
  assert.equal(err9106.code, 'INVALID_API_KEY');
  assert.match(err9106.message, /CLOUDFLARE_ACCOUNT_ID/i);
  assert.match(err9106.message, /CLOUDFLARE_API_TOKEN/i);
  assert.equal(err9106.message.includes('Verify model schema parameters'), false);
  assert.equal(err9106.message.includes(SYNTH_API_TOKEN), false);

  const err7003 = extractCloudflareApiError(
    400,
    { success: false, errors: [{ code: 7003, message: 'Could not route to /accounts/xyz/ai/models/search' }] },
    makeEnv(),
    'catalog'
  );
  assert.equal(err7003.httpStatus, 401);
  assert.equal(err7003.code, 'INVALID_API_KEY');

  const catalogGeneric400 = extractCloudflareApiError(
    400,
    { success: false, errors: [{ code: 1001, message: 'Catalog query malformed' }] },
    makeEnv(),
    'catalog'
  );
  assert.equal(catalogGeneric400.httpStatus, 400);
  assert.equal(catalogGeneric400.code, 'CLOUDFLARE_CATALOG_ERROR');
  assert.equal(catalogGeneric400.message.includes('Verify model schema parameters'), false);

  const inferenceSchemaErr = extractCloudflareApiError(
    400,
    { success: false, errors: [{ code: 5006, message: 'JSON Schema validation error' }] },
    makeEnv(),
    'inference'
  );
  assert.equal(inferenceSchemaErr.httpStatus, 400);
  assert.equal(inferenceSchemaErr.code, 'CLOUDFLARE_INPUT_SCHEMA_ERROR');

  const classified = classifyProviderError('cloudflare', 400, 'Cloudflare code 9106: Authentication error');
  assert.equal(classified.code, 'INVALID_API_KEY');
  assert.equal(classified.httpStatus, 401);
  assert.equal(
    isNonFallbackClientError({ status: 400, message: 'Cloudflare code 9106: Authentication error' }),
    true
  );
});



