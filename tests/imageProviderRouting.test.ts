import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';

process.env.AADESH_SKIP_SERVER_LISTEN = '1';
process.env.AADESH_TEST_MODE = '1';
process.env.NODE_ENV = 'test';

const {
  SHARED_IMAGE_GENERATION_DAILY_LIMIT,
  SHARED_IMAGE_EDIT_DAILY_LIMIT,
  resolveImageRoutePolicy,
} = await import('../server/imageRoutingPolicy.ts');
const { classifyNormalChatImageIntent } = await import('../src/utils/chatImageIntent.ts');
const { resetCloudflareAdapterStateForTests } = await import('../server/cloudflareWorkersAi.ts');
const { app, setFirebaseAuthVerifierForTests } = await import('../server.ts');
const {
  createInMemoryAccountSecurityStore,
  invalidateAccountSecurityCache,
  setAccountSecurityStoreForTests,
} = await import('../server/accountSecurityService.ts');
const {
  createInMemoryTransactionalQuotaStore,
  createInMemoryUsageLedgerStore,
  setQuotaStoreForTests,
  setUsageLedgerStoreForTests,
} = await import('../server/aiQuotaService.ts');
const {
  createInMemoryNotificationStore,
  setNotificationStoreForTests,
} = await import('../server/notificationService.ts');
const {
  createInMemorySubscriptionStore,
  setSubscriptionStoreForTests,
} = await import('../server/subscriptionService.ts');

const FAKE_PNG_BASE64 = Buffer.alloc(96, 0x89).toString('base64');
const FAKE_PNG_DATA_URL = `data:image/png;base64,${FAKE_PNG_BASE64}`;
const SYNTH_CF_ACCOUNT = '11111111111111111111111111111111';
const SYNTH_CF_TOKEN = 'cfut_SYNTHETIC_ROUTING_TEST_TOKEN';

const SAMPLE_CF_MEDIA_MODELS = [
  {
    name: '@cf/black-forest-labs/flux-1-schnell',
    description: 'Fast text-to-image model',
    task: { name: 'Text-to-Image' },
    properties: [{ property_id: 'price', value: [{ price: 0 }] }],
  },
  {
    name: '@cf/runwayml/stable-diffusion-v1-5-img2img',
    description: 'Image-to-image editing model',
    task: { name: 'Image-to-Image' },
    properties: [{ property_id: 'price', value: [{ price: 0 }] }],
  },
];

