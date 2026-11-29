import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyCloudflareMediaModel,
  fetchCloudflareModelCatalog,
} from '../utils/cloudflareModels';
import {
  atomicReserveAndExecuteQuota,
  checkAndRecordIdempotency,
  createInMemoryTransactionalQuotaStore,
  getDailyQuotaStatus,
  setQuotaStoreForTests,
} from '../../server/aiQuotaService';
import {
  callCloudflareImageGeneration,
  resetCloudflareAdapterStateForTests,
} from '../../server/cloudflareWorkersAi';

const SYNTH_ACCOUNT_ID = '00000000000000000000000000000000';
const SYNTH_API_TOKEN = 'cfut_SYNTHETIC_MEDIA_TEST_TOKEN_999';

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

function makeJsonResponse(status: number, body: any, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const SAMPLE_CATALOG_MIX = [
  {
    name: '@cf/meta/llama-3.1-8b-instruct',
    description: 'Text LLM',
    task: { name: 'Text Generation' },
    properties: [],
  },
  {
    name: '@cf/baai/bge-large-en-v1.5',
    description: 'Embeddings',
    task: { name: 'Text Embeddings' },
    properties: [],
  },
  {
    name: '@cf/stabilityai/stable-diffusion-xl-base-1.0',
    description: 'Diffusion text-to-image model',
    task: { name: 'Text-to-Image' },
    properties: [{ property_id: 'beta', value: 'false' }],
  },
  {
    name: '@cf/black-forest-labs/flux-1-schnell',
    description: 'Fast image generation model',
    task: { name: 'Text-to-Image' },
    properties: [{ property_id: 'price', value: [{ price: 0 }] }],
  },
  {
    name: '@cf/runwayml/stable-diffusion-v1-5-img2img',
    description: 'Image-to-image transformation model',
    task: { name: 'Image-to-Image' },
    properties: [],
  },
  {
    name: '@cf/paid/ultra-image-pro',
    description: 'Paid image generator',
    task: { name: 'Text-to-Image' },
    properties: [{ property_id: 'price', value: [{ price: 0.04 }] }],
  },
  {
    name: '@cf/experimental/beta-img',
    description: 'Experimental beta generator',
    task: { name: 'Text-to-Image' },
    properties: [{ property_id: 'beta', value: 'true' }],
  },
  {
    name: '@cf/old/sd-lora-adapter',
    description: 'LoRA weight adapter',
    task: { name: 'Text-to-Image' },
    properties: [{ property_id: 'lora', value: 'true' }],
  },
  {
    name: '@cf/old/retired-gen',
    description: 'Deprecated generator',
    task: { name: 'Text-to-Image' },
    properties: [{ property_id: 'planned_deprecation_date', value: '2025-01-01' }],
  },
  {
    name: '@cf/video/gen-v1',
    description: 'Text to video generator',
    task: { name: 'Text-to-Video' },
    properties: [],
  },
];

test('IMG1: fetchCloudflareModelCatalog discovers genuine image/video models and filters out text, LoRA, deprecated, beta, and paid models', async () => {
  const mockFetch = async (url: string, init?: RequestInit) => {
    assert.match(String(url), /\/ai\/models\/search\?/);
    assert.equal((init?.headers as Record<string, string>)?.Authorization, `Bearer ${SYNTH_API_TOKEN}`);
    return makeJsonResponse(200, {
      success: true,
      result: SAMPLE_CATALOG_MIX,
      result_info: { page: 1, per_page: 100, total_count: SAMPLE_CATALOG_MIX.length },
    });
  };

  const res = await fetchCloudflareModelCatalog({
    accountId: SYNTH_ACCOUNT_ID,
    apiToken: SYNTH_API_TOKEN,
    allowPaid: false,
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.totalScanned, SAMPLE_CATALOG_MIX.length);
  assert.deepEqual(
    res.textToImageModels.map((m) => m.id),
    ['@cf/black-forest-labs/flux-1-schnell', '@cf/stabilityai/stable-diffusion-xl-base-1.0']
  );
  assert.deepEqual(
    res.imageToImageModels.map((m) => m.id),
    ['@cf/runwayml/stable-diffusion-v1-5-img2img']
  );
  assert.deepEqual(
    res.videoModels.map((m) => m.id),
    ['@cf/video/gen-v1']
  );

  // Confirm paid model excluded by default, and included ONLY when allowPaid: true
  assert.equal(res.models.some((m) => m.id === '@cf/paid/ultra-image-pro'), false);
  const resPaid = await fetchCloudflareModelCatalog({
    accountId: SYNTH_ACCOUNT_ID,
    apiToken: SYNTH_API_TOKEN,
    allowPaid: true,
    fetchImpl: mockFetch,
  });
  assert.equal(resPaid.models.some((m) => m.id === '@cf/paid/ultra-image-pro'), true);
  assert.equal(classifyCloudflareMediaModel(SAMPLE_CATALOG_MIX[0]), null);
});

test('IMG2: fetchCloudflareModelCatalog handles HTTP 429 Retry-After backoff & scrubs secrets on failure', async () => {
  let calls = 0;
  const retrySuccessFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return makeJsonResponse(429, { success: false }, { 'Retry-After': '0' });
    }
    return makeJsonResponse(200, {
      success: true,
      result: [SAMPLE_CATALOG_MIX[2]],
      result_info: { page: 1, per_page: 100, total_count: 1 },
    });
  };

  const okRes = await fetchCloudflareModelCatalog({
    accountId: SYNTH_ACCOUNT_ID,
    apiToken: SYNTH_API_TOKEN,
    fetchImpl: retrySuccessFetch,
    maxRetries: 1,
  });
  assert.equal(okRes.ok, true);
  assert.equal(calls, 2);

  // Persistent 429 returns rateLimited: true cleanly
  const always429Fetch = async () =>
    makeJsonResponse(429, { success: false }, { 'Retry-After': '3' });
  const limitedRes = await fetchCloudflareModelCatalog({
    accountId: SYNTH_ACCOUNT_ID,
    apiToken: SYNTH_API_TOKEN,
    fetchImpl: always429Fetch,
    maxRetries: 0,
  });
  assert.equal(limitedRes.ok, false);
  assert.equal(limitedRes.rateLimited, true);
  assert.equal(limitedRes.code, 'RATE_LIMITED');
  assert.equal(limitedRes.retryAfterSeconds, 3);

  // 401 secret scrubbing
  const authFailFetch = async () =>
    makeJsonResponse(401, {
      success: false,
      errors: [
        {
          code: 10000,
          message: `Invalid token ${SYNTH_API_TOKEN} on account ${SYNTH_ACCOUNT_ID}`,
        },
      ],
    });
  const authRes = await fetchCloudflareModelCatalog({
    accountId: SYNTH_ACCOUNT_ID,
    apiToken: SYNTH_API_TOKEN,
    fetchImpl: authFailFetch,
    maxRetries: 0,
  });
  assert.equal(authRes.ok, false);
  assert.equal(authRes.code, 'INVALID_API_KEY');
  const serialized = JSON.stringify(authRes);
  assert.equal(serialized.includes(SYNTH_API_TOKEN), false);
  assert.equal(serialized.includes(SYNTH_ACCOUNT_ID), false);
});

