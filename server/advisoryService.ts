import { GoogleGenAI, Type } from '@google/genai';
import { extractGroundingSources } from './chatCapabilities';

export type RecommendationCategoryId =
  | 'education'
  | 'career'
  | 'technology'
  | 'products_services'
  | 'productivity'
  | 'travel'
  | 'problem_solving';

export const RECOMMENDATION_CATEGORIES: ReadonlyArray<{
  id: RecommendationCategoryId;
  label: string;
  description: string;
}> = [
  { id: 'education', label: 'Education', description: 'Courses, degrees, study resources, and certifications.' },
  { id: 'career', label: 'Career', description: 'Skill paths, roles, portfolios, and transitions.' },
  { id: 'technology', label: 'Technology', description: 'Software stacks, tools, devices, and architecture choices.' },
  { id: 'products_services', label: 'Products & Services', description: 'Compare hardware, subscriptions, and services objectively.' },
  { id: 'productivity', label: 'Productivity', description: 'Workflows, time management, and automation habits.' },
  { id: 'travel', label: 'Travel', description: 'Itineraries, seasonal timing, budgets, and transport options.' },
  { id: 'problem_solving', label: 'Problem Solving', description: 'Decision frameworks for practical everyday or technical challenges.' },
];

export function normalizeRecommendationCategory(raw?: unknown): RecommendationCategoryId {
  const clean = String(raw || 'technology').trim().toLowerCase();
  const match = RECOMMENDATION_CATEGORIES.find((c) => c.id === clean);
  return match ? match.id : 'technology';
}

export const MANDATORY_ASTROLOGY_DISCLAIMER =
  'Traditional & Cultural Entertainment Notice: Astrology readings reflect traditional Vedic/Western interpretive frameworks for personal reflection and cultural exploration only. They are not verified scientific predictions or medical, financial, or legal advice. Exact natal charts depend on verified birth date, time, birthplace coordinates, and astronomical ephemeris calculations.';

export interface StructuredRecommendationResult {
  category: RecommendationCategoryId;
  recommendedOption: string;
  whyRecommended: string;
  advantages: string[];
  disadvantages: string[];
  alternatives: Array<{ name: string; bestFor: string }>;
  limitations: string[];
  clarifyingQuestions: string[];
  sources: Array<{ title: string; uri: string }>;
  providerUsed: 'gemini';
  modelUsed: string;
  generatedAt: string;
  status: 'completed';
  latencyMs: number;
}

export interface AstrologyReadingResult {
  system: 'vedic' | 'western';
  signOrRashi: string;
  nakshatraNote?: string;
  timeframe: 'daily' | 'weekly' | 'monthly';
  overview: string;
  insights: {
    focusAndMindset: string;
    relationships: string;
    workAndGrowth: string;
  };
  cautionNotes: string[];
  uncertaintyNotice: string;
  disclaimer: string;
  providerUsed: 'gemini';
  modelUsed: string;
  generatedAt: string;
  status: 'completed';
  latencyMs: number;
}

