import crypto from 'crypto';
import type { GoogleGenAI } from '@google/genai';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';

export const ALLOWED_GEMINI_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
export const ALLOWED_VOICE_SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0] as const;

export interface VoiceCapabilityReport {
  serverTtsAvailable: boolean;
  discoveredAudioModels: string[];
  activeTtsModel: string;
  supportedVoices: string[];
  supportedSpeeds: readonly number[];
  nepaliSupport: {
    nativeServerNepaliSupported: boolean;
    status: 'native' | 'limited' | 'unavailable';
    message: string;
    recommendedFallback: 'browser_tts';
  };
  cacheStats: {
    entries: number;
    maxEntries: number;
  };
}

interface CachedTtsEntry {
  audioBase64: string;
  mimeType: string;
  modelUsed: string;
  voiceName: string;
  chunkCount: number;
  createdAt: number;
}

const MAX_TTS_CACHE_ENTRIES = 60;
const ttsAudioCache = new Map<string, CachedTtsEntry>();

let discoveredAudioModelsCache: { models: string[]; checkedAt: number } | null = null;
const MODEL_DISCOVERY_TTL_MS = 10 * 60 * 1000;

export function buildTtsCacheKey(params: {
  text: string;
  languageCode: string;
  voiceName: string;
  style?: string;
  speed?: number;
}): string {
  const normalized = JSON.stringify({
    t: params.text.trim(),
    l: (params.languageCode || 'en').toLowerCase(),
    v: params.voiceName || 'Kore',
    s: (params.style || '').trim(),
    r: Number(params.speed || 1.0).toFixed(2),
  });
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

export function getTtsCacheStats() {
  return {
    entries: ttsAudioCache.size,
    maxEntries: MAX_TTS_CACHE_ENTRIES,
  };
}

export function clearTtsCacheForTests(): void {
  ttsAudioCache.clear();
}

export function setCachedTtsAudio(key: string, value: CachedTtsEntry): void {
  if (ttsAudioCache.has(key)) {
    ttsAudioCache.delete(key);
  } else if (ttsAudioCache.size >= MAX_TTS_CACHE_ENTRIES) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey) ttsAudioCache.delete(oldestKey);
  }
  ttsAudioCache.set(key, value);
}

export function getCachedTtsAudio(key: string): CachedTtsEntry | undefined {
  const hit = ttsAudioCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency
  ttsAudioCache.delete(key);
  ttsAudioCache.set(key, hit);
  return hit;
}

export function normalizePlaybackSpeed(rawSpeed: unknown): number {
  const num = Number(rawSpeed);
  if (!Number.isFinite(num)) return 1.0;
  let closest = 1.0;
  let minDiff = Infinity;
  for (const preset of ALLOWED_VOICE_SPEEDS) {
    const diff = Math.abs(num - preset);
    if (diff < minDiff) {
      minDiff = diff;
      closest = preset;
    }
  }
  return closest;
}

