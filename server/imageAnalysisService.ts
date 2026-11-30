import { GoogleGenAI, Type } from '@google/genai';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';

export type ImageAnalysisModeId =
  | 'general'
  | 'educational'
  | 'document_pdf'
  | 'screenshot'
  | 'chart_graph'
  | 'math'
  | 'comparison'
  | 'handwriting';

export interface ImageAnalysisModeMeta {
  id: ImageAnalysisModeId;
  label: string;
  description: string;
}

export const IMAGE_ANALYSIS_MODES: readonly ImageAnalysisModeMeta[] = [
  {
    id: 'general',
    label: 'General Image Analysis',
    description: 'Scene, objects, visible text, context, and practical takeaways.',
  },
  {
    id: 'educational',
    label: 'Educational',
    description: 'Concept explanations, study breakdowns, and key learning points.',
  },
  {
    id: 'document_pdf',
    label: 'Document / PDF',
    description: 'Forms, IDs, notices, receipts, invoices, and printed pages.',
  },
  {
    id: 'screenshot',
    label: 'Screenshot Analysis',
    description: 'UI screens, error messages, diagnostics, and troubleshooting.',
  },
  {
    id: 'chart_graph',
    label: 'Chart / Graph / Table',
    description: 'Axes, trends, outliers, values, and data caveats.',
  },
  {
    id: 'math',
    label: 'Math Problem',
    description: 'Transcribed equations, step-by-step solving, and verification.',
  },
  {
    id: 'comparison',
    label: 'Image Comparison',
    description: 'Side-by-side differences, similarities, and trade-offs across images.',
  },
  {
    id: 'handwriting',
    label: 'Handwriting / Text Reading',
    description: 'Careful OCR transcription of handwritten or cursive notes (Nepali & global).',
  },
] as const;

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB

export interface ValidatedImageInput {
  mimeType: string;
  base64Data: string;
  byteSize: number;
}

export function validateUploadedImages(
  rawImages: unknown
): { ok: true; images: ValidatedImageInput[] } | { ok: false; error: string } {
  if (!Array.isArray(rawImages) || rawImages.length === 0) {
    return { ok: false, error: 'Please upload or capture at least one PNG, JPG, or WebP image.' };
  }
  if (rawImages.length > MAX_IMAGES) {
    return { ok: false, error: `You can analyze up to ${MAX_IMAGES} images at once.` };
  }

  const normalized: ValidatedImageInput[] = [];
  for (let i = 0; i < rawImages.length; i++) {
    const item = rawImages[i];
    const dataUrl = typeof item === 'string' ? item : String(item?.dataUrl || item?.data || '');
    const explicitMime = typeof item === 'object' && item?.mimeType ? String(item.mimeType) : '';

    const dataUrlMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
    const detectedMime = (dataUrlMatch ? dataUrlMatch[1] : explicitMime).toLowerCase().trim();
    const cleanMime = detectedMime === 'image/jpg' ? 'image/jpeg' : detectedMime;

    if (!ALLOWED_IMAGE_MIMES.has(cleanMime)) {
      return {
        ok: false,
        error: `Image #${i + 1} has unsupported format "${detectedMime || 'unknown'}". Only PNG, JPG/JPEG, and WebP are allowed.`,
      };
    }

    const base64Body = (dataUrlMatch ? dataUrlMatch[2] : dataUrl).replace(/\s+/g, '');
    if (!base64Body || base64Body.length < 32 || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
      return { ok: false, error: `Image #${i + 1} contains invalid or corrupted base64 data.` };
    }

    const approxBytes = Math.floor((base64Body.length * 3) / 4);
    if (approxBytes > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        error: `Image #${i + 1} exceeds the 10MB upload size limit.`,
      };
    }

    normalized.push({
      mimeType: cleanMime,
      base64Data: base64Body,
      byteSize: approxBytes,
    });
  }

  return { ok: true, images: normalized };
}

export function normalizeAnalysisMode(raw?: unknown): ImageAnalysisModeId {
  const val = String(raw || 'general').trim().toLowerCase();
  const matched = IMAGE_ANALYSIS_MODES.find((m) => m.id === val);
  return matched ? matched.id : 'general';
}

export interface StructuredImageAnalysisResult {
  whatDetected: string;
  importantObservations: string[];
  detailedExplanation: string;
  possibleLimitations: string[];
  practicalConclusions: string[];
  recommendedNextSteps: string[];
}

