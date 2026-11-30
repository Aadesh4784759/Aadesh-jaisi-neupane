import { sanitizeProviderSecretText } from './aiProviders';

export type CloudflareMediaCapability =
  | 'text-to-image'
  | 'image-to-image'
  | 'text-to-video'
  | 'image-to-video';

export type CloudflareImageInputEncoding = 'json' | 'multipart';

export interface CloudflareImageModelSchemaSpec {
  modelId: string;
  encoding: CloudflareImageInputEncoding;
  allowedProperties: string[];
  requiredProperties: string[];
  supportsDimensions: boolean;
  supportsNegativePrompt: boolean;
  supportsSteps: boolean;
  stepsField?: 'steps' | 'num_steps';
  maxSteps?: number;
  supportsSeed: boolean;
  supportsGuidance: boolean;
  imageInputField?: 'image_b64' | 'image' | 'input_image_0';
  minDimension?: number;
  maxDimension?: number;
  strictSchema: boolean;
  source: 'known_spec' | 'live_schema' | 'minimal_fallback';
}

export interface CloudflareVerifiedMediaModel {
  id: string;
  name: string;
  provider: 'cloudflare';
  capability: CloudflareMediaCapability;
  capabilities: CloudflareMediaCapability[];
  taskName: string;
  description: string;
  isFree: boolean;
  isPaidBlockedByDefault: boolean;
  pricingLabel: string;
  supportsNegativePrompt: boolean;
  supportsDimensions: boolean;
  inputEncoding: CloudflareImageInputEncoding;
  allowedProperties: string[];
  schemaSupported: boolean;
  aspectRatios: string[];
  outputFormat: 'image/png' | 'video/mp4';
  isExperimental: boolean;
  isDeprecated: boolean;
  isLoRA: boolean;
}

export type CloudflareFetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FetchCloudflareModelCatalogParams {
  accountId: string;
  apiToken: string;
  allowPaid?: boolean;
  includeExperimental?: boolean;
  capabilities?: CloudflareMediaCapability[];
  fetchImpl?: CloudflareFetchLike | typeof fetch;
  maxRetries?: number;
  timeoutMs?: number;
}

export interface FetchCloudflareModelCatalogResult {
  ok: boolean;
  models: CloudflareVerifiedMediaModel[];
  textToImageModels: CloudflareVerifiedMediaModel[];
  imageToImageModels: CloudflareVerifiedMediaModel[];
  videoModels: CloudflareVerifiedMediaModel[];
  totalScanned: number;
  rateLimited: boolean;
  retryAfterSeconds?: number;
  latencyMs: number;
  fromCache?: boolean;
  error?: string;
  code?: string;
}