export function chunkTextForTts(rawText: string, maxChunkLength: number = 420): string[] {
  const clean = String(rawText || '')
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*#_~`>\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return [];
  if (clean.length <= maxChunkLength) return [clean];

  const sentences = clean.match(/[^.!?।\n]+[.!?।\n]*/g) || [clean];
  const chunks: string[] = [];
  let current = '';

  for (const s of sentences) {
    const piece = s.trim();
    if (!piece) continue;
    if ((current + ' ' + piece).trim().length <= maxChunkLength) {
      current = (current + ' ' + piece).trim();
    } else {
      if (current) chunks.push(current);
      if (piece.length <= maxChunkLength) {
        current = piece;
      } else {
        const words = piece.split(' ');
        let sub = '';
        for (const w of words) {
          if ((sub + ' ' + w).trim().length <= maxChunkLength) {
            sub = (sub + ' ' + w).trim();
          } else {
            if (sub) chunks.push(sub);
            sub = w;
          }
        }
        current = sub;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 6);
}

/**
 * Wraps raw PCM L16 24kHz mono audio bytes into a valid 44-byte RIFF WAV container.
 * Passes through existing RIFF/WAV, MP3, OGG, or FLAC buffers untouched.
 */
export function ensurePlayableAudioBuffer(
  rawBuffer: Buffer,
  rawMimeType?: string
): { buffer: Buffer; mimeType: string } {
  if (!rawBuffer || rawBuffer.length === 0) {
    throw new Error('Provider returned empty audio payload.');
  }

  const lowerMime = String(rawMimeType || '').toLowerCase();
  const hasRiffHeader =
    rawBuffer.length >= 12 &&
    rawBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    rawBuffer.subarray(8, 12).toString('ascii') === 'WAVE';

  if (hasRiffHeader) {
    if (rawBuffer.length <= 44) {
      throw new Error('Returned WAV audio container has no sample frames.');
    }
    return { buffer: rawBuffer, mimeType: 'audio/wav' };
  }

  // Compressed standard formats returned directly
  if (
    lowerMime.includes('audio/mpeg') ||
    lowerMime.includes('audio/mp3') ||
    lowerMime.includes('audio/ogg') ||
    lowerMime.includes('audio/webm') ||
    lowerMime.includes('audio/flac')
  ) {
    return { buffer: rawBuffer, mimeType: lowerMime.split(';')[0].trim() };
  }

  // Raw PCM (audio/l16, audio/pcm, or unspecified) -> wrap with standard 24kHz 16-bit mono WAV header
  let sampleRate = 24000;
  const rateMatch = lowerMime.match(/rate=(\d{4,6})/);
  if (rateMatch) {
    const parsedRate = Number(rateMatch[1]);
    if (parsedRate >= 8000 && parsedRate <= 96000) {
      sampleRate = parsedRate;
    }
  }

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = rawBuffer.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return {
    buffer: Buffer.concat([header, rawBuffer]),
    mimeType: 'audio/wav',
  };
}

/**
 * Concatenates multiple valid WAV/audio buffers cleanly.
 * For RIFF WAV chunks with matching header format, merges PCM payload frames into one valid WAV.
 */
export function concatenatePlayableAudioBuffers(
  chunks: Array<{ buffer: Buffer; mimeType: string }>
): { buffer: Buffer; mimeType: string } {
  if (chunks.length === 0) {
    throw new Error('No audio chunks to combine.');
  }
  if (chunks.length === 1) {
    return chunks[0];
  }
  const allWav = chunks.every(
    (c) =>
      c.mimeType === 'audio/wav' &&
      c.buffer.length > 44 &&
      c.buffer.subarray(0, 4).toString('ascii') === 'RIFF'
  );
  if (!allWav) {
    return chunks[0];
  }
  const pcmFrames = chunks.map((c) => c.buffer.subarray(44));
  const combinedPcm = Buffer.concat(pcmFrames);
  const firstHeader = Buffer.from(chunks[0].buffer.subarray(0, 44));
  firstHeader.writeUInt32LE(36 + combinedPcm.length, 4);
  firstHeader.writeUInt32LE(combinedPcm.length, 40);
  return {
    buffer: Buffer.concat([firstHeader, combinedPcm]),
    mimeType: 'audio/wav',
  };
}

export async function discoverGeminiAudioModels(
  ai: GoogleGenAI | null,
  forceRefresh: boolean = false
): Promise<string[]> {
  if (!ai) return [];
  const now = Date.now();
  if (
    !forceRefresh &&
    discoveredAudioModelsCache &&
    now - discoveredAudioModelsCache.checkedAt < MODEL_DISCOVERY_TTL_MS
  ) {
    return discoveredAudioModelsCache.models;
  }

  const fallbackList = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite'];
  try {
    const pager = await Promise.race([
      ai.models.list(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Model discovery timed out')), 6000)
      ),
    ]);

    const allNames: string[] = [];
    for await (const model of pager as any) {
      const rawName = String(model?.name || '').replace(/^models\//, '').trim();
      if (!rawName) continue;
      if (
        /tts|audio|live|3\.8-flash|3\.5-flash|4-hydrogen/i.test(rawName) &&
        !/embedding|imagen|veo/i.test(rawName)
      ) {
        allNames.push(rawName);
      }
    }

    // Prioritize dedicated TTS models if listed, then audio-capable Gemini 3.8 / 3.5 Flash models
    const prioritized = Array.from(
      new Set([
        ...allNames.filter((m) => /tts/i.test(m)),
        ...allNames.filter((m) => /3\.8-flash/i.test(m)),
        ...allNames.filter((m) => /3\.5-flash/i.test(m)),
        ...fallbackList,
      ])
    ).slice(0, 6);

    discoveredAudioModelsCache = { models: prioritized, checkedAt: now };
    return prioritized;
  } catch {
    discoveredAudioModelsCache = { models: fallbackList, checkedAt: now };
    return fallbackList;
  }
}

export function buildSafeGeminiTtsRequest(params: {
  model: string;
  text: string;
  voiceName: string;
  languageName?: string;
  languageCode?: string;
  style?: string;
  speed?: number;
  allowSpeechConfig?: boolean;
}) {
  const safeVoice = ALLOWED_GEMINI_VOICES.has(params.voiceName) ? params.voiceName : 'Kore';
  const langLabel = params.languageName || params.languageCode || 'English';
  const speed = normalizePlaybackSpeed(params.speed);
  const cleanStyle = String(params.style || '').trim().slice(0, 140);

  const directionParts = [
    `Speak clearly and naturally in ${langLabel}.`,
    speed !== 1.0 ? `Use a ${speed > 1 ? 'slightly brisk' : 'measured'} speaking pace.` : '',
    cleanStyle ? `Tone/style: ${cleanStyle}.` : '',
    'Read only the requested text verbatim without adding extra commentary.',
  ]
    .filter(Boolean)
    .join(' ');

  // CRITICAL PHASE 1 FIX:
  // Never inject `speechMetadata` inside `contents[0].parts[0]`, and only pass `speechConfig`
  // when explicitly supported by the endpoint schema (retrying without `speechConfig` on 400 INVALID_ARGUMENT).
  const partText = `${directionParts}\n\nText to read aloud:\n${params.text}`;

  const config: Record<string, any> = {
    responseModalities: ['AUDIO'],
  };
  if (params.allowSpeechConfig === true && /tts/i.test(params.model)) {
    config.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName: safeVoice },
      },
    };
  }

  return {
    model: params.model,
    contents: [
      {
        role: 'user' as const,
        parts: [{ text: partText }],
      },
    ],
    config,
  };
}