test('IMG3: callCloudflareImageGeneration handles binary PNG, JSON base64, negative prompts, and blocks unsupported edits', async () => {
  resetCloudflareAdapterStateForTests();
  const env = makeEnv();
  const fakePngBytes = Buffer.alloc(100, 0x89);
  let capturedBody: any = null;
  let capturedUrl = '';

  // 1. Binary PNG response from text-to-image model (no img2img in catalog)
  const mockBinaryFetch = async (url: string, init?: RequestInit) => {
    if (String(url).includes('/ai/models/search')) {
      return makeJsonResponse(200, {
        success: true,
        result: [SAMPLE_CATALOG_MIX[2]], // stable-diffusion-xl-base-1.0
        result_info: { page: 1, per_page: 100, total_count: 1 },
      });
    }
    capturedUrl = String(url);
    capturedBody = JSON.parse(String(init?.body || '{}'));
    return new Response(fakePngBytes, {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    });
  };

  const genRes = await callCloudflareImageGeneration({
    prompt: 'Mountain sunrise in Nepal',
    negativePrompt: 'blurry, text',
    aspectRatio: '16:9',
    mode: 'generate',
    fetchImpl: mockBinaryFetch,
    env,
  });

  assert.equal(genRes.ok, true);
  assert.equal(genRes.modelUsed, '@cf/stabilityai/stable-diffusion-xl-base-1.0');
  assert.equal(genRes.mimeType, 'image/png');
  assert.equal(genRes.imageDataUrl, `data:image/png;base64,${fakePngBytes.toString('base64')}`);
  assert.equal(
    capturedUrl,
    `https://api.cloudflare.com/client/v4/accounts/${SYNTH_ACCOUNT_ID}/ai/run/@cf/stabilityai/stable-diffusion-xl-base-1.0`
  );
  assert.equal(capturedBody.width, 1024);
  assert.equal(capturedBody.height, 576);
  assert.equal(capturedBody.negative_prompt, 'blurry, text');

  // 2. Photo editing without verified image-to-image model fails honestly (400 MODEL_UNAVAILABLE)
  await assert.rejects(
    () =>
      callCloudflareImageGeneration({
        prompt: 'Make sky sunset orange',
        mode: 'edit',
        referenceImageData: `data:image/png;base64,${fakePngBytes.toString('base64')}`,
        fetchImpl: mockBinaryFetch,
        env,
      }),
    (err: any) => err?.status === 400 && err?.code === 'MODEL_UNAVAILABLE'
  );

  // 3. JSON base64 response with image-to-image model succeeds
  resetCloudflareAdapterStateForTests();
  const mockJsonImgFetch = async (url: string) => {
    if (String(url).includes('/ai/models/search')) {
      return makeJsonResponse(200, {
        success: true,
        result: [SAMPLE_CATALOG_MIX[4]], // stable-diffusion-v1-5-img2img
        result_info: { page: 1, per_page: 100, total_count: 1 },
      });
    }
    return makeJsonResponse(200, {
      success: true,
      result: { image: fakePngBytes.toString('base64') },
    });
  };

  const editRes = await callCloudflareImageGeneration({
    prompt: 'Add sunset lighting',
    mode: 'edit',
    referenceImageData: `data:image/png;base64,${fakePngBytes.toString('base64')}`,
    fetchImpl: mockJsonImgFetch,
    env,
  });
  assert.equal(editRes.ok, true);
  assert.equal(editRes.modelUsed, '@cf/runwayml/stable-diffusion-v1-5-img2img');
  assert.match(editRes.imageDataUrl, /^data:image\/png;base64,/);
});