export async function generateStructuredRecommendation(params: {
  ai: GoogleGenAI;
  category?: unknown;
  query: string;
  context?: string;
  targetLanguageName?: string;
  candidateModels?: string[];
  getThinkingConfig?: (model: string) => Record<string, any>;
}): Promise<StructuredRecommendationResult> {
  const startTime = Date.now();
  const category = normalizeRecommendationCategory(params.category);
  const catMeta = RECOMMENDATION_CATEGORIES.find((c) => c.id === category)!;
  const langName = params.targetLanguageName || 'English';

  const models =
    params.candidateModels && params.candidateModels.length > 0
      ? params.candidateModels
      : ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-4-hydrogen'];

  // Step 1: Ground current real-world facts / options via Google Search (NEVER combine googleSearch + responseSchema)
  let groundedSummary = '';
  let sources: Array<{ title: string; uri: string }> = [];
  let usedModel = models[0];

  try {
    const searchRes = await Promise.race([
      params.ai.models.generateContent({
        model: models[0],
        contents: `Find accurate, up-to-date factual options, capabilities, and trade-offs for this ${catMeta.label} request: ${params.query.slice(0, 1200)}`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Search grounding timed out')), 14000)
      ),
    ]);
    groundedSummary = String(searchRes.text || '').slice(0, 4500);
    sources = extractGroundingSources(searchRes);
  } catch {
    // Non-fatal: proceed honestly and note uncertainty about live pricing/availability in limitations
    groundedSummary = '';
  }

  // Step 2: Produce clean structured recommendation JSON without fabricated user constraints
  const prompt = `You are Aadesh AI Recommendation Advisor.
Category: ${catMeta.label} (${catMeta.description})
Response Language: ${langName}
User Request: ${params.query.slice(0, 2000)}
${params.context ? `User Constraints / Preferences: ${params.context.slice(0, 1500)}` : ''}
${groundedSummary ? `\nGrounded Current Reference Notes:\n${groundedSummary}` : '\nNote: Live web search grounding was unavailable for this request; explicitly state where live pricing/availability verification is needed in "limitations".'}

STRICT HONESTY RULES:
- Never assume unstated budget, location, experience level, or deadlines—list any missing details in "clarifyingQuestions" and "limitations".
- Include balanced pros ("advantages"), cons ("disadvantages"), strong alternatives, and honest limitations.`;

  let lastErr: unknown = null;
  for (const model of models) {
    try {
      const response = await Promise.race([
        params.ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...(params.getThinkingConfig ? params.getThinkingConfig(model) : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                recommendedOption: { type: Type.STRING },
                whyRecommended: { type: Type.STRING },
                advantages: { type: Type.ARRAY, items: { type: Type.STRING } },
                disadvantages: { type: Type.ARRAY, items: { type: Type.STRING } },
                alternatives: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      bestFor: { type: Type.STRING },
                    },
                    required: ['name', 'bestFor'],
                  },
                },
                limitations: { type: Type.ARRAY, items: { type: Type.STRING } },
                clarifyingQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'recommendedOption',
                'whyRecommended',
                'advantages',
                'disadvantages',
                'alternatives',
                'limitations',
              ],
            },
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Recommendation generation timed out')), 18000)
        ),
      ]);

      usedModel = model;
      const parsed = JSON.parse(
        String(response.text || '{}')
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
      );

      const cleanList = (v: unknown) =>
        Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];

      return {
        category,
        recommendedOption: String(parsed.recommendedOption || '').trim(),
        whyRecommended: String(parsed.whyRecommended || '').trim(),
        advantages: cleanList(parsed.advantages),
        disadvantages: cleanList(parsed.disadvantages),
        alternatives: Array.isArray(parsed.alternatives)
          ? parsed.alternatives
              .filter((a: any) => a && typeof a.name === 'string')
              .slice(0, 5)
              .map((a: any) => ({ name: String(a.name), bestFor: String(a.bestFor || '') }))
          : [],
        limitations: cleanList(parsed.limitations),
        clarifyingQuestions: cleanList(parsed.clarifyingQuestions),
        sources,
        providerUsed: 'gemini',
        modelUsed: usedModel,
        generatedAt: new Date().toISOString(),
        status: 'completed',
        latencyMs: Date.now() - startTime,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Failed to generate recommendation.');
}