export function assessServerVoiceCapabilities(params: {
  hasGeminiKey: boolean;
  discoveredModels?: string[];
}): VoiceCapabilityReport {
  const models =
    params.discoveredModels && params.discoveredModels.length > 0
      ? params.discoveredModels
      : params.hasGeminiKey
      ? ['gemini-3.8-flash', 'gemini-3.5-flash']
      : [];
  const hasDedicatedNepaliTts = models.some((m) => /ne-np/i.test(m));

  return {
    serverTtsAvailable: params.hasGeminiKey && models.length > 0,
    discoveredAudioModels: models,
    activeTtsModel: models[0] || 'unavailable',
    supportedVoices: Array.from(ALLOWED_GEMINI_VOICES),
    supportedSpeeds: ALLOWED_VOICE_SPEEDS,
    nepaliSupport: {
      nativeServerNepaliSupported: hasDedicatedNepaliTts,
      status: hasDedicatedNepaliTts ? 'native' : 'limited',
      message: hasDedicatedNepaliTts
        ? 'Native Nepali speech model detected.'
        : 'Server Gemini audio models use multilingual synthesis without a dedicated Nepali-only voice profile; browser TTS will only use a genuine Nepali (ne-NP) system voice if installed on your device, never silently disguised as Hindi or English.',
      recommendedFallback: 'browser_tts',
    },
    cacheStats: getTtsCacheStats(),
  };
}

function isUnsupportedSpeechFieldError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('speechconfig') ||
    msg.includes('speechmetadata') ||
    msg.includes('unknown name') ||
    msg.includes('invalid_argument') ||
    msg.includes('response modalities') ||
    msg.includes('does not support')
  );
}