export const CLOUDFLARE_KNOWN_IMAGE_SCHEMAS: Record<string, CloudflareImageModelSchemaSpec> = {
  '@cf/black-forest-labs/flux-1-schnell': {
    modelId: '@cf/black-forest-labs/flux-1-schnell',
    encoding: 'json',
    allowedProperties: ['prompt', 'steps', 'seed'],
    requiredProperties: ['prompt'],
    supportsDimensions: false,
    supportsNegativePrompt: false,
    supportsSteps: true,
    stepsField: 'steps',
    maxSteps: 8,
    supportsSeed: true,
    supportsGuidance: false,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/black-forest-labs/flux-2-dev': {
    modelId: '@cf/black-forest-labs/flux-2-dev',
    encoding: 'multipart',
    allowedProperties: ['prompt', 'width', 'height', 'steps', 'seed', 'guidance', 'input_image_0', 'image'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: false,
    supportsSteps: true,
    stepsField: 'steps',
    maxSteps: 28,
    supportsSeed: true,
    supportsGuidance: true,
    imageInputField: 'input_image_0',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/black-forest-labs/flux-2-klein-4b': {
    modelId: '@cf/black-forest-labs/flux-2-klein-4b',
    encoding: 'multipart',
    allowedProperties: ['prompt', 'width', 'height', 'seed', 'input_image_0', 'image'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: false,
    supportsSteps: false,
    supportsSeed: true,
    supportsGuidance: false,
    imageInputField: 'input_image_0',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/black-forest-labs/flux-2-klein-9b': {
    modelId: '@cf/black-forest-labs/flux-2-klein-9b',
    encoding: 'multipart',
    allowedProperties: ['prompt', 'width', 'height', 'steps', 'seed', 'guidance', 'input_image_0', 'image'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: false,
    supportsSteps: true,
    stepsField: 'steps',
    maxSteps: 28,
    supportsSeed: true,
    supportsGuidance: true,
    imageInputField: 'input_image_0',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/leonardo/lucid-origin': {
    modelId: '@cf/leonardo/lucid-origin',
    encoding: 'json',
    allowedProperties: ['prompt', 'guidance', 'seed', 'width', 'height', 'num_steps'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: false,
    supportsSteps: true,
    stepsField: 'num_steps',
    maxSteps: 40,
    supportsSeed: true,
    supportsGuidance: true,
    minDimension: 256,
    maxDimension: 2500,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/stabilityai/stable-diffusion-xl-base-1.0': {
    modelId: '@cf/stabilityai/stable-diffusion-xl-base-1.0',
    encoding: 'json',
    allowedProperties: ['prompt', 'negative_prompt', 'width', 'height', 'num_steps', 'guidance', 'seed', 'strength', 'image', 'image_b64', 'mask'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: true,
    supportsSteps: true,
    stepsField: 'num_steps',
    maxSteps: 20,
    supportsSeed: true,
    supportsGuidance: true,
    imageInputField: 'image_b64',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/bytedance/stable-diffusion-xl-lightning': {
    modelId: '@cf/bytedance/stable-diffusion-xl-lightning',
    encoding: 'json',
    allowedProperties: ['prompt', 'negative_prompt', 'width', 'height', 'num_steps', 'guidance', 'seed', 'strength', 'image', 'image_b64', 'mask'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: true,
    supportsSteps: true,
    stepsField: 'num_steps',
    maxSteps: 20,
    supportsSeed: true,
    supportsGuidance: true,
    imageInputField: 'image_b64',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/lykon/dreamshaper-8-lcm': {
    modelId: '@cf/lykon/dreamshaper-8-lcm',
    encoding: 'json',
    allowedProperties: ['prompt', 'negative_prompt', 'width', 'height', 'num_steps', 'guidance', 'seed', 'strength', 'image', 'image_b64', 'mask'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: true,
    supportsSteps: true,
    stepsField: 'num_steps',
    maxSteps: 20,
    supportsSeed: true,
    supportsGuidance: true,
    imageInputField: 'image_b64',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/runwayml/stable-diffusion-v1-5-img2img': {
    modelId: '@cf/runwayml/stable-diffusion-v1-5-img2img',
    encoding: 'json',
    allowedProperties: ['prompt', 'negative_prompt', 'width', 'height', 'num_steps', 'guidance', 'strength', 'seed', 'image', 'image_b64'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: true,
    supportsSteps: true,
    stepsField: 'num_steps',
    maxSteps: 20,
    supportsSeed: true,
    supportsGuidance: true,
    imageInputField: 'image_b64',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
  '@cf/runwayml/stable-diffusion-v1-5-inpainting': {
    modelId: '@cf/runwayml/stable-diffusion-v1-5-inpainting',
    encoding: 'json',
    allowedProperties: ['prompt', 'negative_prompt', 'width', 'height', 'num_steps', 'guidance', 'strength', 'seed', 'image', 'image_b64', 'mask'],
    requiredProperties: ['prompt'],
    supportsDimensions: true,
    supportsNegativePrompt: true,
    supportsSteps: true,
    stepsField: 'num_steps',
    maxSteps: 20,
    supportsSeed: true,
    supportsGuidance: true,
    imageInputField: 'image_b64',
    minDimension: 256,
    maxDimension: 2048,
    strictSchema: true,
    source: 'known_spec',
  },
};

export function resolveKnownCloudflareImageSchema(modelId: string): CloudflareImageModelSchemaSpec {
  const normalized = String(modelId || '').trim().toLowerCase();
  if (CLOUDFLARE_KNOWN_IMAGE_SCHEMAS[normalized]) {
    return { ...CLOUDFLARE_KNOWN_IMAGE_SCHEMAS[normalized] };
  }
  if (normalized.includes('flux-2')) {
    return {
      modelId: normalized,
      encoding: 'multipart',
      allowedProperties: ['prompt', 'width', 'height', 'seed', 'input_image_0', 'image'],
      requiredProperties: ['prompt'],
      supportsDimensions: true,
      supportsNegativePrompt: false,
      supportsSteps: false,
      supportsSeed: true,
      supportsGuidance: false,
      imageInputField: 'input_image_0',
      minDimension: 256,
      maxDimension: 2048,
      strictSchema: true,
      source: 'known_spec',
    };
  }
  if (normalized.includes('flux-1-schnell')) {
    return { ...CLOUDFLARE_KNOWN_IMAGE_SCHEMAS['@cf/black-forest-labs/flux-1-schnell'], modelId: normalized };
  }
  if (normalized.includes('stable-diffusion-xl') || normalized.includes('sdxl') || normalized.includes('dreamshaper')) {
    return {
      ...CLOUDFLARE_KNOWN_IMAGE_SCHEMAS['@cf/stabilityai/stable-diffusion-xl-base-1.0'],
      modelId: normalized,
    };
  }
  // Safe minimal fallback: prompt ONLY so unsupported properties never trigger HTTP 400 Error 5006
  return {
    modelId: normalized,
    encoding: 'json',
    allowedProperties: ['prompt'],
    requiredProperties: ['prompt'],
    supportsDimensions: false,
    supportsNegativePrompt: false,
    supportsSteps: false,
    supportsSeed: false,
    supportsGuidance: false,
    strictSchema: true,
    source: 'minimal_fallback',
  };
}

export function parseCloudflareLiveSchemaResponse(
  modelId: string,
  schemaJson: any
): CloudflareImageModelSchemaSpec | null {
  const inputRoot = schemaJson?.result?.input || schemaJson?.input || schemaJson?.result;
  if (!inputRoot || typeof inputRoot !== 'object') return null;

  const propSet = new Set<string>();
  const reqSet = new Set<string>();
  let detectedMultipart = false;
  let maxSteps: number | undefined;
  let minDim: number | undefined;
  let maxDim: number | undefined;
  let imageField: 'image_b64' | 'image' | 'input_image_0' | undefined;

  const inspectBranch = (branch: any) => {
    if (!branch || typeof branch !== 'object') return;
    if (String(branch.contentType || branch.encoding || '').toLowerCase().includes('multipart')) {
      detectedMultipart = true;
    }
    if (Array.isArray(branch.required)) {
      for (const r of branch.required) {
        if (typeof r === 'string' && r.trim()) reqSet.add(r.trim());
      }
    }
    const props = branch.properties;
    if (props && typeof props === 'object') {
      for (const [key, def] of Object.entries<any>(props)) {
        if (!key || key === 'multipart') continue;
        propSet.add(key);
        if (def && typeof def === 'object') {
          if (def.format === 'binary' || String(def.contentEncoding || '').toLowerCase() === 'binary') {
            detectedMultipart = true;
          }
          if ((key === 'steps' || key === 'num_steps') && typeof def.maximum === 'number') {
            maxSteps = def.maximum;
          }
          if ((key === 'width' || key === 'height') && typeof def.minimum === 'number') {
            minDim = minDim !== undefined ? Math.max(minDim, def.minimum) : def.minimum;
          }
          if ((key === 'width' || key === 'height') && typeof def.maximum === 'number') {
            maxDim = maxDim !== undefined ? Math.min(maxDim, def.maximum) : def.maximum;
          }
          if (key === 'input_image_0' || key === 'image_b64' || key === 'image') {
            if (!imageField || key === 'image_b64' || key === 'input_image_0') {
              imageField = key;
            }
          }
        }
      }
    }
    if (Array.isArray(branch.oneOf)) branch.oneOf.forEach(inspectBranch);
    if (Array.isArray(branch.anyOf)) branch.anyOf.forEach(inspectBranch);
    if (Array.isArray(branch.allOf)) branch.allOf.forEach(inspectBranch);
  };

  inspectBranch(inputRoot);

  // Also check explicit Cloudflare multipart wrapper convention (properties.multipart)
  if (inputRoot?.properties?.multipart) {
    detectedMultipart = true;
    inspectBranch(inputRoot.properties.multipart);
  }

  if (propSet.size === 0) return null;

  const known = resolveKnownCloudflareImageSchema(modelId);
  const allowed = Array.from(propSet);
  const supportsDimensions = propSet.has('width') && propSet.has('height');
  const supportsNegativePrompt = propSet.has('negative_prompt');
  const stepsField = propSet.has('num_steps') ? 'num_steps' : propSet.has('steps') ? 'steps' : undefined;

  return {
    modelId: String(modelId || '').trim().toLowerCase(),
    encoding: detectedMultipart || known.encoding === 'multipart' ? 'multipart' : 'json',
    allowedProperties: allowed,
    requiredProperties: reqSet.size > 0 ? Array.from(reqSet) : ['prompt'],
    supportsDimensions,
    supportsNegativePrompt,
    supportsSteps: Boolean(stepsField),
    ...(stepsField ? { stepsField } : {}),
    ...(maxSteps !== undefined ? { maxSteps } : known.maxSteps !== undefined ? { maxSteps: known.maxSteps } : {}),
    supportsSeed: propSet.has('seed'),
    supportsGuidance: propSet.has('guidance'),
    ...(imageField ? { imageInputField: imageField } : {}),
    ...(minDim !== undefined ? { minDimension: minDim } : known.minDimension !== undefined ? { minDimension: known.minDimension } : {}),
    ...(maxDim !== undefined ? { maxDimension: maxDim } : known.maxDimension !== undefined ? { maxDimension: known.maxDimension } : {}),
    strictSchema: true,
    source: 'live_schema',
  };
}

function cleanCred(value?: string): string {
  return String(value || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function scrubCreds(raw: unknown, accountId: string, apiToken: string): string {
  let msg = sanitizeProviderSecretText(raw);
  if (apiToken && apiToken.length >= 6) {
    msg = msg.split(apiToken).join('[REDACTED_CLOUDFLARE_TOKEN]');
  }
  if (accountId && accountId.length >= 8) {
    msg = msg.split(accountId).join('[REDACTED_CLOUDFLARE_ACCOUNT]');
  }
  return msg.replace(/authorization\s*[:=]\s*["']?[^\s"',}]+/gi, 'Authorization: [REDACTED]');
}

function parsePriceNumber(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const num = Number(val.replace(/[^0-9.-]+/g, ''));
    return Number.isFinite(num) ? num : 0;
  }
  return 0;
}

/**
 * Classifies a raw Cloudflare Workers AI catalog entry and returns a verified
 * image or video generation model metadata record ONLY if its live task/metadata
 * genuinely matches an image/video generation capability.
 */
export function classifyCloudflareMediaModel(
  raw: any
): CloudflareVerifiedMediaModel | null {
  const canonicalId = String(raw?.name || raw?.id || '').trim();
  if (!canonicalId || !/^@[a-z0-9_-]+\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/i.test(canonicalId)) {
    return null;
  }

  const taskName = String(raw?.task?.name || raw?.task_name || '').trim();
  const taskId = String(raw?.task?.id || '').trim();
  const taskLower = `${taskName} ${taskId}`.toLowerCase();

  // Strictly distinguish media tasks — never confuse Text Generation with Image/Video generation
  if (
    taskLower.includes('text generation') ||
    taskLower.includes('text-generation') ||
    taskLower.includes('text embeddings') ||
    taskLower.includes('automatic speech recognition') ||
    taskLower.includes('text-to-speech') ||
    taskLower.includes('translation') ||
    taskLower.includes('summarization') ||
    taskLower.includes('image-to-text') ||
    taskLower.includes('image classification') ||
    taskLower.includes('object detection')
  ) {
    return null;
  }

  const capabilities: CloudflareMediaCapability[] = [];
  if (
    /\btext[-_\s]to[-_\s]image\b/i.test(taskLower) ||
    /\bimage[-_\s]generation\b/i.test(taskLower)
  ) {
    capabilities.push('text-to-image');
  }
  if (
    /\bimage[-_\s]to[-_\s]image\b/i.test(taskLower) ||
    /\bimage[-_\s]editing\b/i.test(taskLower) ||
    /\binpainting\b/i.test(taskLower)
  ) {
    capabilities.push('image-to-image');
  }
  if (/\btext[-_\s]to[-_\s]video\b/i.test(taskLower)) {
    capabilities.push('text-to-video');
  }
  if (/\bimage[-_\s]to[-_\s]video\b/i.test(taskLower)) {
    capabilities.push('image-to-video');
  }

  const properties: Array<{ property_id?: string; propertyId?: string; value?: unknown }> =
    Array.isArray(raw?.properties) ? raw.properties : [];

  let isExperimental = false;
  let isDeprecated = false;
  let isLoRA = /\blora\b/i.test(canonicalId);
  let hasPositivePrice = false;
  let hasExplicitZeroPrice = false;

  const inspectPriceList = (priceRaw: unknown) => {
    const items = Array.isArray(priceRaw)
      ? priceRaw
      : priceRaw && typeof priceRaw === 'object'
      ? [priceRaw]
      : [];
    for (const entry of items) {
      const unitPrice = parsePriceNumber(
        (entry as any)?.price ?? (entry as any)?.unit_price ?? (entry as any)?.amount
      );
      if (unitPrice > 0) hasPositivePrice = true;
      else if (unitPrice === 0) hasExplicitZeroPrice = true;
    }
  };

  if (raw?.price !== undefined) inspectPriceList(raw.price);
  if (raw?.pricing !== undefined) inspectPriceList(raw.pricing);

  for (const prop of properties) {
    const key = String(prop?.property_id || prop?.propertyId || '').trim().toLowerCase();
    const val = prop?.value;
    const valStr = String(val ?? '').trim().toLowerCase();

    if (key === 'beta' || key === 'experimental') {
      if (val === true || valStr === 'true') isExperimental = true;
    } else if (key === 'deprecated' || key === 'planned_deprecation_date') {
      if (val === true || (valStr && valStr !== 'false' && valStr !== 'none')) {
        isDeprecated = true;
      }
    } else if (key === 'lora') {
      if (val === true || valStr === 'true') isLoRA = true;
    } else if (key === 'price' || key === 'pricing') {
      inspectPriceList(val);
    } else if (key === 'terms' && valStr.includes('paid')) {
      hasPositivePrice = true;
    } else if (key === 'input_modalities' && valStr.includes('image') && capabilities.includes('text-to-image')) {
      if (!capabilities.includes('image-to-image')) {
        capabilities.push('image-to-image');
      }
    }
  }

  const rawStatus = String(raw?.status || '').trim().toLowerCase();
  if (
    rawStatus === 'deprecated' ||
    rawStatus === 'unavailable' ||
    rawStatus === 'disabled' ||
    rawStatus === 'retired'
  ) {
    isDeprecated = true;
  }

  if (capabilities.length === 0) {
    return null;
  }

  const primaryCapability = capabilities[0];
  const isVideo =
    primaryCapability === 'text-to-video' || primaryCapability === 'image-to-video';
  const isPaidModel = hasPositivePrice;
  const pricingLabel = isPaidModel
    ? 'Paid Cloudflare Plan (Disabled by default)'
    : hasExplicitZeroPrice
    ? 'Catalog Listed $0 (Daily ceiling enforced)'
    : 'Workers AI Tier (Daily ceiling enforced)';

  const schemaSpec = resolveKnownCloudflareImageSchema(canonicalId);
  const supportsDimensions = !isVideo && schemaSpec.supportsDimensions;
  const supportsNegativePrompt = !isVideo && schemaSpec.supportsNegativePrompt;

  return {
    id: canonicalId,
    name: canonicalId,
    provider: 'cloudflare',
    capability: primaryCapability,
    capabilities,
    taskName: taskName || primaryCapability,
    description:
      typeof raw?.description === 'string' && raw.description.trim()
        ? raw.description.trim().slice(0, 180)
        : `${taskName || primaryCapability} model on Cloudflare Workers AI`,
    isFree: !isPaidModel,
    isPaidBlockedByDefault: isPaidModel,
    pricingLabel,
    supportsNegativePrompt,
    supportsDimensions,
    inputEncoding: schemaSpec.encoding,
    allowedProperties: schemaSpec.allowedProperties,
    schemaSupported: isVideo || schemaSpec.allowedProperties.includes('prompt'),
    aspectRatios: supportsDimensions ? ['1:1', '16:9', '9:16', '4:3'] : ['1:1'],
    outputFormat: isVideo ? 'video/mp4' : 'image/png',
    isExperimental,
    isDeprecated,
    isLoRA,
  };
}

/**
 * Programmatically retrieves available models from the live Cloudflare Workers AI API
 * (`/ai/models/search`), handles HTTP 429 rate limiting, and returns ONLY verified,
 * compatible image and video generation models.
 *
 * SECURITY: Must only receive server-side credentials. Never read or store tokens in browser state.
 */
export async function fetchCloudflareModelCatalog(
  params: FetchCloudflareModelCatalogParams
): Promise<FetchCloudflareModelCatalogResult> {
  const startMs = Date.now();
  const accountId = cleanCred(params?.accountId);
  const apiToken = cleanCred(params?.apiToken);
  const allowPaid = Boolean(params?.allowPaid);
  const includeExperimental = Boolean(params?.includeExperimental);
  const requestedCaps = params?.capabilities;
  const fetchFn = params?.fetchImpl || fetch;
  const maxRetries = Math.min(3, Math.max(0, Number(params?.maxRetries ?? 2)));
  const timeoutMs = Math.min(20000, Math.max(2000, Number(params?.timeoutMs ?? 8000)));

  if (!accountId || !apiToken) {
    return {
      ok: false,
      models: [],
      textToImageModels: [],
      imageToImageModels: [],
      videoModels: [],
      totalScanned: 0,
      rateLimited: false,
      latencyMs: Date.now() - startMs,
      code: 'MISSING_CREDENTIALS',
      error: 'Cloudflare Account ID and API Token must be configured on the server.',
    };
  }

  // Prevent browser code from accidentally invoking Cloudflare directly with raw credentials
  if (typeof window !== 'undefined' && !params?.fetchImpl) {
    return {
      ok: false,
      models: [],
      textToImageModels: [],
      imageToImageModels: [],
      videoModels: [],
      totalScanned: 0,
      rateLimited: false,
      latencyMs: Date.now() - startMs,
      code: 'SERVER_SIDE_ONLY',
      error: 'Direct Cloudflare catalog requests must run on the server.',
    };
  }

  const rawItems: any[] = [];
  const maxPages = 5;
  let lastRetryAfterSeconds: number | undefined;

  for (let page = 1; page <= maxPages; page++) {
    const searchUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      accountId
    )}/ai/models/search?per_page=100&page=${page}&hide_experimental=${
      includeExperimental ? 'false' : 'true'
    }&include_deprecated=false`;

    let pageResponse: Response | null = null;
    let pageJson: any = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        pageResponse = await fetchFn(searchUrl, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
      } catch (err: any) {
        clearTimeout(timer);
        const isTimeout = err?.name === 'AbortError';
        return {
          ok: false,
          models: [],
          textToImageModels: [],
          imageToImageModels: [],
          videoModels: [],
          totalScanned: rawItems.length,
          rateLimited: false,
          latencyMs: Date.now() - startMs,
          code: isTimeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_ERROR',
          error: isTimeout
            ? 'Cloudflare model catalog lookup timed out.'
            : scrubCreds(err?.message || 'Unable to query Cloudflare catalog.', accountId, apiToken),
        };
      } finally {
        clearTimeout(timer);
      }

      if (pageResponse.status === 429) {
        const retryHeader = Number(pageResponse.headers?.get?.('Retry-After') || 1);
        lastRetryAfterSeconds = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 1;
        if (attempt < maxRetries) {
          const waitMs = Math.min(2000, Math.max(150, lastRetryAfterSeconds * 250 * (attempt + 1)));
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        return {
          ok: false,
          models: [],
          textToImageModels: [],
          imageToImageModels: [],
          videoModels: [],
          totalScanned: rawItems.length,
          rateLimited: true,
          retryAfterSeconds: lastRetryAfterSeconds,
          latencyMs: Date.now() - startMs,
          code: 'RATE_LIMITED',
          error: `Cloudflare catalog API rate-limited. Retry after ${lastRetryAfterSeconds}s.`,
        };
      }

      pageJson = await pageResponse.json().catch(() => null);
      break;
    }

    if (!pageResponse || !pageResponse.ok || pageJson?.success === false) {
      const firstErr = Array.isArray(pageJson?.errors) ? pageJson.errors[0] : null;
      const errCodeNum = Number(firstErr?.code || 0);
      const isAuth =
        pageResponse?.status === 401 ||
        pageResponse?.status === 403 ||
        errCodeNum === 10000 ||
        errCodeNum === 9109;
      return {
        ok: false,
        models: [],
        textToImageModels: [],
        imageToImageModels: [],
        videoModels: [],
        totalScanned: rawItems.length,
        rateLimited: false,
        latencyMs: Date.now() - startMs,
        code: isAuth ? 'INVALID_API_KEY' : 'PROVIDER_ERROR',
        error: scrubCreds(
          firstErr?.message || pageJson?.message || `Cloudflare API returned HTTP ${pageResponse?.status || 502}`,
          accountId,
          apiToken
        ),
      };
    }

    const pageResults = Array.isArray(pageJson?.result) ? pageJson.result : [];
    rawItems.push(...pageResults);

    const totalCount = Number(pageJson?.result_info?.total_count || 0);
    const perPage = Number(pageJson?.result_info?.per_page || 100);
    if (
      pageResults.length === 0 ||
      pageResults.length < perPage ||
      (totalCount > 0 && rawItems.length >= totalCount)
    ) {
      break;
    }
  }

  const verifiedModels: CloudflareVerifiedMediaModel[] = [];
  const seen = new Set<string>();

  for (const raw of rawItems) {
    const classified = classifyCloudflareMediaModel(raw);
    if (!classified) continue;
    if (seen.has(classified.id)) continue;
    if (classified.isDeprecated || classified.isLoRA) continue;
    if (!includeExperimental && classified.isExperimental) continue;
    if (classified.isPaidBlockedByDefault && !allowPaid) continue;
    if (
      requestedCaps &&
      requestedCaps.length > 0 &&
      !classified.capabilities.some((c) => requestedCaps.includes(c))
    ) {
      continue;
    }
    seen.add(classified.id);
    verifiedModels.push(classified);
  }

  verifiedModels.sort((a, b) => {
    if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  return {
    ok: true,
    models: verifiedModels,
    textToImageModels: verifiedModels.filter((m) => m.capabilities.includes('text-to-image')),
    imageToImageModels: verifiedModels.filter((m) => m.capabilities.includes('image-to-image')),
    videoModels: verifiedModels.filter(
      (m) => m.capabilities.includes('text-to-video') || m.capabilities.includes('image-to-video')
    ),
    totalScanned: rawItems.length,
    rateLimited: false,
    latencyMs: Date.now() - startMs,
  };
}
