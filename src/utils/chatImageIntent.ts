export type ChatMentionToolId =
  | 'study'
  | 'image'
  | 'research'
  | 'document'
  | 'voice'
  | 'translator';

export interface NormalChatImageIntentResult {
  route: 'chat_image_generate' | 'chat_image_edit' | 'chat_text';
  cleanedPrompt: string;
  matchedToolId?: ChatMentionToolId;
}

const TOOL_PREFIX_REGEX = /^@(study|image|research|document|voice|translator)(?:\s+|$)([\s\S]*)/i;

const VISION_QUESTION_REGEX =
  /^(?:what|who|where|when|why|how|describe|explain|summarize|read|extract|ocr|translate|analyze|inspect|check|identify|tell me|list)\b/i;

const IMAGE_EDIT_VERB_REGEX =
  /^(?:please\s+|can you\s+|could you\s+)?(?:edit|modify|change|turn|transform|convert|make|add|remove|replace|apply|restyle|colorize|retouch|enhance|swap|put|blur|sharpen)\b/i;

const IMAGE_GENERATE_COMMAND_REGEX =
  /^(?:please\s+|can you\s+|could you\s+)?(?:generate|create|draw|make|paint|render|sketch|design|illustrate)\s+(?:a|an|me\s+a|me\s+an|the|some)?\s*(?:image|picture|photo|illustration|artwork|painting|drawing|sketch|logo|wallpaper|poster|portrait|icon)\b/i;

export function classifyNormalChatImageIntent(params: {
  text: string;
  selectedToolId?: ChatMentionToolId;
  hasAttachedImage: boolean;
  hasAttachedFileOrVideo?: boolean;
}): NormalChatImageIntentResult {
  const rawText = String(params.text || '').trim();
  const prefixMatch = !params.selectedToolId ? rawText.match(TOOL_PREFIX_REGEX) : null;
  const matchedToolId: ChatMentionToolId | undefined =
    params.selectedToolId ||
    (prefixMatch ? (prefixMatch[1].toLowerCase() as ChatMentionToolId) : undefined);

  const cleanedPrompt = (
    params.selectedToolId
      ? rawText
      : prefixMatch
      ? prefixMatch[2]
      : rawText
  ).trim();

  if (params.hasAttachedFileOrVideo) {
    return { route: 'chat_text', cleanedPrompt: cleanedPrompt || rawText, matchedToolId };
  }

  if (matchedToolId && matchedToolId !== 'image') {
    return { route: 'chat_text', cleanedPrompt: cleanedPrompt || rawText, matchedToolId };
  }

  const isQuestion = VISION_QUESTION_REGEX.test(cleanedPrompt) || cleanedPrompt.endsWith('?');

  if (params.hasAttachedImage) {
    if (cleanedPrompt && (IMAGE_EDIT_VERB_REGEX.test(cleanedPrompt) || (matchedToolId === 'image' && !isQuestion))) {
      return {
        route: 'chat_image_edit',
        cleanedPrompt,
        matchedToolId,
      };
    }
    return {
      route: 'chat_text',
      cleanedPrompt: cleanedPrompt || rawText,
      matchedToolId,
    };
  }

  if (cleanedPrompt && ((matchedToolId === 'image' && !isQuestion) || IMAGE_GENERATE_COMMAND_REGEX.test(cleanedPrompt))) {
    return {
      route: 'chat_image_generate',
      cleanedPrompt,
      matchedToolId,
    };
  }

  return {
    route: 'chat_text',
    cleanedPrompt: cleanedPrompt || rawText,
    matchedToolId,
  };
}
