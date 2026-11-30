import type { GoogleGenAI } from '@google/genai';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';
import { runOwnerVoiceDiagnosticTest } from './voiceService';
import { getAdminConfigSummary, getAdminDbService } from './firebaseAdmin';
import {
  getCloudflareConfig,
  runOwnerCloudflareDiagnosticTest,
} from './cloudflareWorkersAi';

export type DiagnosticServiceId =
  | 'ai_chat'
  | 'image_generation'
  | 'voice_generation'
  | 'cloudflare'
  | 'firebase_firestore';

export type DiagnosticCardStatus = 'untested' | 'connected' | 'failed';

export interface ServiceDiagnosticCardState {
  id: DiagnosticServiceId;
  title: string;
  status: DiagnosticCardStatus;
  provider: string;
  configuredModel: string;
  lastSuccessAt: string | null;
  lastTestedAt: string | null;
  latencyMs: number | null;
  lastError: string | null;
  actionLabel: string;
  details?: string;
}

const DEFAULT_DIAGNOSTIC_CARDS: Record<DiagnosticServiceId, ServiceDiagnosticCardState> = {
  ai_chat: {
    id: 'ai_chat',
    title: 'AI Chat Provider',
    status: 'untested',
    provider: 'Google Gemini',
    configuredModel: 'gemini-3.1-flash-lite',
    lastSuccessAt: null,
    lastTestedAt: null,
    latencyMs: null,
    lastError: null,
    actionLabel: 'Test Connection',
  },
  image_generation: {
    id: 'image_generation',
    title: 'Image Generation Provider',
    status: 'untested',
    provider: 'Google Gemini Nano Banana',
    configuredModel: 'gemini-3.1-flash-lite-image',
    lastSuccessAt: null,
    lastTestedAt: null,
    latencyMs: null,
    lastError: null,
    actionLabel: 'Test Image Generation',
  },
  voice_generation: {
    id: 'voice_generation',
    title: 'Voice Generation Provider',
    status: 'untested',
    provider: 'Gemini Audio + Browser TTS',
    configuredModel: 'gemini-3.8-flash',
    lastSuccessAt: null,
    lastTestedAt: null,
    latencyMs: null,
    lastError: null,
    actionLabel: 'Test Voice',
  },
  cloudflare: {
    id: 'cloudflare',
    title: 'Cloudflare Backend',
    status: 'untested',
    provider: 'Cloudflare Workers AI',
    configuredModel: 'Live Account Catalog',
    lastSuccessAt: null,
    lastTestedAt: null,
    latencyMs: null,
    lastError: null,
    actionLabel: 'Test Connection',
  },
  firebase_firestore: {
    id: 'firebase_firestore',
    title: 'Firebase / Firestore',
    status: 'untested',
    provider: 'Firebase Admin & Firestore',
    configuredModel: 'aadesh-ai-global',
    lastSuccessAt: null,
    lastTestedAt: null,
    latencyMs: null,
    lastError: null,
    actionLabel: 'Test Connection',
  },
};

const diagnosticStore: Record<DiagnosticServiceId, ServiceDiagnosticCardState> = {
  ai_chat: { ...DEFAULT_DIAGNOSTIC_CARDS.ai_chat },
  image_generation: { ...DEFAULT_DIAGNOSTIC_CARDS.image_generation },
  voice_generation: { ...DEFAULT_DIAGNOSTIC_CARDS.voice_generation },
  cloudflare: { ...DEFAULT_DIAGNOSTIC_CARDS.cloudflare },
  firebase_firestore: { ...DEFAULT_DIAGNOSTIC_CARDS.firebase_firestore },
};

export function isValidDiagnosticServiceId(raw: string): raw is DiagnosticServiceId {
  return raw in diagnosticStore;
}

export function getAllDiagnosticsSummary(context?: {
  chatModel?: string;
  imageModel?: string;
  voiceModel?: string;
}): {
  services: ServiceDiagnosticCardState[];
  checkedAt: string;
} {
  const cfCfg = getCloudflareConfig();
  const fbSummary = getAdminConfigSummary();

  diagnosticStore.ai_chat.configuredModel =
    context?.chatModel || process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  diagnosticStore.image_generation.configuredModel =
    context?.imageModel || 'gemini-3.1-flash-lite-image';
  diagnosticStore.voice_generation.configuredModel =
    context?.voiceModel || diagnosticStore.voice_generation.configuredModel || 'gemini-3.8-flash';
  diagnosticStore.cloudflare.details = cfCfg.enabled
    ? cfCfg.accountIdConfigured && cfCfg.apiTokenConfigured
      ? 'Credentials configured'
      : 'Missing Cloudflare credentials'
    : 'Disabled via CLOUDFLARE_ENABLED=false';
  diagnosticStore.firebase_firestore.configuredModel = `${fbSummary.projectId} (${fbSummary.databaseId})`;

  return {
    services: [
      { ...diagnosticStore.ai_chat },
      { ...diagnosticStore.image_generation },
      { ...diagnosticStore.voice_generation },
      { ...diagnosticStore.cloudflare },
      { ...diagnosticStore.firebase_firestore },
    ],
    checkedAt: new Date().toISOString(),
  };
}