export async function generateGeminiVoiceAudio(params: {
  ai: GoogleGenAI;
  text: string;
  voiceName?: string;
  style?: string;
  languageCode?: string;
  languageName?: string;
  speed?: number;
  requestedModel?: string;
  timeoutMs?: number;
}): Promise<
  | {
      ok: true;
      audioBase64: string;
      mimeType: string;
      modelUsed: string;
      voiceName: string;
      speed: number;
      chunkCount: number;
      cacheHit: boolean;
      latencyMs: number;
      nativeNepaliSupported: boolean;
      nepaliNotice?: string;
    }
  | {
      ok: false;
      httpStatus: number;
      code: string;
      error: string;
      fallbackAvailable: true;
      latencyMs: number;
      nativeNepaliSupported: false;
    }
> {
  const startTime = Date.now();
  const cleanText = String(params.text || '').trim();
  if (!cleanText) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'EMPTY_TEXT',
      error: 'Please enter text to generate AI voice audio.',
      fallbackAvailable: true,
      latencyMs: Date.now() - startTime,
      nativeNepaliSupported: false,
    };
  }

  const selectedVoice =
    params.voiceName && ALLOWED_GEMINI_VOICES.has(params.voiceName) ? params.voiceName : 'Kore';
  const safeSpeed = normalizePlaybackSpeed(params.speed);
  const langCode = String(params.languageCode || 'en').trim().toLowerCase();
  const isNepali = langCode === 'ne' || langCode.startsWith('ne-');

  const cacheKey = buildTtsCacheKey({
    text: cleanText,
    languageCode: langCode,
    voiceName: selectedVoice,
    style: params.style,
    speed: safeSpeed,
  });

  const cached = getCachedTtsAudio(cacheKey);
  if (cached) {
    return {
      ok: true,
      audioBase64: cached.audioBase64,
      mimeType: cached.mimeType,
      modelUsed: cached.modelUsed,
      voiceName: cached.voiceName,
      speed: safeSpeed,
      chunkCount: cached.chunkCount,
      cacheHit: true,
      latencyMs: Math.max(1, Date.now() - startTime),
      nativeNepaliSupported: false,
      ...(isNepali
        ? {
            nepaliNotice:
              'Generated via Gemini multilingual audio synthesis (no dedicated Nepali-only neural voice ID is published by the model catalog).',
          }
        : {}),
    };
  }

  const discovered = await discoverGeminiAudioModels(params.ai);
  const requestedClean = String(params.requestedModel || '')
    .trim()
    .replace(/^models\//, '');
  // Never force deprecated/broken gemini-3.8-flash-lite-tts ahead of discovered models if absent from catalog
  const candidateModels = Array.from(
    new Set([
      ...(requestedClean && discovered.includes(requestedClean) ? [requestedClean] : []),
      ...discovered.filter((m) => !/3\.8-flash-lite-tts|3\.8-flash-tts/i.test(m)),
      ...discovered,
    ])
  ).slice(0, 4);

  const textChunks = chunkTextForTts(cleanText, 420);
  if (textChunks.length === 0) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'EMPTY_SPEAKABLE_TEXT',
      error: 'No speakable text remained after stripping code blocks and markdown syntax.',
      fallbackAvailable: true,
      latencyMs: Date.now() - startTime,
      nativeNepaliSupported: false,
    };
  }

  let lastError: unknown = null;
  let lastStatus = 502;
  let lastCode = 'VOICE_GENERATION_FAILED';

  for (const model of candidateModels) {
    try {
      const renderedChunks: Array<{ buffer: Buffer; mimeType: string }> = [];

      for (const chunk of textChunks) {
        const reqPayload = buildSafeGeminiTtsRequest({
          model,
          text: chunk,
          voiceName: selectedVoice,
          languageCode: langCode,
          languageName: params.languageName,
          style: params.style,
          speed: safeSpeed,
          allowSpeechConfig: false,
        });

        const response = await Promise.race([
          params.ai.models.generateContent(reqPayload),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(Object.assign(new Error('Voice generation timed out.'), { status: 504 })),
              params.timeoutMs ?? 20000
            )
          ),
        ]);

        const inlineAudio = response.candidates?.[0]?.content?.parts?.find(
          (p: any) => p?.inlineData?.data
        )?.inlineData;

        if (!inlineAudio?.data) {
          throw new Error(`Model ${model} returned text without audio output.`);
        }

        const rawBuf = Buffer.from(inlineAudio.data, 'base64');
        const validated = ensurePlayableAudioBuffer(rawBuf, inlineAudio.mimeType);
        renderedChunks.push(validated);
      }

      const finalAudio = concatenatePlayableAudioBuffers(renderedChunks);
      const audioBase64 = finalAudio.buffer.toString('base64');

      setCachedTtsAudio(cacheKey, {
        audioBase64,
        mimeType: finalAudio.mimeType,
        modelUsed: model,
        voiceName: selectedVoice,
        chunkCount: textChunks.length,
        createdAt: Date.now(),
      });

      return {
        ok: true,
        audioBase64,
        mimeType: finalAudio.mimeType,
        modelUsed: model,
        voiceName: selectedVoice,
        speed: safeSpeed,
        chunkCount: textChunks.length,
        cacheHit: false,
        latencyMs: Date.now() - startTime,
        nativeNepaliSupported: false,
        ...(isNepali
          ? {
              nepaliNotice:
                'Generated via Gemini multilingual audio synthesis (no dedicated Nepali-only neural voice ID is published by the model catalog).',
            }
          : {}),
      };
    } catch (err: any) {
      lastError = err;
      const rawStatus = Number(err?.status || err?.code || 0);
      const safeMsg = sanitizeProviderSecretText(err?.message || err || 'Voice synthesis failed.');
      const lower = safeMsg.toLowerCase();

      if (rawStatus === 401 || lower.includes('api_key_invalid') || lower.includes('invalid api key')) {
        lastStatus = 401;
        lastCode = 'INVALID_API_KEY';
        break;
      }
      if (rawStatus === 429 || lower.includes('quota') || lower.includes('resource_exhausted')) {
        lastStatus = 429;
        lastCode = 'RATE_LIMITED';
        continue;
      }
      if (rawStatus === 503 || lower.includes('unavailable') || lower.includes('high demand')) {
        lastStatus = 503;
        lastCode = 'PROVIDER_UNAVAILABLE';
        continue;
      }
      if (rawStatus === 404 || lower.includes('not found') || isUnsupportedSpeechFieldError(err)) {
        lastStatus = 400;
        lastCode = 'UNSUPPORTED_VOICE_MODEL';
        continue;
      }
      lastStatus = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 502;
    }
  }

  const cleanErr = sanitizeProviderSecretText(
    (lastError as any)?.message || lastError || 'Server AI voice generation is currently unavailable.'
  );

  return {
    ok: false,
    httpStatus: lastStatus,
    code: lastCode,
    error: `${cleanErr} Browser Text-to-Speech fallback is ready if your device supports the selected language.`,
    fallbackAvailable: true,
    latencyMs: Date.now() - startTime,
    nativeNepaliSupported: false,
  };
}