test('IMG4: Atomic UTC daily quotas enforce max 2 generations & 1 edit under concurrent bursts, idempotency deduplicates retries, and failures roll back slots', async () => {
  const store = createInMemoryTransactionalQuotaStore();
  setQuotaStoreForTests(store);

  try {
    const uid = 'user_quota_test_1';

    // 1. Concurrent generation burst: 5 parallel attempts at limit=2 -> strictly 2 succeed, 3 hit 429
    const genResults = await Promise.allSettled(
      Array.from({ length: 5 }, (_, idx) =>
        atomicReserveAndExecuteQuota(
          { scope: `image_gen_${uid}`, limit: 2, releaseOnFailure: true, store },
          async () => ({ idx })
        )
      )
    );
    const genFulfilled = genResults.filter((r) => r.status === 'fulfilled');
    const genRejected = genResults.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected'
    );
    assert.equal(genFulfilled.length, 2);
    assert.equal(genRejected.length, 3);
    assert.ok(genRejected.every((r) => r.reason?.status === 429 && r.reason?.code === 'DAILY_CEILING_REACHED'));

    const genStatus = await getDailyQuotaStatus({ scope: `image_gen_${uid}`, limit: 2, store });
    assert.equal(genStatus.used, 2);
    assert.equal(genStatus.remaining, 0);

    // 2. Concurrent edit burst: 4 parallel attempts at limit=1 -> strictly 1 succeeds, 3 hit 429
    const editResults = await Promise.allSettled(
      Array.from({ length: 4 }, (_, idx) =>
        atomicReserveAndExecuteQuota(
          { scope: `image_edit_${uid}`, limit: 1, releaseOnFailure: true, store },
          async () => ({ idx })
        )
      )
    );
    assert.equal(editResults.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(editResults.filter((r) => r.status === 'rejected').length, 3);

    // 3. Failure reconciliation restores reserved slot
    const failUid = 'user_quota_rollback';
    await assert.rejects(
      () =>
        atomicReserveAndExecuteQuota(
          { scope: `image_gen_${failUid}`, limit: 2, releaseOnFailure: true, store },
          async () => {
            throw new Error('Upstream provider failed');
          }
        ),
      /Upstream provider failed/
    );
    const afterFailStatus = await getDailyQuotaStatus({
      scope: `image_gen_${failUid}`,
      limit: 2,
      store,
    });
    assert.equal(afterFailStatus.used, 0);
    assert.equal(afterFailStatus.remaining, 2);

    // 4. Idempotency key prevents duplicate execution & double-charging quota
    const idemUid = 'user_idem_test';
    let executions = 0;
    const runWithIdem = () =>
      checkAndRecordIdempotency(
        { idempotencyKey: 'imgreq-same-key-001', uid: idemUid, scope: 'img_generate', store },
        async () =>
          atomicReserveAndExecuteQuota(
            { scope: `image_gen_${idemUid}`, limit: 2, releaseOnFailure: true, store },
            async () => {
              executions += 1;
              return { imageDataUrl: 'data:image/png;base64,AAAA', executions };
            }
          )
      );

    const first = await runWithIdem();
    const replay = await runWithIdem();
    assert.equal(executions, 1);
    assert.deepEqual(replay, first);
    const idemStatus = await getDailyQuotaStatus({
      scope: `image_gen_${idemUid}`,
      limit: 2,
      store,
    });
    assert.equal(idemStatus.used, 1);
    assert.equal(idemStatus.remaining, 1);
  } finally {
    setQuotaStoreForTests(null);
  }
});