export async function runOwnerServiceDiagnosticTest(
  serviceId: DiagnosticServiceId,
  deps: {
    ai: GoogleGenAI | null;
    chatModel?: string;
    getThinkingConfig?: (model: string) => Record<string, any>;
    verifyRasterImageFn?: (ai: GoogleGenAI) => Promise<{
      ok: boolean;
      modelUsed?: string;
      imageDataUrl?: string;
      error?: string;
      latencyMs: number;
    }>;
  }
): Promise<ServiceDiagnosticCardState> {
  const testedAt = new Date().toISOString();
  const start = Date.now();
  const card = diagnosticStore[serviceId];

  try {
    if (serviceId === 'ai_chat') {
      const model = deps.chatModel || process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
      card.configuredModel = model;
      if (!deps.ai) {
        throw new Error('GEMINI_API_KEY is not configured on the server.');
      }
      const res = await Promise.race([
        deps.ai.models.generateContent({
          model,
          contents: 'Reply with OK',
          config: deps.getThinkingConfig ? deps.getThinkingConfig(model) : undefined,
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('AI chat probe timed out.')), 12000)),
      ]);
      const replyText = String(res?.text || '').trim();
      if (!replyText) {
        throw new Error('AI chat model returned an empty text payload.');
      }
      card.status = 'connected';
      card.lastSuccessAt = testedAt;
      card.lastTestedAt = testedAt;
      card.latencyMs = Date.now() - start;
      card.lastError = null;
      card.details = `Verified non-empty text generation (${replyText.slice(0, 24)})`;
      return { ...card };
    }

    if (serviceId === 'image_generation') {
      const targetModel = 'gemini-3.1-flash-lite-image';
      card.configuredModel = targetModel;
      if (!deps.ai) {
        throw new Error('GEMINI_API_KEY is not configured on the server.');
      }
      if (!deps.verifyRasterImageFn) {
        throw new Error('Image verification runner is unavailable.');
      }
      const imgRes = await deps.verifyRasterImageFn(deps.ai);
      if (!imgRes.ok || !imgRes.imageDataUrl || !imgRes.imageDataUrl.startsWith('data:image/')) {
        throw new Error(imgRes.error || 'Image generator did not return valid image bytes.');
      }
      card.configuredModel = imgRes.modelUsed || targetModel;
      card.status = 'connected';
      card.lastSuccessAt = testedAt;
      card.lastTestedAt = testedAt;
      card.latencyMs = imgRes.latencyMs;
      card.lastError = null;
      card.details = `Verified raster image payload (${imgRes.imageDataUrl.slice(0, 28)}...)`;
      return { ...card };
    }

    if (serviceId === 'voice_generation') {
      const voiceRes = await runOwnerVoiceDiagnosticTest(deps.ai);
      card.configuredModel = voiceRes.modelUsed;
      card.lastTestedAt = testedAt;
      card.latencyMs = voiceRes.latencyMs;
      if (!voiceRes.ok) {
        throw new Error(voiceRes.error || 'Voice synthesis test failed.');
      }
      card.status = 'connected';
      card.lastSuccessAt = testedAt;
      card.lastError = null;
      card.details = `Verified ${voiceRes.mimeType} (${voiceRes.audioBytes} bytes)`;
      return { ...card };
    }

    if (serviceId === 'cloudflare') {
      const cfDiag = await runOwnerCloudflareDiagnosticTest({});
      card.lastTestedAt = testedAt;
      card.latencyMs = cfDiag.latencyMs;
      card.configuredModel = cfDiag.modelUsed || 'Cloudflare Live Catalog';
      if (!cfDiag.ok || !cfDiag.generationVerified) {
        throw new Error(cfDiag.error || cfDiag.message || 'Cloudflare verification failed.');
      }
      card.status = 'connected';
      card.lastSuccessAt = testedAt;
      card.lastError = null;
      card.details = `${cfDiag.compatibleModelsCount} compatible models verified`;
      return { ...card };
    }

    // firebase_firestore
    const fbSummary = getAdminConfigSummary();
    card.configuredModel = `${fbSummary.projectId} (${fbSummary.databaseId})`;
    const db = await getAdminDbService();
    await Promise.race([
      db.collection('admin_settings').limit(1).get(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Firestore probe timed out.')), 9000)),
    ]);
    card.status = 'connected';
    card.lastSuccessAt = testedAt;
    card.lastTestedAt = testedAt;
    card.latencyMs = Date.now() - start;
    card.lastError = null;
    card.details = `Verified Admin SDK read (${fbSummary.credentialMode})`;
    return { ...card };
  } catch (err: any) {
    card.status = 'failed';
    card.lastTestedAt = testedAt;
    card.latencyMs = Date.now() - start;
    card.lastError = sanitizeProviderSecretText(err?.message || err || 'Diagnostic test failed.').slice(0, 240);
    return { ...card };
  }
}
