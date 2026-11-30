import { ThinkingLevel } from '@google/genai';

export type ChatCapabilityId =
  | 'normal'
  | 'deep_search'
  | 'think_deeper'
  | 'future_planning'
  | 'astrology'
  | 'image_understanding'
  | 'recommendations'
  | 'creative_writing'
  | 'translation'
  | 'learning_education'
  | 'document_analysis'
  | 'coding_assistant';

export interface ChatCapabilityDefinition {
  id: ChatCapabilityId;
  label: string;
  shortLabel: string;
  description: string;
  usesSearch?: boolean;
  usesDeepThinking?: boolean;
}

export const CHAT_CAPABILITIES: readonly ChatCapabilityDefinition[] = [
  {
    id: 'normal',
    label: 'Normal Chat',
    shortLabel: 'Normal',
    description: 'Fast, balanced everyday multilingual conversation.',
  },
  {
    id: 'deep_search',
    label: 'Deep Search',
    shortLabel: 'Deep Search',
    description: 'Web-grounded search using current sources and inline citations.',
    usesSearch: true,
  },
  {
    id: 'think_deeper',
    label: 'Think Deeper',
    shortLabel: 'Think Deeper',
    description: 'Extended step-by-step reasoning for complex analytical questions.',
    usesDeepThinking: true,
  },
  {
    id: 'future_planning',
    label: 'Future Planning',
    shortLabel: 'Planning',
    description: 'Structured timelines, milestones, risks, and practical roadmaps.',
  },
  {
    id: 'astrology',
    label: 'Astrology',
    shortLabel: 'Astrology',
    description: 'Vedic & Western cultural zodiac insights with transparent disclaimers.',
  },
  {
    id: 'image_understanding',
    label: 'Image Understanding',
    shortLabel: 'Vision',
    description: 'Separate OCR text extraction plus detailed visual interpretation.',
  },
  {
    id: 'recommendations',
    label: 'Recommendations',
    shortLabel: 'Recommend',
    description: 'Balanced options with pros, cons, alternatives, and caveats.',
    usesSearch: true,
  },
  {
    id: 'creative_writing',
    label: 'Creative Writing',
    shortLabel: 'Creative',
    description: 'Stories, essays, scripts, poetry, and expressive prose.',
  },
  {
    id: 'translation',
    label: 'Translation',
    shortLabel: 'Translate',
    description: 'Natural context-aware translation including Nepali & global languages.',
  },
  {
    id: 'learning_education',
    label: 'Learning & Education',
    shortLabel: 'Learn',
    description: 'Patient tutoring, clear analogies, and step-by-step study guides.',
  },
  {
    id: 'document_analysis',
    label: 'Document Analysis',
    shortLabel: 'Documents',
    description: 'Summarize, extract key facts, and answer questions on attached files.',
  },
  {
    id: 'coding_assistant',
    label: 'Coding Assistant',
    shortLabel: 'Coding',
    description: 'Clean architecture, debugging, TypeScript/Python/SQL examples, and tests.',
  },
] as const;

const CAPABILITY_SET = new Set<string>(CHAT_CAPABILITIES.map((c) => c.id));

export function normalizeChatCapability(raw?: unknown): ChatCapabilityId {
  const val = String(raw || 'normal').trim().toLowerCase();
  return CAPABILITY_SET.has(val) ? (val as ChatCapabilityId) : 'normal';
}