export async function runOwnerVoiceDiagnosticTest(ai: GoogleGenAI | null) {
  const startTime = Date.now();
  if (!ai) {
    return {
      ok: false,
      provider: 'google-gemini-tts',
      modelUsed: 'unconfigured',
      latencyMs: Date.now() - startTime,
      error: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  const res = await generateGeminiVoiceAudio({
    ai,
    text: 'Voice check complete.',
    voiceName: 'Kore',
    languageCode: 'en',
    languageName: 'English',
    speed: 1.0,
    timeoutMs: 14000,
  });

  if (!res.ok) {
    return {
      ok: false,
      provider: 'google-gemini-tts',
      modelUsed: 'gemini-3.8-flash',
      latencyMs: res.latencyMs,
      error: res.error,
      code: res.code,
    };
  }

  const byteLength = Buffer.from(res.audioBase64, 'base64').length;
  if (byteLength <= 44) {
    return {
      ok: false,
      provider: 'google-gemini-tts',
      modelUsed: res.modelUsed,
      latencyMs: res.latencyMs,
      error: 'Audio buffer returned only header bytes without valid waveform frames.',
    };
  }

  return {
    ok: true,
    provider: 'google-gemini-tts',
    modelUsed: res.modelUsed,
    mimeType: res.mimeType,
    audioBytes: byteLength,
    latencyMs: res.latencyMs,
  };
}