export async function generateAstrologyReading(params: {
  ai: GoogleGenAI;
  system?: unknown;
  zodiacOrRashi?: string;
  timeframe?: unknown;
  question?: string;
  birthDetails?: { date?: string; time?: string; birthplace?: string };
  targetLanguageName?: string;
  candidateModels?: string[];
  getThinkingConfig?: (model: string) => Record<string, any>;
}): Promise<AstrologyReadingResult> {
  const startTime = Date.now();
  const system: 'vedic' | 'western' = params.system === 'western' ? 'western' : 'vedic';
  const rawTf = String(params.timeframe || 'daily').toLowerCase();
  const timeframe: 'daily' | 'weekly' | 'monthly' =
    rawTf === 'weekly' ? 'weekly' : rawTf === 'monthly' ? 'monthly' : 'daily';
  const signInput = String(params.zodiacOrRashi || '').trim().slice(0, 80);
  const langName = params.targetLanguageName || 'English';

  const hasBirthDate = Boolean(params.birthDetails?.date?.trim());
  const hasBirthTime = Boolean(params.birthDetails?.time?.trim());
  const hasBirthplace = Boolean(params.birthDetails?.birthplace?.trim());
  const completeBirthInfo = hasBirthDate && hasBirthTime && hasBirthplace;

  const prompt = `You are Aadesh AI Cultural Astrology Guide.
Astrology System: ${system === 'vedic' ? 'Vedic (Jyotish / Rashi & Nakshatra)' : 'Western (Sun Sign / Tropical)'}
Timeframe: ${timeframe}
Response Language: ${langName}
${signInput ? `Zodiac Sign / Rashi provided: ${signInput}` : 'No Zodiac/Rashi was specified; infer gently only if birth date clearly determines a Western sun sign, otherwise explain how to look up their sign.'}
${
  hasBirthDate || hasBirthTime || hasBirthplace
    ? `Optional Birth Context (handle sensitively, do NOT fabricate exact ephemeris degrees): Date=${
        params.birthDetails?.date?.slice(0, 20) || 'Not provided'
      }, Time=${params.birthDetails?.time?.slice(0, 16) || 'Not provided'}, Place=${
        params.birthDetails?.birthplace?.slice(0, 80) || 'Not provided'
      }`
    : 'No birth details provided.'
}
${params.question ? `User Question: ${params.question.slice(0, 1200)}` : ''}

STRICT HONESTY & SAFETY RULES:
1. NEVER make medical, financial investment, legal, or guaranteed future outcome claims.
2. NEVER pretend you computed an astronomical Swiss Ephemeris / exact Lagna degree without exact coordinates & time; clearly note limitations in "uncertaintyNotice".
3. Keep insights thoughtful, culturally respectful, balanced, and non-fatalistic.`;

  const models =
    params.candidateModels && params.candidateModels.length > 0
      ? params.candidateModels
      : ['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-4-hydrogen'];

  let lastErr: unknown = null;
  for (const model of models) {
    try {
      const response = await Promise.race([
        params.ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...(params.getThinkingConfig ? params.getThinkingConfig(model) : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                signOrRashi: { type: Type.STRING },
                nakshatraNote: { type: Type.STRING },
                overview: { type: Type.STRING },
                focusAndMindset: { type: Type.STRING },
                relationships: { type: Type.STRING },
                workAndGrowth: { type: Type.STRING },
                cautionNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
                uncertaintyNotice: { type: Type.STRING },
              },
              required: [
                'signOrRashi',
                'overview',
                'focusAndMindset',
                'relationships',
                'workAndGrowth',
                'cautionNotes',
                'uncertaintyNotice',
              ],
            },
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Astrology request timed out')), 16000)
        ),
      ]);

      const parsed = JSON.parse(
        String(response.text || '{}')
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
      );

      const defaultUncertainty = completeBirthInfo
        ? 'Interpretive reading based on traditional principles without live astronomical ephemeris degree computation.'
        : 'Exact Moon sign (Rashi), Nakshatra, and Ascendant (Lagna) require full birth date, time, and birthplace coordinates; generalized sign themes are shown instead.';

      return {
        system,
        signOrRashi: String(parsed.signOrRashi || signInput || 'General').trim(),
        ...(typeof parsed.nakshatraNote === 'string' && parsed.nakshatraNote.trim()
          ? { nakshatraNote: parsed.nakshatraNote.trim() }
          : {}),
        timeframe,
        overview: String(parsed.overview || '').trim(),
        insights: {
          focusAndMindset: String(parsed.focusAndMindset || '').trim(),
          relationships: String(parsed.relationships || '').trim(),
          workAndGrowth: String(parsed.workAndGrowth || '').trim(),
        },
        cautionNotes: Array.isArray(parsed.cautionNotes)
          ? parsed.cautionNotes.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
          : [],
        uncertaintyNotice: String(parsed.uncertaintyNotice || defaultUncertainty).trim(),
        disclaimer: MANDATORY_ASTROLOGY_DISCLAIMER,
        providerUsed: 'gemini',
        modelUsed: model,
        generatedAt: new Date().toISOString(),
        status: 'completed',
        latencyMs: Date.now() - startTime,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Failed to generate astrology reading.');
}