test('IMG5: Image Studio backend endpoints enforce auth, paid-model gate, quota ceilings, and zero frontend credential exposure', async () => {
  process.env.AADESH_SKIP_SERVER_LISTEN = '1';
  const serverMod = await import('../../server');
  const srv = serverMod.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const address = srv.address();
  const port = typeof address === 'object' && address && address.port ? address.port : 0;
  assert.ok(port > 0);

  try {
    // 1. Unauthenticated GET /api/images/models -> 401
    const modelsRes = await fetch(`http://127.0.0.1:${port}/api/images/models`);
    assert.equal(modelsRes.status, 401);

    // 2. Unauthenticated POST /api/images/generate -> 401
    const genRes = await fetch(`http://127.0.0.1:${port}/api/images/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Test mountain', mode: 'generate' }),
    });
    assert.equal(genRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  // Static security & integrity verification across backend & frontend
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSrc, /IMAGE_GENERATION_DAILY_LIMIT\s*=\s*2/);
  assert.match(serverSrc, /IMAGE_EDIT_DAILY_LIMIT\s*=\s*1/);
  assert.match(serverSrc, /PAID_MODEL_DISABLED/);
  assert.match(serverSrc, /GEMINI_ALLOW_PAID_IMAGE/);
  assert.match(serverSrc, /allowVectorFallback:\s*false/);
  assert.match(serverSrc, /checkAndRecordIdempotency/);
  assert.match(serverSrc, /atomicReserveAndExecuteQuota/);

  const studioSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ImageStudioView.tsx'),
    'utf8'
  );
  assert.equal(/CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|GEMINI_API_KEY|process\.env/.test(studioSrc), false);
  assert.match(studioSrc, /idempotencyKey/);
  assert.match(studioSrc, /mode === 'edit'/);

  const cfModelsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/cloudflareModels.ts'),
    'utf8'
  );
  assert.equal(/process\.env/.test(cfModelsSrc), false);
});