export async function analyzeImagesStructured(params: {
  ai: GoogleGenAI;
  images: ValidatedImageInput[];
  mode?: unknown;
  question?: string;
  attachmentText?: string;
  targetLanguageName?: string;
  history?: Array<{ role: string; content: string }>;
  candidateModels?: string[];
  getThinkingConfig?: (model: string) => Record<string, any>;
}): Promise<{
  ok: true;
  mode: ImageAnalysisModeId;
  extractedText: string;
  uncertainties: string[];
  analysis: StructuredImageAnalysisResult;
  modelUsed: string;
  providerUsed: 'gemini';
  generatedAt: string;
  status: 'completed';
  latencyMs: number;
}> {
  const startTime = Date.now();
  const mode = normalizeAnalysisMode(params.mode);
  const modeMeta = IMAGE_ANALYSIS_MODES.find((m) => m.id === mode) || IMAGE_ANALYSIS_MODES[0];
  const langName = params.targetLanguageName || 'English';

  const parts: Array<Record<string, any>> = params.images.map((img) => ({
    inlineData: {
      mimeType: img.mimeType,
      data: img.base64Data,
    },
  }));

  const historyBlock = Array.isArray(params.history) && params.history.length > 0
    ? `\nRecent Follow-up Context:\n${params.history
        .slice(-4)
        .map((h) => `${h.role === 'user' ? 'User' : 'AI'}: ${String(h.content || '').slice(0, 400)}`)
        .join('\n')}`
    : '';

  const docTextBlock = params.attachmentText
    ? `\nAttached Document Text Context:\n${String(params.attachmentText).slice(0, 16000)}`
    : '';

  const promptText = `You are Aadesh AI Multimodal Reader & Structured Analysis Engine.
Analysis Mode: ${modeMeta.label} (${modeMeta.description})
Response Language: ${langName}
${params.question ? `User Question: ${String(params.question).slice(0, 2000)}` : 'Provide a complete structured reading and analysis.'}
${docTextBlock}${historyBlock}

STRICT HONESTY & OCR SEPARATION RULES:
1. "extractedText": Transcribe all visible printed or handwritten text verbatim (preserving Nepali Devanagari, English, numbers, symbols, or tables). Keep this strictly separate from interpretation. If there is no visible text, return an empty string "".
2. If any region, handwriting, number, or small label is blurry, cropped, low-contrast, or partially hidden, list it explicitly in "uncertainties" and "possibleLimitations". NEVER guess or fabricate unreadable words or numbers.
3. Populate all 6 analysis fields thoroughly and clearly in ${langName}.`;

  parts.push({ text: promptText });

  const models =
    params.candidateModels && params.candidateModels.length > 0
      ? params.candidateModels
      : ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-4-hydrogen'];

  let lastError: unknown = null;

  for (const model of models) {
    try {
      const thinkingCfg = params.getThinkingConfig ? params.getThinkingConfig(model) : {};
      const response = await Promise.race([
        params.ai.models.generateContent({
          model,
          contents: { parts },
          config: {
            ...thinkingCfg,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                extractedText: {
                  type: Type.STRING,
                  description: 'Verbatim OCR text detected in the image(s), empty string if none.',
                },
                uncertainties: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Blurry, occluded, or uncertain details that cannot be read reliably.',
                },
                whatDetected: { type: Type.STRING },
                importantObservations: { type: Type.ARRAY, items: { type: Type.STRING } },
                detailedExplanation: { type: Type.STRING },
                possibleLimitations: { type: Type.ARRAY, items: { type: Type.STRING } },
                practicalConclusions: { type: Type.ARRAY, items: { type: Type.STRING } },
                recommendedNextSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'extractedText',
                'uncertainties',
                'whatDetected',
                'importantObservations',
                'detailedExplanation',
                'possibleLimitations',
                'practicalConclusions',
                'recommendedNextSteps',
              ],
            },
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(Object.assign(new Error('Image analysis timed out.'), { status: 504 })), 25000)
        ),
      ]);

      const raw = String(response.text || '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '');
      const parsed = JSON.parse(raw);

      const toList = (val: unknown): string[] =>
        Array.isArray(val)
          ? val.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [];

      return {
        ok: true,
        mode,
        extractedText: String(parsed.extractedText || '').trim(),
        uncertainties: toList(parsed.uncertainties),
        analysis: {
          whatDetected: String(parsed.whatDetected || '').trim(),
          importantObservations: toList(parsed.importantObservations),
          detailedExplanation: String(parsed.detailedExplanation || '').trim(),
          possibleLimitations: toList(parsed.possibleLimitations),
          practicalConclusions: toList(parsed.practicalConclusions),
          recommendedNextSteps: toList(parsed.recommendedNextSteps),
        },
        modelUsed: model,
        providerUsed: 'gemini',
        generatedAt: new Date().toISOString(),
        status: 'completed',
        latencyMs: Date.now() - startTime,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(sanitizeProviderSecretText((lastError as any)?.message || lastError || 'Image analysis failed.'));
}
