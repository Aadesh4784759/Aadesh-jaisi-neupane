export type ImageEntryPoint = 'chat' | 'image_generator' | 'image_edit';
export type ResolvedImageProvider = 'cloudflare' | 'gemini' | 'gemini-pro';

export const SHARED_IMAGE_GENERATION_DAILY_LIMIT = 3;
export const SHARED_IMAGE_EDIT_DAILY_LIMIT = 3;

export function normalizeImageEntryPoint(
  raw?: unknown,
  mode: 'generate' | 'edit' = 'generate'
): ImageEntryPoint {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'chat' || val === 'normal_chat' || val === 'chat_composer') {
    return 'chat';
  }
  if (val === 'image_edit' || val === 'dedicated_edit') {
    return 'image_edit';
  }
  if (val === 'image_generator' || val === 'image_studio' || val === 'dedicated_generator') {
    return 'image_generator';
  }
  return mode === 'edit' ? 'image_edit' : 'image_generator';
}

export type ImageRoutePolicyDecision =
  | {
      ok: true;
      entryPoint: ImageEntryPoint;
      mode: 'generate' | 'edit';
      provider: ResolvedImageProvider;
      allowGeminiFallback: boolean;
      quotaLimit: number;
    }
  | {
      ok: false;
      status: 403;
      code: 'CHAT_PROVIDER_RESTRICTED';
      error: string;
      entryPoint: 'chat';
      openImageGeneratorSuggested: true;
    };

export function resolveImageRoutePolicy(params: {
  entryPoint?: unknown;
  mode?: unknown;
  requestedProvider?: unknown;
  requestedModel?: unknown;
  allowGeminiFallback?: unknown;
}): ImageRoutePolicyDecision {
  const mode: 'generate' | 'edit' = params.mode === 'edit' ? 'edit' : 'generate';
  const entryPoint = normalizeImageEntryPoint(params.entryPoint, mode);
  const requestedProviderRaw = String(params.requestedProvider || '').trim().toLowerCase();
  const requestedModelRaw = String(params.requestedModel || '').trim();
  const requestedModelLower = requestedModelRaw.toLowerCase();
  const quotaLimit =
    mode === 'edit' ? SHARED_IMAGE_EDIT_DAILY_LIMIT : SHARED_IMAGE_GENERATION_DAILY_LIMIT;

  if (entryPoint === 'chat') {
    const requestsGeminiProvider =
      requestedProviderRaw === 'gemini' ||
      requestedProviderRaw === 'gemini-pro' ||
      requestedProviderRaw === 'google' ||
      requestedProviderRaw === 'nano-banana' ||
      requestedProviderRaw === 'nano_banana';
    const requestsGeminiModel =
      requestedModelLower.includes('gemini') || requestedModelLower.includes('nano-banana');

    if (requestsGeminiProvider || requestsGeminiModel) {
      return {
        ok: false,
        status: 403,
        code: 'CHAT_PROVIDER_RESTRICTED',
        error:
          'Normal Chat image generation and editing use Cloud AI only. Open the dedicated Image Studio to use Google Nano Banana.',
        entryPoint: 'chat',
        openImageGeneratorSuggested: true,
      };
    }

    return {
      ok: true,
      entryPoint: 'chat',
      mode,
      provider: 'cloudflare',
      allowGeminiFallback: false,
      quotaLimit,
    };
  }

  let provider: ResolvedImageProvider;
  if (
    requestedProviderRaw === 'cloudflare' ||
    requestedProviderRaw === 'gemini' ||
    requestedProviderRaw === 'gemini-pro'
  ) {
    provider = requestedProviderRaw;
  } else if (requestedModelLower.startsWith('@cf/')) {
    provider = 'cloudflare';
  } else if (requestedModelLower === 'gemini-3-pro-image') {
    provider = 'gemini-pro';
  } else {
    provider = 'gemini';
  }

  return {
    ok: true,
    entryPoint,
    mode,
    provider,
    allowGeminiFallback: provider === 'cloudflare' && params.allowGeminiFallback === true,
    quotaLimit,
  };
}