export function resolveChatCapabilityConfig(params: {
  capability?: unknown;
  requestedModel?: string;
  astrologySystem?: string;
  targetLangName?: string;
  locationName?: string;
}): {
  capability: ChatCapabilityId;
  definition: ChatCapabilityDefinition;
  preferredGeminiModel?: string;
  preferredThinkingLevel: ThinkingLevel;
  useGoogleSearch: boolean;
  capabilityInstruction: string;
} {
  const capability = normalizeChatCapability(params.capability);
  const definition = CHAT_CAPABILITIES.find((c) => c.id === capability) || CHAT_CAPABILITIES[0];
  const astSystem = params.astrologySystem === 'western' ? 'Western Tropical' : 'Vedic Sidereal (Jyotish)';

  let capabilityInstruction = '';
  let preferredGeminiModel = params.requestedModel || undefined;
  let preferredThinkingLevel = ThinkingLevel.MINIMAL;
  let useGoogleSearch = false;

  switch (capability) {
    case 'deep_search':
      useGoogleSearch = true;
      preferredThinkingLevel = ThinkingLevel.LOW;
      capabilityInstruction =
        'ACTIVE CAPABILITY — DEEP SEARCH: Use live web search grounding when available to verify current facts, dates, versions, or events. Cite retrieved sources clearly, and never fabricate URLs or unverified facts.';
      break;
    case 'think_deeper':
      preferredGeminiModel = params.requestedModel || 'gemini-4-hydrogen';
      preferredThinkingLevel = ThinkingLevel.HIGH;
      capabilityInstruction =
        'ACTIVE CAPABILITY — THINK DEEPER: Reason thoroughly step-by-step, check edge cases and hidden assumptions, verify math/logic carefully, and present a clear, well-organized synthesis.';
      break;
    case 'future_planning':
      preferredThinkingLevel = ThinkingLevel.MEDIUM;
      capabilityInstruction =
        'ACTIVE CAPABILITY — FUTURE PLANNING: Organize advice into realistic phases (Immediate, Near-Term, Long-Term), concrete milestones, resource considerations, potential obstacles, and contingency plans.';
      break;
    case 'astrology':
      capabilityInstruction = `ACTIVE CAPABILITY — ASTROLOGY (${astSystem}):
- Distinguish clearly between Vedic (Rashi/Nakshatra) and Western zodiac perspectives when relevant.
- Ask for optional birth date, time, or birthplace ONLY if the user specifically requests a natal/kundali chart reading; never require or invent birth coordinates.
- State clearly when exact planetary positions cannot be computed without verified birth coordinates and ephemeris data.
- MANDATORY DISCLAIMER: Include a concise, clear note that astrology readings are for traditional, cultural, and entertainment exploration only — never medical, financial, or legal advice.`;
      break;
    case 'image_understanding':
      capabilityInstruction =
        'ACTIVE CAPABILITY — IMAGE UNDERSTANDING: When an image is attached, first separate any verbatim Extracted Text (OCR) from visual scene analysis, then explain key objects, layout, context, and explicitly state uncertainty for blurry or partially occluded regions.';
      break;
    case 'recommendations':
      useGoogleSearch = true;
      capabilityInstruction =
        'ACTIVE CAPABILITY — RECOMMENDATIONS: Present structured guidance with: (1) Recommended Option, (2) Why It Fits, (3) Advantages, (4) Disadvantages/Trade-offs, (5) Strong Alternatives, and (6) Limitations or missing context. Ask brief clarifying questions if budget/constraints are unspecified rather than assuming them.';
      break;
    case 'creative_writing':
      capabilityInstruction =
        'ACTIVE CAPABILITY — CREATIVE WRITING: Craft vivid, original, well-paced writing tailored to the user’s desired tone, genre, and audience.';
      break;
    case 'translation':
      capabilityInstruction = `ACTIVE CAPABILITY — TRANSLATION: Provide accurate, natural, culturally fluent translation (target preference: ${
        params.targetLangName || 'English'
      }), preserving tone, idioms, formatting, and technical terms accurately.`;
      break;
    case 'learning_education':
      capabilityInstruction =
        'ACTIVE CAPABILITY — LEARNING & EDUCATION: Teach with clear intuition first, step-by-step derivations or examples, common mistakes to avoid, and 1–2 optional quick self-check questions.';
      break;
    case 'document_analysis':
      capabilityInstruction =
        'ACTIVE CAPABILITY — DOCUMENT ANALYSIS: Focus strictly on the attached document or text. Extract structured facts, dates, entities, obligations, and uncertainties without inventing unstated clauses.';
      break;
    case 'coding_assistant':
      preferredThinkingLevel = ThinkingLevel.MEDIUM;
      capabilityInstruction =
        'ACTIVE CAPABILITY — CODING ASSISTANT: Provide clean, production-safe code with clear explanation of root causes, edge cases, types, and verification steps. Never invent library APIs that do not exist.';
      break;
    default:
      capabilityInstruction = '';
  }

  return {
    capability,
    definition,
    preferredGeminiModel,
    preferredThinkingLevel,
    useGoogleSearch,
    capabilityInstruction,
  };
}

export function extractGroundingSources(response: any): Array<{ title: string; uri: string }> {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Map<string, { title: string; uri: string }>();
  for (const chunk of chunks) {
    const web = chunk?.web;
    if (web?.uri && typeof web.uri === 'string' && !seen.has(web.uri)) {
      seen.set(web.uri, {
        title: String(web.title || web.uri).slice(0, 140),
        uri: web.uri,
      });
    }
  }
  return Array.from(seen.values()).slice(0, 8);
}