function setupRoutingTestHarness(uid = 'routing-user-1') {
  const securityStore = createInMemoryAccountSecurityStore({
    [uid]: {
      status: 'active',
      role: 'user',
      planTier: 'free',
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
  resetCloudflareAdapterStateForTests();

  setFirebaseAuthVerifierForTests(async (req: Request) => {
    const authHeader = String(req.headers.authorization || '');
    if (authHeader === `Bearer token-${uid}`) {
      return {
        ok: true,
        status: 200,
        user: {
          uid,
          email: `${uid}@example.com`,
          displayName: 'Routing Test User',
          emailVerified: true,
          isOwnerAdmin: false,
        },
      };
    }
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required.',
    };
  });

  return { securityStore, usageStore, quotaStore };
}

function teardownRoutingTestHarness() {
  setFirebaseAuthVerifierForTests(null);
  setAccountSecurityStoreForTests(null);
  setUsageLedgerStoreForTests(null);
  setQuotaStoreForTests(null);
  setNotificationStoreForTests(null);
  setSubscriptionStoreForTests(null);
  invalidateAccountSecurityCache();
  resetCloudflareAdapterStateForTests();
}

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const srv = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => srv.once('listening', resolve));
    const addr = srv.address();
    assert.ok(addr && typeof addr === 'object');
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

function installCloudflareFetchMock(options?: { failRunWithStatus?: number }) {
  const originalFetch = globalThis.fetch;
  const cfCalls: Array<{ url: string; method: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://api.cloudflare.com/client/v4/')) {
      cfCalls.push({ url, method: init?.method || 'GET' });
      if (url.includes('/ai/models/search')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: SAMPLE_CF_MEDIA_MODELS,
            result_info: { page: 1, per_page: 100, total_count: SAMPLE_CF_MEDIA_MODELS.length },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/ai/models/schema')) {
        return new Response(JSON.stringify({ success: true, result: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/ai/run/')) {
        if (options?.failRunWithStatus) {
          return new Response(
            JSON.stringify({
              success: false,
              errors: [{ code: 9001, message: 'Cloudflare inference temporarily unavailable' }],
            }),
            { status: options.failRunWithStatus, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            result: { image: FAKE_PNG_BASE64 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  return {
    cfCalls,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

test('ROUTE1: resolveImageRoutePolicy enforces Cloud AI only for Normal Chat and selectable Gemini/Cloud AI for Dedicated Studio', () => {
  assert.equal(SHARED_IMAGE_GENERATION_DAILY_LIMIT, 3);
  assert.equal(SHARED_IMAGE_EDIT_DAILY_LIMIT, 3);

  // 1 & 2. Normal chat generation and editing force cloudflare and zero Gemini fallback
  const chatGen = resolveImageRoutePolicy({
    entryPoint: 'chat',
    mode: 'generate',
    allowGeminiFallback: true,
  });
  assert.equal(chatGen.ok, true);
  if (chatGen.ok) {
    assert.equal(chatGen.entryPoint, 'chat');
    assert.equal(chatGen.provider, 'cloudflare');
    assert.equal(chatGen.allowGeminiFallback, false);
    assert.equal(chatGen.quotaLimit, 3);
  }

  const chatEdit = resolveImageRoutePolicy({
    entryPoint: 'normal_chat',
    mode: 'edit',
    allowGeminiFallback: true,
  });
  assert.equal(chatEdit.ok, true);
  if (chatEdit.ok) {
    assert.equal(chatEdit.entryPoint, 'chat');
    assert.equal(chatEdit.provider, 'cloudflare');
    assert.equal(chatEdit.allowGeminiFallback, false);
    assert.equal(chatEdit.quotaLimit, 3);
  }

  // 3. Normal chat attempting Gemini / Nano Banana provider or model is rejected with 403
  for (const attempt of [
    { requestedProvider: 'gemini' },
    { requestedProvider: 'nano-banana' },
    { requestedModel: 'gemini-3.1-flash-lite-image' },
    { requestedModel: 'gemini-nano-banana-2.1' },
    { requestedModel: 'gemini-3-pro-image' },
  ]) {
    const blocked = resolveImageRoutePolicy({
      entryPoint: 'chat',
      mode: 'generate',
      ...attempt,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.status, 403);
      assert.equal(blocked.code, 'CHAT_PROVIDER_RESTRICTED');
      assert.equal(blocked.openImageGeneratorSuggested, true);
    }
  }

  // 4 & 5. Dedicated Image Generator & Dedicated Image Edit allow both Nano Banana & Cloud AI
  for (const studioEntry of ['image_generator', 'image_edit'] as const) {
    const mode = studioEntry === 'image_edit' ? 'edit' : 'generate';
    const gemChoice = resolveImageRoutePolicy({
      entryPoint: studioEntry,
      mode,
      requestedProvider: 'gemini',
      requestedModel: 'gemini-nano-banana-2.1',
    });
    assert.equal(gemChoice.ok, true);
    if (gemChoice.ok) {
      assert.equal(gemChoice.provider, 'gemini');
      assert.equal(gemChoice.quotaLimit, 3);
    }

    const cfChoice = resolveImageRoutePolicy({
      entryPoint: studioEntry,
      mode,
      requestedProvider: 'cloudflare',
      allowGeminiFallback: true,
    });
    assert.equal(cfChoice.ok, true);
    if (cfChoice.ok) {
      assert.equal(cfChoice.provider, 'cloudflare');
      assert.equal(cfChoice.allowGeminiFallback, true);
      assert.equal(cfChoice.quotaLimit, 3);
    }
  }
});

test('ROUTE2: HTTP /api/images/generate & /api/studio/image enforce Normal Chat Cloud AI isolation, block Nano Banana in chat, prevent fallback on error, and share 3/day quota', async () => {
  const prevEnv = {
    CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
    CLOUDFLARE_ENABLED: process.env.CLOUDFLARE_ENABLED,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  };
  process.env.CLOUDFLARE_ACCOUNT_ID = SYNTH_CF_ACCOUNT;
  process.env.CLOUDFLARE_API_TOKEN = SYNTH_CF_TOKEN;
  process.env.CLOUDFLARE_ENABLED = 'true';
  delete process.env.GEMINI_API_KEY;

  setupRoutingTestHarness('routing-user-1');
  const fetchMock = installCloudflareFetchMock();

  try {
    await withServer(async (baseUrl) => {
      const headers = {
        Authorization: 'Bearer token-routing-user-1',
        'Content-Type': 'application/json',
      };

      // A. Normal chat trying Nano Banana -> 403 CHAT_PROVIDER_RESTRICTED (never executes or falls back)
      const chatGemReject = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'chat',
          mode: 'generate',
          provider: 'gemini',
          model: 'gemini-nano-banana-2.1',
          prompt: 'Sunset mountain',
        }),
      });
      assert.equal(chatGemReject.status, 403);
      const chatGemRejectJson = await chatGemReject.json();
      assert.equal(chatGemRejectJson.code, 'CHAT_PROVIDER_RESTRICTED');
      assert.equal(chatGemRejectJson.openImageGeneratorSuggested, true);

      // B. /api/studio/image also blocks Normal Chat entryPoint -> 403
      const studioReject = await fetch(`${baseUrl}/api/studio/image`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'chat',
          task: 'generate-image',
          prompt: 'Sunset mountain',
        }),
      });
      assert.equal(studioReject.status, 403);
      assert.equal((await studioReject.json()).code, 'CHAT_PROVIDER_RESTRICTED');

      // C. Normal chat image generation routes to Cloud AI (usage 1/3)
      const chatGen1 = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'chat',
          mode: 'generate',
          prompt: 'Himalayan valley at dawn',
          allowGeminiFallback: true,
        }),
      });
      assert.equal(chatGen1.status, 200);
      const chatGen1Json = await chatGen1.json();
      assert.equal(chatGen1Json.providerUsed, 'cloudflare');
      assert.equal(chatGen1Json.quotas?.generation?.limit, 3);
      assert.equal(chatGen1Json.quotas?.generation?.used, 1);
      assert.equal(chatGen1Json.quotas?.generation?.remaining, 2);

      // D. Normal chat image generation 2nd credit (usage 2/3)
      const chatGen2 = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'chat',
          mode: 'generate',
          prompt: 'Kathmandu rooftop lanterns',
        }),
      });
      assert.equal(chatGen2.status, 200);

      // E. Dedicated Image Generator shares the same daily pool (usage 3/3)
      const studioGen3 = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'image_generator',
          mode: 'generate',
          provider: 'cloudflare',
          prompt: 'Pokhara lakeside morning',
        }),
      });
      assert.equal(studioGen3.status, 200);
      const studioGen3Json = await studioGen3.json();
      assert.equal(studioGen3Json.quotas?.generation?.used, 3);
      assert.equal(studioGen3Json.quotas?.generation?.remaining, 0);

      // F. 4th generation across either Chat or Studio hits 429 shared limit (3/day)
      const chatGen4 = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'chat',
          mode: 'generate',
          prompt: 'Fourth request must exceed shared 3/day cap',
        }),
      });
      assert.equal(chatGen4.status, 429);

      // G. Normal Chat image editing routes to Cloud AI img2img (1/3) & shares 3/day cap with Dedicated Image Edit (2/3, 3/3 -> 429)
      const chatEdit1 = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'chat',
          mode: 'edit',
          prompt: 'Make sky golden hour',
          referenceImageData: FAKE_PNG_DATA_URL,
        }),
      });
      assert.equal(chatEdit1.status, 200);
      const chatEdit1Json = await chatEdit1.json();
      assert.equal(chatEdit1Json.providerUsed, 'cloudflare');
      assert.equal(chatEdit1Json.modelUsed, '@cf/runwayml/stable-diffusion-v1-5-img2img');
      assert.equal(chatEdit1Json.quotas?.edit?.limit, 3);
      assert.equal(chatEdit1Json.quotas?.edit?.used, 1);

      const chatEdit2 = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'chat',
          mode: 'edit',
          prompt: 'Add soft snowfall',
          referenceImageData: FAKE_PNG_DATA_URL,
        }),
      });
      assert.equal(chatEdit2.status, 200);

      const studioEdit3 = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'image_edit',
          mode: 'edit',
          provider: 'cloudflare',
          prompt: 'Warm film contrast',
          referenceImageData: FAKE_PNG_DATA_URL,
        }),
      });
      assert.equal(studioEdit3.status, 200);
      const studioEdit3Json = await studioEdit3.json();
      assert.equal(studioEdit3Json.quotas?.edit?.used, 3);
      assert.equal(studioEdit3Json.quotas?.edit?.remaining, 0);

      const edit4OverLimit = await fetch(`${baseUrl}/api/images/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryPoint: 'image_edit',
          mode: 'edit',
          provider: 'cloudflare',
          prompt: 'Fourth edit exceeds 3/day cap',
          referenceImageData: FAKE_PNG_DATA_URL,
        }),
      });
      assert.equal(edit4OverLimit.status, 429);
    });

    // Test H & I with a fresh user and failing Cloudflare upstream to guarantee ZERO Gemini fallback in Normal Chat
    fetchMock.restore();
    teardownRoutingTestHarness();
    setupRoutingTestHarness('routing-user-failover-check');
    const failingMock = installCloudflareFetchMock({ failRunWithStatus: 503 });

    try {
      await withServer(async (baseUrl) => {
        const headers = {
          Authorization: 'Bearer token-routing-user-failover-check',
          'Content-Type': 'application/json',
        };

        // Even with allowGeminiFallback: true, Normal Chat NEVER falls back to Gemini Nano Banana
        const chatFailRes = await fetch(`${baseUrl}/api/images/generate`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            entryPoint: 'chat',
            mode: 'generate',
            prompt: 'Test strict no-fallback policy',
            allowGeminiFallback: true,
          }),
        });
        assert.notEqual(chatFailRes.status, 200);
        const chatFailJson = await chatFailRes.json();
        assert.equal(chatFailJson.ok, false);
        assert.equal(chatFailJson.providerAttempted, 'cloudflare');
        assert.equal(chatFailJson.openImageGeneratorSuggested, true);
        // Failed Cloud AI request must roll back reserved quota slot
        assert.equal(chatFailJson.quotas?.generation?.used, 0);
        assert.equal(chatFailJson.quotas?.generation?.remaining, 3);

        // Dedicated Image Generator & Dedicated Image Edit accept Nano Banana selection
        const studioGenGemRes = await fetch(`${baseUrl}/api/images/generate`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            entryPoint: 'image_generator',
            mode: 'generate',
            provider: 'gemini',
            model: 'gemini-3.1-flash-lite-image',
            prompt: 'Studio Nano Banana generation',
          }),
        });
        const studioGenGemJson = await studioGenGemRes.json();
        assert.equal(studioGenGemJson.providerAttempted, 'gemini');
        assert.notEqual(studioGenGemJson.code, 'CHAT_PROVIDER_RESTRICTED');

        const studioEditGemRes = await fetch(`${baseUrl}/api/images/generate`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            entryPoint: 'image_edit',
            mode: 'edit',
            provider: 'gemini',
            model: 'gemini-nano-banana-2.1',
            prompt: 'Studio Nano Banana edit',
            referenceImageData: FAKE_PNG_DATA_URL,
          }),
        });
        const studioEditGemJson = await studioEditGemRes.json();
        assert.equal(studioEditGemJson.providerAttempted, 'gemini');
        assert.notEqual(studioEditGemJson.code, 'CHAT_PROVIDER_RESTRICTED');
      });
    } finally {
      failingMock.restore();
    }
  } finally {
    fetchMock.restore();
    teardownRoutingTestHarness();
    if (prevEnv.CLOUDFLARE_ACCOUNT_ID === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevEnv.CLOUDFLARE_ACCOUNT_ID;
    if (prevEnv.CLOUDFLARE_API_TOKEN === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevEnv.CLOUDFLARE_API_TOKEN;
    if (prevEnv.CLOUDFLARE_ENABLED === undefined) delete process.env.CLOUDFLARE_ENABLED;
    else process.env.CLOUDFLARE_ENABLED = prevEnv.CLOUDFLARE_ENABLED;
    if (prevEnv.GEMINI_API_KEY === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevEnv.GEMINI_API_KEY;
  }
});

test('ROUTE3: classifyNormalChatImageIntent distinguishes Cloud AI image generation/editing vs normal text/vision Q&A and @tool mentions', () => {
  const genMention = classifyNormalChatImageIntent({
    text: 'Minimalist mountain sunrise',
    selectedToolId: 'image',
    hasAttachedImage: false,
  });
  assert.equal(genMention.route, 'chat_image_generate');
  assert.equal(genMention.cleanedPrompt, 'Minimalist mountain sunrise');

  const typedGenMention = classifyNormalChatImageIntent({
    text: '@image Futuristic Kathmandu skyline',
    hasAttachedImage: false,
  });
  assert.equal(typedGenMention.route, 'chat_image_generate');
  assert.equal(typedGenMention.matchedToolId, 'image');
  assert.equal(typedGenMention.cleanedPrompt, 'Futuristic Kathmandu skyline');

  const explicitGen = classifyNormalChatImageIntent({
    text: 'Generate an image of a snow leopard in the Himalayas',
    hasAttachedImage: false,
  });
  assert.equal(explicitGen.route, 'chat_image_generate');

  const editWithAttachment = classifyNormalChatImageIntent({
    text: 'Make the sky sunset purple',
    selectedToolId: 'image',
    hasAttachedImage: true,
  });
  assert.equal(editWithAttachment.route, 'chat_image_edit');

  const naturalEditWithAttachment = classifyNormalChatImageIntent({
    text: 'Change the background to rainy night neon',
    hasAttachedImage: true,
  });
  assert.equal(naturalEditWithAttachment.route, 'chat_image_edit');

  const visionQuestionWithAttachment = classifyNormalChatImageIntent({
    text: 'What is in this photo?',
    hasAttachedImage: true,
  });
  assert.equal(visionQuestionWithAttachment.route, 'chat_text');

  const studyTool = classifyNormalChatImageIntent({
    text: '@study Explain quadratic formula step by step',
    hasAttachedImage: false,
  });
  assert.equal(studyTool.route, 'chat_text');
  assert.equal(studyTool.matchedToolId, 'study');
  assert.equal(studyTool.cleanedPrompt, 'Explain quadratic formula step by step');
});

test('UI1: Header hides Free badge/Notification bell/Focus timer visually, Settings exposes Account/Notifications/Focus, and Chat composer provides @ mention selector + Open Image Generator CTA', () => {
  const headerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Header.tsx'), 'utf8');
  assert.match(headerSrc, /sr-only/);
  assert.equal(/<Bell\b/.test(headerSrc), false);
  assert.equal(/onOpenNotifications\s*\(\)/.test(headerSrc), false);

  const settingsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/SettingsView.tsx'), 'utf8');
  assert.match(settingsSrc, /A\.\s*Account\s*(&|&amp;)\s*Subscription/);
  assert.match(settingsSrc, /B\.\s*Notifications/);
  assert.match(settingsSrc, /C\.\s*Focus\s*(&|&amp;)\s*Productivity/);
  assert.match(settingsSrc, /Log Focus Session/);
  assert.match(settingsSrc, /Mark all as read/);

  const moreSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/MoreView.tsx'), 'utf8');
  assert.match(moreSrc, /id:\s*'focus-timer'/);
  assert.match(moreSrc, /Focus Timer\s*(&|&amp;)\s*Pomodoro/);
  assert.match(moreSrc, /data-testid="more-pomodoro-countdown"/);

  const chatSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ChatView.tsx'), 'utf8');
  assert.equal(/data-testid="chat-mention-button"/.test(chatSrc), false);
  assert.match(chatSrc, /data-testid="selected-mention-chip"/);
  assert.match(chatSrc, /Open Image Generator/);
  assert.match(chatSrc, /mentionSearchInputRef/);

  const studioSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ImageStudioView.tsx'), 'utf8');
  assert.match(studioSrc, /generation:\s*\{\s*used:\s*0,\s*limit:\s*3,\s*remaining:\s*3\s*\}/);
  assert.match(studioSrc, /edit:\s*\{\s*used:\s*0,\s*limit:\s*3,\s*remaining:\s*3\s*\}/);
});
