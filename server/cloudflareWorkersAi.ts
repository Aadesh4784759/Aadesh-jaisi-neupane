import {
  AI_PROVIDER_METADATA,
  buildCloudflareModelPath,
  checkCloudflareModelCapability,
  classifyCloudflareModel,
  classifyProviderError,
  CloudflareCatalogModel,
  CloudflareDailyUsageSummary,
  sanitizeProviderSecretText,
} from '../src/utils/aiProviders';
import {
  CloudflareVerifiedMediaModel,
  fetchCloudflareModelCatalog,
  FetchCloudflareModelCatalogResult,
} from '../src/utils/cloudflareModels';
import {
  atomicReserveAndExecuteQuota,
  createInMemoryTransactionalQuotaStore,
  getDailyQuotaStatus,
  getUtcDateKey,
  resolveQuotaStore,
  setQuotaStoreForTests,
} from './aiQuotaService';

export interface CloudflareRuntimeConfig {
  accountId: string;
  apiToken: string;
  enabled: boolean;
  allowPaid: boolean;
  dailyRequestLimit: number;
  accountIdConfigured: boolean;
  apiTokenConfigured: boolean;
}

export interface CloudflareCatalogResult {
  ok: boolean;
  models: CloudflareCatalogModel[];
  compatibleModelsCount: number;
  paidModelsCount: number;
  latencyMs: number;
  error?: string;
  errorCode?: string;
  httpStatus?: number;
  source: 'live' | 'catalog';
}

export interface CloudflareCapabilityPreflightResult {
  model: CloudflareCatalogModel;
  modelPath: string;
  dailyUsage: CloudflareDailyUsageSummary;
}

export interface CloudflareOwnerDiagnosticResult {
  ok: boolean;
  provider: 'cloudflare';
  configured: {
    accountIdConfigured: boolean;
    apiTokenConfigured: boolean;
    enabled: boolean;
    allowPaid: boolean;
  };
  authVerified: boolean;
  catalogVerified: boolean;
  capabilityVerified: boolean;
  generationVerified: boolean;
  modelUsed: string;
  compatibleModelsCount: number;
  totalCatalogCount: number;
  dailyUsage: CloudflareDailyUsageSummary;
  latencyMs: number;
  replyPreview?: string;
  checks: Array<{
    step: 'credentials' | 'auth_and_catalog' | 'model_capability' | 'text_generation';
    ok: boolean;
    detail: string;
  }>;
  message: string;
  code?: string;
  error?: string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const CATALOG_SUCCESS_TTL_MS = 10 * 60 * 1000;
const CATALOG_ERROR_TTL_MS = 30 * 1000;
const DEFAULT_DAILY_CEILING = 100;
const MAX_CF_TOKENS_CEILING = 1024;

let cloudflareCatalogCache: {
  checkedAtMs: number;
  result: CloudflareCatalogResult;
  envFingerprint: string;
} | null = null;

let cloudflareMediaCatalogCache: {
  checkedAtMs: number;
  result: FetchCloudflareModelCatalogResult;
  envFingerprint: string;
} | null = null;

let lastKnownDailyUsageSnapshot: {
  dateUtc: string;
  used: number;
} = {
  dateUtc: getUtcDateKey(),
  used: 0,
};

function cleanEnvValue(raw?: string): string {
  return String(raw || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

export function getCloudflareConfig(
  env: Record<string, string | undefined> = process.env
): CloudflareRuntimeConfig {
  const accountId = cleanEnvValue(env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = cleanEnvValue(env.CLOUDFLARE_API_TOKEN);
  const enabledRaw = cleanEnvValue(env.CLOUDFLARE_ENABLED);
  const allowPaidRaw = cleanEnvValue(env.CLOUDFLARE_ALLOW_PAID);
  const limitRaw = Number(cleanEnvValue(env.CLOUDFLARE_DAILY_REQUEST_LIMIT));

  const enabled = enabledRaw.toLowerCase() !== 'false';
  const allowPaid = allowPaidRaw.toLowerCase() === 'true';
  const dailyRequestLimit =
    Number.isFinite(limitRaw) && limitRaw >= 1
      ? Math.min(10000, Math.floor(limitRaw))
      : DEFAULT_DAILY_CEILING;

  return {
    accountId,
    apiToken,
    enabled,
    allowPaid,
    dailyRequestLimit,
    accountIdConfigured: Boolean(accountId),
    apiTokenConfigured: Boolean(apiToken),
  };
}

export function isCloudflareConfiguredAndEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const cfg = getCloudflareConfig(env);
  return cfg.enabled && cfg.accountIdConfigured && cfg.apiTokenConfigured;
}

export function sanitizeCloudflareText(
  raw: unknown,
  env: Record<string, string | undefined> = process.env
): string {
  let text = sanitizeProviderSecretText(raw);
  const cfg = getCloudflareConfig(env);
  if (cfg.apiToken && cfg.apiToken.length >= 6) {
    text = text.split(cfg.apiToken).join('[REDACTED_CLOUDFLARE_TOKEN]');
  }
  if (cfg.accountId && cfg.accountId.length >= 8) {
    text = text.split(cfg.accountId).join('[REDACTED_CLOUDFLARE_ACCOUNT]');
  }
  return text.replace(/authorization\s*[:=]\s*["']?[^\s"',}]+/gi, 'Authorization: [REDACTED]');
}

export function getCloudflareDailyUsage(
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now()
): CloudflareDailyUsageSummary {
  const cfg = getCloudflareConfig(env);
  const today = getUtcDateKey(nowMs);
  if (lastKnownDailyUsageSnapshot.dateUtc !== today) {
    lastKnownDailyUsageSnapshot = { dateUtc: today, used: 0 };
  }
  return {
    dateUtc: lastKnownDailyUsageSnapshot.dateUtc,
    used: lastKnownDailyUsageSnapshot.used,
    limit: cfg.dailyRequestLimit,
    remaining: Math.max(0, cfg.dailyRequestLimit - lastKnownDailyUsageSnapshot.used),
  };
}

export async function getCloudflareDailyUsageAsync(
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now()
): Promise<CloudflareDailyUsageSummary> {
  const cfg = getCloudflareConfig(env);
  const today = getUtcDateKey(nowMs);
  try {
    const status = await getDailyQuotaStatus({
      scope: 'cloudflare_global',
      limit: cfg.dailyRequestLimit,
      dateUtc: today,
    });
    lastKnownDailyUsageSnapshot = { dateUtc: status.dateUtc, used: status.used };
    return {
      dateUtc: status.dateUtc,
      used: status.used,
      limit: status.limit,
      remaining: status.remaining,
    };
  } catch {
    return getCloudflareDailyUsage(env, nowMs);
  }
}

async function consumeCloudflareDailySlotAsync(
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now()
): Promise<CloudflareDailyUsageSummary> {
  const cfg = getCloudflareConfig(env);
  const today = getUtcDateKey(nowMs);
  const store = resolveQuotaStore();
  const quotaId = `cloudflare_global_${today}`;
  const res = await store.reserveSlot({
    quotaId,
    scope: 'cloudflare_global',
    dateUtc: today,
    limit: cfg.dailyRequestLimit,
  });
  lastKnownDailyUsageSnapshot = { dateUtc: today, used: res.used };
  return {
    dateUtc: today,
    used: res.used,
    limit: res.limit,
    remaining: Math.max(0, res.limit - res.used),
  };
}

export function resetCloudflareAdapterStateForTests(): void {
  cloudflareCatalogCache = null;
  cloudflareMediaCatalogCache = null;
  setQuotaStoreForTests(createInMemoryTransactionalQuotaStore());
  lastKnownDailyUsageSnapshot = {
    dateUtc: getUtcDateKey(),
    used: 0,
  };
}

export function buildCloudflareSearchUrl(accountId: string, page: number = 1): string {
  const safeAccount = encodeURIComponent(accountId);
  const safePage = Math.max(1, Math.floor(page));
  return `https://api.cloudflare.com/client/v4/accounts/${safeAccount}/ai/models/search?per_page=100&page=${safePage}&hide_experimental=true&include_deprecated=false`;
}

export function buildCloudflareRunUrl(accountId: string, modelId: string): string {
  const safeAccount = encodeURIComponent(accountId);
  const modelPath = buildCloudflareModelPath(modelId);
  return `https://api.cloudflare.com/client/v4/accounts/${safeAccount}/ai/run/${modelPath}`;
}

function createTerminalCloudflareError(params: {
  message: string;
  httpStatus: number;
  code: string;
}): Error {
  const err: any = new Error(params.message);
  err.status = params.httpStatus;
  err.code = params.code;
  err.providerCode = params.code;
  err.retryable = false;
  return err;
}

function extractCloudflareApiError(
  status: number,
  bodyJson: any,
  env: Record<string, string | undefined>
): { httpStatus: number; code: string; message: string } {
  const errorsArr: Array<{ code?: number; message?: string }> = Array.isArray(bodyJson?.errors)
    ? bodyJson.errors
    : [];
  const firstCode = Number(errorsArr[0]?.code || 0);
  const rawMessageParts = errorsArr
    .map((e) => (e?.code ? `Cloudflare code ${e.code}: ${e.message || ''}` : e?.message || ''))
    .filter(Boolean);
  const combinedRaw = sanitizeCloudflareText(
    rawMessageParts.join(' | ') || bodyJson?.message || `Cloudflare API HTTP ${status}`,
    env
  );

  // Cloudflare auth/permission codes: 10000 (Authentication error), 9109 (Unauthorized / invalid token)
  if (firstCode === 10000 || firstCode === 9109) {
    return classifyProviderError('cloudflare', 401, combinedRaw);
  }
  if (status === 402 || /paid|billing|payment required|exceeded.*free/i.test(combinedRaw)) {
    return classifyProviderError('cloudflare', 402, combinedRaw);
  }
  return classifyProviderError('cloudflare', status, combinedRaw);
}

export async function fetchCloudflareCatalogCached(options?: {
  forceRefresh?: boolean;
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}): Promise<CloudflareCatalogResult> {
  const env = options?.env || process.env;
  const fetchFn: FetchLike = options?.fetchImpl || fetch;
  const cfg = getCloudflareConfig(env);
  const now = Date.now();
  const fingerprint = `${cfg.enabled}:${cfg.accountId ? '1' : '0'}:${cfg.apiToken ? cfg.apiToken.slice(-4) : ''}`;

  if (!cfg.enabled) {
    return {
      ok: false,
      models: [],
      compatibleModelsCount: 0,
      paidModelsCount: 0,
      latencyMs: 0,
      error: 'Cloudflare Workers AI is disabled via CLOUDFLARE_ENABLED=false.',
      errorCode: 'PROVIDER_DISABLED',
      httpStatus: 400,
      source: 'catalog',
    };
  }

  if (!cfg.accountIdConfigured || !cfg.apiTokenConfigured) {
    return {
      ok: false,
      models: [],
      compatibleModelsCount: 0,
      paidModelsCount: 0,
      latencyMs: 0,
      error:
        'Cloudflare credentials missing: configure CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server.',
      errorCode: 'MISSING_CREDENTIALS',
      httpStatus: 400,
      source: 'catalog',
    };
  }

  if (
    !options?.forceRefresh &&
    cloudflareCatalogCache &&
    cloudflareCatalogCache.envFingerprint === fingerprint &&
    now - cloudflareCatalogCache.checkedAtMs <
      (cloudflareCatalogCache.result.ok ? CATALOG_SUCCESS_TTL_MS : CATALOG_ERROR_TTL_MS)
  ) {
    return cloudflareCatalogCache.result;
  }

  const startMs = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 6000);

  try {
    const rawItems: any[] = [];
    const maxPages = 5;

    for (let page = 1; page <= maxPages; page++) {
      const res = await fetchFn(buildCloudflareSearchUrl(cfg.accountId, page), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cfg.apiToken}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      const bodyJson = await res.json().catch(() => null);
      if (!res.ok || bodyJson?.success === false) {
        const classified = extractCloudflareApiError(res.status || 502, bodyJson, env);
        const failResult: CloudflareCatalogResult = {
          ok: false,
          models: [],
          compatibleModelsCount: 0,
          paidModelsCount: 0,
          latencyMs: Date.now() - startMs,
          error: classified.message,
          errorCode: classified.code,
          httpStatus: classified.httpStatus,
          source: 'catalog',
        };
        cloudflareCatalogCache = {
          checkedAtMs: Date.now(),
          result: failResult,
          envFingerprint: fingerprint,
        };
        return failResult;
      }

      const pageResults = Array.isArray(bodyJson?.result) ? bodyJson.result : [];
      rawItems.push(...pageResults);

      const totalCount = Number(bodyJson?.result_info?.total_count || 0);
      const perPage = Number(bodyJson?.result_info?.per_page || 100);
      if (pageResults.length === 0 || pageResults.length < perPage || (totalCount > 0 && rawItems.length >= totalCount)) {
        break;
      }
    }

    const classifiedList: CloudflareCatalogModel[] = [];
    const seenIds = new Set<string>();
    for (const raw of rawItems) {
      const model = classifyCloudflareModel(raw);
      if (!model || seenIds.has(model.id)) continue;
      seenIds.add(model.id);
      // Keep Text Generation models for UI/capability selection, filtering out non-text tasks unless needed cleanly
      if (model.isTextGeneration && !model.isDeprecated && !model.isLoRA) {
        classifiedList.push(model);
      }
    }

    // Sort free/unpriced eligible models ahead of paid models, deterministic alphabetical fallback
    classifiedList.sort((a, b) => {
      if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
      return a.id.localeCompare(b.id);
    });

    const compatibleModelsCount = classifiedList.filter(
      (m) => checkCloudflareModelCapability(m, { allowPaid: cfg.allowPaid }).compatible
    ).length;
    const paidModelsCount = classifiedList.filter((m) => !m.isFree).length;

    const okResult: CloudflareCatalogResult = {
      ok: true,
      models: classifiedList,
      compatibleModelsCount,
      paidModelsCount,
      latencyMs: Date.now() - startMs,
      source: 'live',
    };
    cloudflareCatalogCache = {
      checkedAtMs: Date.now(),
      result: okResult,
      envFingerprint: fingerprint,
    };
    return okResult;
  } catch (err: any) {
    const latencyMs = Date.now() - startMs;
    const isTimeout = err?.name === 'AbortError';
    const message = isTimeout
      ? 'Cloudflare Workers AI catalog lookup timed out.'
      : sanitizeCloudflareText(err?.message || 'Unable to reach Cloudflare Workers AI catalog.', env);
    const failResult: CloudflareCatalogResult = {
      ok: false,
      models: [],
      compatibleModelsCount: 0,
      paidModelsCount: 0,
      latencyMs,
      error: message,
      errorCode: isTimeout ? 'PROVIDER_TIMEOUT' : 'PROVIDER_ERROR',
      httpStatus: isTimeout ? 504 : 502,
      source: 'catalog',
    };
    cloudflareCatalogCache = {
      checkedAtMs: Date.now(),
      result: failResult,
      envFingerprint: fingerprint,
    };
    return failResult;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveAndCheckCloudflareModel(params?: {
  requestedModel?: string;
  requiresVision?: boolean;
  forceCatalogRefresh?: boolean;
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
}): Promise<CloudflareCapabilityPreflightResult> {
  const env = params?.env || process.env;
  const cfg = getCloudflareConfig(env);

  if (!cfg.enabled) {
    throw createTerminalCloudflareError({
      message: 'Cloudflare Workers AI is currently disabled via CLOUDFLARE_ENABLED=false.',
      httpStatus: 400,
      code: 'PROVIDER_DISABLED',
    });
  }
  if (!cfg.accountIdConfigured || !cfg.apiTokenConfigured) {
    throw createTerminalCloudflareError({
      message:
        'Cloudflare Workers AI credentials are missing on the server (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN).',
      httpStatus: 400,
      code: 'MISSING_CREDENTIALS',
    });
  }

  const dailyUsage = await getCloudflareDailyUsageAsync(env);
  if (dailyUsage.remaining <= 0) {
    const quotaErr: any = new Error(
      `Cloudflare Workers AI application daily limit reached (${dailyUsage.used}/${dailyUsage.limit} UTC requests).`
    );
    quotaErr.status = 429;
    quotaErr.code = 'DAILY_CEILING_REACHED';
    quotaErr.providerCode = 'DAILY_CEILING_REACHED';
    throw quotaErr;
  }

  const catalog = await fetchCloudflareCatalogCached({
    forceRefresh: params?.forceCatalogRefresh,
    fetchImpl: params?.fetchImpl,
    env,
  });

  if (!catalog.ok) {
    const err: any = new Error(catalog.error || 'Failed to verify Cloudflare live model catalog.');
    err.status = catalog.httpStatus || 502;
    err.code = catalog.errorCode || 'PROVIDER_ERROR';
    err.providerCode = catalog.errorCode || 'PROVIDER_ERROR';
    throw err;
  }

  const requested = typeof params?.requestedModel === 'string' ? params.requestedModel.trim() : '';
  let candidate: CloudflareCatalogModel | undefined;

  if (requested) {
    candidate = catalog.models.find((m) => m.id === requested);
    if (!candidate) {
      throw createTerminalCloudflareError({
        message: `Requested Cloudflare model "${requested}" is not available or not a compatible Text Generation model in this account's live catalog.`,
        httpStatus: 400,
        code: 'MODEL_UNAVAILABLE',
      });
    }
  } else {
    candidate = catalog.models.find(
      (m) =>
        checkCloudflareModelCapability(m, {
          requiresVision: Boolean(params?.requiresVision),
          allowPaid: cfg.allowPaid,
        }).compatible
    );
    if (!candidate) {
      throw createTerminalCloudflareError({
        message: params?.requiresVision
          ? 'No compatible vision-capable Text Generation model is available in the live Cloudflare catalog.'
          : 'No eligible free/non-paid Text Generation model is currently available in the live Cloudflare catalog.',
        httpStatus: 400,
        code: 'MODEL_UNAVAILABLE',
      });
    }
  }

  const capability = checkCloudflareModelCapability(candidate, {
    requiresVision: Boolean(params?.requiresVision),
    allowPaid: cfg.allowPaid,
  });

  if (!capability.compatible) {
    throw createTerminalCloudflareError({
      message: capability.reason || `Cloudflare model ${candidate.id} failed capability compatibility verification.`,
      httpStatus: capability.code === 'PAID_MODEL_DISABLED' ? 402 : 400,
      code: capability.code || 'MODEL_INCOMPATIBLE',
    });
  }

  const modelPath = buildCloudflareModelPath(candidate.id);
  return {
    model: candidate,
    modelPath,
    dailyUsage,
  };
}

export async function callCloudflareChatCompletion(params: {
  requestedModel?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  requiresVision?: boolean;
  timeoutMs?: number;
  forceCatalogRefresh?: boolean;
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
}): Promise<{ text: string; modelUsed: string; dailyUsage: CloudflareDailyUsageSummary }> {
  const env = params.env || process.env;
  const fetchFn: FetchLike = params.fetchImpl || fetch;
  const cfg = getCloudflareConfig(env);

  // Mandatory live capability & daily ceiling verification BEFORE generation
  const preflight = await resolveAndCheckCloudflareModel({
    requestedModel: params.requestedModel,
    requiresVision: params.requiresVision,
    forceCatalogRefresh: params.forceCatalogRefresh,
    fetchImpl: fetchFn,
    env,
  });

  const dailyUsage = await consumeCloudflareDailySlotAsync(env);
  const runUrl = buildCloudflareRunUrl(cfg.accountId, preflight.model.id);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 24000);

  try {
    const safeMaxTokens = Math.max(1, Math.min(MAX_CF_TOKENS_CEILING, Math.floor(params.maxTokens ?? 768)));
    const res = await fetchFn(runUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        messages: params.messages,
        max_tokens: safeMaxTokens,
        temperature: params.temperature ?? 0.5,
        stream: false,
      }),
      signal: controller.signal,
    });

    const bodyJson = await res.json().catch(() => null);
    if (!res.ok || bodyJson?.success === false) {
      const classified = extractCloudflareApiError(res.status || 502, bodyJson, env);
      const err: any = new Error(classified.message);
      err.status = classified.httpStatus;
      err.code = classified.code;
      err.providerCode = classified.code;
      err.retryable = classified.httpStatus === 429 || classified.httpStatus === 503 || classified.httpStatus === 504;
      throw err;
    }

    const resultObj = bodyJson?.result;
    const text =
      typeof resultObj?.response === 'string'
        ? resultObj.response
        : typeof resultObj?.choices?.[0]?.message?.content === 'string'
        ? resultObj.choices[0].message.content
        : '';

    if (!text.trim()) {
      throw new Error(`${AI_PROVIDER_METADATA.cloudflare.name} returned an empty response.`);
    }

    return {
      text,
      modelUsed: preflight.model.id,
      dailyUsage,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error('Cloudflare Workers AI request timed out. Please retry.');
      timeoutErr.status = 504;
      timeoutErr.code = 'PROVIDER_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function streamCloudflareChatCompletion(params: {
  requestedModel?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  requiresVision?: boolean;
  timeoutMs?: number;
  onChunk: (chunk: string) => void;
  isAborted: () => boolean;
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
}): Promise<{ modelUsed: string; totalChars: number; dailyUsage: CloudflareDailyUsageSummary }> {
  const env = params.env || process.env;
  const fetchFn: FetchLike = params.fetchImpl || fetch;
  const cfg = getCloudflareConfig(env);

  const preflight = await resolveAndCheckCloudflareModel({
    requestedModel: params.requestedModel,
    requiresVision: params.requiresVision,
    fetchImpl: fetchFn,
    env,
  });

  const dailyUsage = await consumeCloudflareDailySlotAsync(env);
  const runUrl = buildCloudflareRunUrl(cfg.accountId, preflight.model.id);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 45000);

  try {
    const safeMaxTokens = Math.max(1, Math.min(MAX_CF_TOKENS_CEILING, Math.floor(params.maxTokens ?? 768)));
    const res = await fetchFn(runUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify({
        messages: params.messages,
        max_tokens: safeMaxTokens,
        temperature: params.temperature ?? 0.5,
        stream: true,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const bodyJson = await res.json().catch(() => null);
      const classified = extractCloudflareApiError(res.status || 502, bodyJson, env);
      const err: any = new Error(classified.message);
      err.status = classified.httpStatus;
      err.code = classified.code;
      err.providerCode = classified.code;
      throw err;
    }

    const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
    // Handle models returning buffered JSON cleanly instead of text/event-stream
    if (contentType.includes('application/json') || !res.body) {
      const bodyJson = await res.json().catch(() => null);
      if (bodyJson?.success === false) {
        const classified = extractCloudflareApiError(400, bodyJson, env);
        const err: any = new Error(classified.message);
        err.status = classified.httpStatus;
        err.code = classified.code;
        err.providerCode = classified.code;
        throw err;
      }
      const singleText =
        typeof bodyJson?.result?.response === 'string'
          ? bodyJson.result.response
          : typeof bodyJson?.result?.choices?.[0]?.message?.content === 'string'
          ? bodyJson.result.choices[0].message.content
          : '';
      if (!singleText.trim()) {
        throw new Error(`${AI_PROVIDER_METADATA.cloudflare.name} returned an empty response.`);
      }
      if (!params.isAborted()) {
        params.onChunk(singleText);
      }
      return { modelUsed: preflight.model.id, totalChars: singleText.length, dailyUsage };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let totalChars = 0;

    const processLine = (rawLine: string): boolean => {
      const line = rawLine.trim();
      if (!line || line.startsWith(':') || !line.startsWith('data:')) return false;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return true;
      try {
        const parsed = JSON.parse(payload);
        if (parsed?.error || parsed?.success === false) {
          const classified = extractCloudflareApiError(502, parsed, env);
          const streamErr: any = new Error(classified.message);
          streamErr.status = classified.httpStatus;
          streamErr.code = classified.code;
          streamErr.providerCode = classified.code;
          throw streamErr;
        }
        const delta =
          typeof parsed?.response === 'string'
            ? parsed.response
            : typeof parsed?.choices?.[0]?.delta?.content === 'string'
            ? parsed.choices[0].delta.content
            : '';
        if (delta) {
          totalChars += delta.length;
          params.onChunk(delta);
        }
      } catch (parseErr: any) {
        if (parseErr?.status) throw parseErr;
      }
      return false;
    };

    while (!params.isAborted()) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const finished = processLine(line);
        if (finished) {
          return { modelUsed: preflight.model.id, totalChars, dailyUsage };
        }
      }
    }

    if (buffer.trim() && !params.isAborted()) {
      for (const line of buffer.split('\n')) {
        processLine(line);
      }
    }

    return { modelUsed: preflight.model.id, totalChars, dailyUsage };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error('Cloudflare Workers AI stream timed out. Please retry.');
      timeoutErr.status = 504;
      timeoutErr.code = 'PROVIDER_TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function runOwnerCloudflareDiagnosticTest(options?: {
  requestedModel?: string;
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
}): Promise<CloudflareOwnerDiagnosticResult> {
  const startMs = Date.now();
  const env = options?.env || process.env;
  const fetchFn: FetchLike = options?.fetchImpl || fetch;
  const cfg = getCloudflareConfig(env);
  const dailyUsage = getCloudflareDailyUsage(env);
  const checks: CloudflareOwnerDiagnosticResult['checks'] = [];

  const configuredSummary = {
    accountIdConfigured: cfg.accountIdConfigured,
    apiTokenConfigured: cfg.apiTokenConfigured,
    enabled: cfg.enabled,
    allowPaid: cfg.allowPaid,
  };

  if (!cfg.enabled || !cfg.accountIdConfigured || !cfg.apiTokenConfigured) {
    const detail = !cfg.enabled
      ? 'Cloudflare Workers AI is disabled via CLOUDFLARE_ENABLED=false.'
      : 'Missing CLOUDFLARE_ACCOUNT_ID and/or CLOUDFLARE_API_TOKEN on the server.';
    checks.push({ step: 'credentials', ok: false, detail });
    return {
      ok: false,
      provider: 'cloudflare',
      configured: configuredSummary,
      authVerified: false,
      catalogVerified: false,
      capabilityVerified: false,
      generationVerified: false,
      modelUsed: '',
      compatibleModelsCount: 0,
      totalCatalogCount: 0,
      dailyUsage,
      latencyMs: Date.now() - startMs,
      checks,
      code: !cfg.enabled ? 'PROVIDER_DISABLED' : 'MISSING_CREDENTIALS',
      error: detail,
      message: detail,
    };
  }

  checks.push({
    step: 'credentials',
    ok: true,
    detail: 'Server-side CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are present.',
  });

  const catalog = await fetchCloudflareCatalogCached({
    forceRefresh: true,
    fetchImpl: fetchFn,
    env,
  });

  if (!catalog.ok) {
    const detail = sanitizeCloudflareText(catalog.error || 'Authentication or model catalog check failed.', env);
    checks.push({ step: 'auth_and_catalog', ok: false, detail });
    return {
      ok: false,
      provider: 'cloudflare',
      configured: configuredSummary,
      authVerified: false,
      catalogVerified: false,
      capabilityVerified: false,
      generationVerified: false,
      modelUsed: '',
      compatibleModelsCount: 0,
      totalCatalogCount: 0,
      dailyUsage,
      latencyMs: Date.now() - startMs,
      checks,
      code: catalog.errorCode || 'PROVIDER_ERROR',
      error: detail,
      message: detail,
    };
  }

  checks.push({
    step: 'auth_and_catalog',
    ok: true,
    detail: `Authenticated cleanly and found ${catalog.compatibleModelsCount} compatible Text Generation model(s) in live catalog.`,
  });

  let preflight: CloudflareCapabilityPreflightResult;
  try {
    preflight = await resolveAndCheckCloudflareModel({
      requestedModel: options?.requestedModel,
      requiresVision: false,
      forceCatalogRefresh: false,
      fetchImpl: fetchFn,
      env,
    });
  } catch (capErr: any) {
    const detail = sanitizeCloudflareText(capErr?.message || 'Capability verification failed.', env);
    checks.push({ step: 'model_capability', ok: false, detail });
    return {
      ok: false,
      provider: 'cloudflare',
      configured: configuredSummary,
      authVerified: true,
      catalogVerified: true,
      capabilityVerified: false,
      generationVerified: false,
      modelUsed: options?.requestedModel || '',
      compatibleModelsCount: catalog.compatibleModelsCount,
      totalCatalogCount: catalog.models.length,
      dailyUsage,
      latencyMs: Date.now() - startMs,
      checks,
      code: capErr?.code || 'MODEL_INCOMPATIBLE',
      error: detail,
      message: detail,
    };
  }

  checks.push({
    step: 'model_capability',
    ok: true,
    detail: `Model ${preflight.model.id} verified compatible (${preflight.model.taskName || 'Text Generation'}, ${preflight.model.pricingLabel}).`,
  });

  try {
    const gen = await callCloudflareChatCompletion({
      requestedModel: preflight.model.id,
      messages: [
        { role: 'system', content: 'Respond concisely.' },
        { role: 'user', content: 'Reply with only the single word: OK' },
      ],
      temperature: 0,
      maxTokens: 16,
      timeoutMs: 14000,
      fetchImpl: fetchFn,
      env,
    });

    const latencyMs = Date.now() - startMs;
    const replyPreview = gen.text.trim().slice(0, 80);
    checks.push({
      step: 'text_generation',
      ok: true,
      detail: `Lightweight generation succeeded in ${latencyMs} ms.`,
    });

    return {
      ok: true,
      provider: 'cloudflare',
      configured: configuredSummary,
      authVerified: true,
      catalogVerified: true,
      capabilityVerified: true,
      generationVerified: true,
      modelUsed: gen.modelUsed,
      compatibleModelsCount: catalog.compatibleModelsCount,
      totalCatalogCount: catalog.models.length,
      dailyUsage: gen.dailyUsage,
      latencyMs,
      replyPreview,
      checks,
      message: `Cloudflare Workers AI verified on ${gen.modelUsed} (${latencyMs} ms).`,
    };
  } catch (genErr: any) {
    const detail = sanitizeCloudflareText(genErr?.message || 'Cloudflare generation test failed.', env);
    checks.push({ step: 'text_generation', ok: false, detail });
    return {
      ok: false,
      provider: 'cloudflare',
      configured: configuredSummary,
      authVerified: true,
      catalogVerified: true,
      capabilityVerified: true,
      generationVerified: false,
      modelUsed: preflight.model.id,
      compatibleModelsCount: catalog.compatibleModelsCount,
      totalCatalogCount: catalog.models.length,
      dailyUsage: await getCloudflareDailyUsageAsync(env),
      latencyMs: Date.now() - startMs,
      checks,
      code: genErr?.code || genErr?.providerCode || 'PROVIDER_ERROR',
      error: detail,
      message: detail,
    };
  }
}

export async function fetchCloudflareImageCatalogCached(options?: {
  forceRefresh?: boolean;
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
}): Promise<FetchCloudflareModelCatalogResult> {
  const env = options?.env || process.env;
  const cfg = getCloudflareConfig(env);
  const now = Date.now();
  const fingerprint = `${cfg.enabled}:${cfg.allowPaid}:${cfg.accountId ? '1' : '0'}:${cfg.apiToken ? cfg.apiToken.slice(-4) : ''}`;

  if (!cfg.enabled) {
    return {
      ok: false,
      models: [],
      textToImageModels: [],
      imageToImageModels: [],
      videoModels: [],
      totalScanned: 0,
      rateLimited: false,
      latencyMs: 0,
      code: 'PROVIDER_DISABLED',
      error: 'Cloudflare Workers AI is disabled via CLOUDFLARE_ENABLED=false.',
    };
  }

  if (!cfg.accountIdConfigured || !cfg.apiTokenConfigured) {
    return {
      ok: false,
      models: [],
      textToImageModels: [],
      imageToImageModels: [],
      videoModels: [],
      totalScanned: 0,
      rateLimited: false,
      latencyMs: 0,
      code: 'MISSING_CREDENTIALS',
      error: 'Cloudflare credentials (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN) are not configured on the server.',
    };
  }

  if (
    !options?.forceRefresh &&
    cloudflareMediaCatalogCache &&
    cloudflareMediaCatalogCache.envFingerprint === fingerprint &&
    now - cloudflareMediaCatalogCache.checkedAtMs <
      (cloudflareMediaCatalogCache.result.ok ? CATALOG_SUCCESS_TTL_MS : CATALOG_ERROR_TTL_MS)
  ) {
    return cloudflareMediaCatalogCache.result;
  }

  const result = await fetchCloudflareModelCatalog({
    accountId: cfg.accountId,
    apiToken: cfg.apiToken,
    allowPaid: cfg.allowPaid,
    fetchImpl: options?.fetchImpl,
  });

  cloudflareMediaCatalogCache = {
    checkedAtMs: Date.now(),
    result,
    envFingerprint: fingerprint,
  };
  return result;
}

const CLOUDFLARE_ASPECT_DIMENSIONS: Record<string, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '16:9': { width: 1024, height: 576 },
  '9:16': { width: 576, height: 1024 },
  '4:3': { width: 1024, height: 768 },
  '3:4': { width: 768, height: 1024 },
};

export async function callCloudflareImageGeneration(params: {
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  mode?: 'generate' | 'edit';
  referenceImageData?: string;
  requestedModel?: string;
  fetchImpl?: FetchLike;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}): Promise<{
  ok: true;
  imageDataUrl: string;
  mimeType: string;
  modelUsed: string;
  aspectRatio: string;
  dailyUsage: CloudflareDailyUsageSummary;
}> {
  const env = params.env || process.env;
  const fetchFn: FetchLike = params.fetchImpl || fetch;
  const cfg = getCloudflareConfig(env);

  if (!cfg.enabled) {
    throw createTerminalCloudflareError({
      message: 'Cloudflare Workers AI is disabled on the server.',
      httpStatus: 400,
      code: 'PROVIDER_DISABLED',
    });
  }
  if (!cfg.accountIdConfigured || !cfg.apiTokenConfigured) {
    throw createTerminalCloudflareError({
      message: 'Cloudflare Workers AI credentials are missing on the server.',
      httpStatus: 400,
      code: 'MISSING_CREDENTIALS',
    });
  }

  const mode = params.mode === 'edit' ? 'edit' : 'generate';
  const requiredCap = mode === 'edit' ? 'image-to-image' : 'text-to-image';

  const mediaCatalog = await fetchCloudflareImageCatalogCached({ fetchImpl: fetchFn, env });
  if (!mediaCatalog.ok) {
    throw createTerminalCloudflareError({
      message: mediaCatalog.error || 'Unable to verify Cloudflare image models in live catalog.',
      httpStatus: mediaCatalog.rateLimited ? 429 : 503,
      code: mediaCatalog.code || 'PROVIDER_ERROR',
    });
  }

  const pool: CloudflareVerifiedMediaModel[] =
    requiredCap === 'image-to-image'
      ? mediaCatalog.imageToImageModels
      : mediaCatalog.textToImageModels;

  if (pool.length === 0) {
    throw createTerminalCloudflareError({
      message:
        mode === 'edit'
          ? 'No free/verified Cloudflare image-editing (image-to-image) model is available in the live account catalog.'
          : 'No free/verified Cloudflare text-to-image model is available in the live account catalog.',
      httpStatus: 400,
      code: 'MODEL_UNAVAILABLE',
    });
  }

  const reqId = String(params.requestedModel || '').trim();
  const chosen = reqId ? pool.find((m) => m.id === reqId) : pool[0];
  if (!chosen) {
    throw createTerminalCloudflareError({
      message: `Requested Cloudflare image model "${reqId}" is unavailable or does not support ${requiredCap}.`,
      httpStatus: 400,
      code: 'MODEL_UNAVAILABLE',
    });
  }
  if (chosen.isPaidBlockedByDefault && !cfg.allowPaid) {
    throw createTerminalCloudflareError({
      message: `Cloudflare model ${chosen.id} requires a paid plan and is blocked by default policy.`,
      httpStatus: 402,
      code: 'PAID_MODEL_DISABLED',
    });
  }

  const safeAspect = CLOUDFLARE_ASPECT_DIMENSIONS[String(params.aspectRatio || '1:1')]
    ? String(params.aspectRatio || '1:1')
    : '1:1';
  const dims = CLOUDFLARE_ASPECT_DIMENSIONS[safeAspect];
  const runUrl = buildCloudflareRunUrl(cfg.accountId, chosen.id);

  const payload: Record<string, unknown> = {
    prompt: String(params.prompt || '').trim().slice(0, 1500),
  };
  if (chosen.supportsDimensions) {
    payload.width = dims.width;
    payload.height = dims.height;
  }
  if (chosen.supportsNegativePrompt && params.negativePrompt?.trim()) {
    payload.negative_prompt = params.negativePrompt.trim().slice(0, 500);
  }
  if (mode === 'edit') {
    if (!params.referenceImageData) {
      throw createTerminalCloudflareError({
        message: 'A reference image is required for image-to-image editing.',
        httpStatus: 400,
        code: 'INVALID_REQUEST',
      });
    }
    const cleanB64 = params.referenceImageData.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    payload.image_b64 = cleanB64;
    payload.image = Array.from(Buffer.from(cleanB64, 'base64'));
  }

  const execRes = await atomicReserveAndExecuteQuota(
    {
      scope: 'cloudflare_global',
      limit: cfg.dailyRequestLimit,
      releaseOnFailure: true,
    },
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 45000);
      try {
        const res = await fetchFn(runUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiToken}`,
            'Content-Type': 'application/json',
            Accept: 'image/png, image/jpeg, image/webp, application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
        if (!res.ok) {
          const errJson = contentType.includes('application/json')
            ? await res.json().catch(() => null)
            : null;
          const classified = extractCloudflareApiError(res.status || 502, errJson, env);
          const err: any = new Error(classified.message);
          err.status = classified.httpStatus;
          err.code = classified.code;
          throw err;
        }

        if (contentType.startsWith('image/')) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 64) {
            throw new Error('Cloudflare Workers AI returned empty image bytes.');
          }
          const mimeType = contentType.split(';')[0] || 'image/png';
          return {
            mimeType,
            imageDataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
          };
        }

        const bodyJson = await res.json().catch(() => null);
        if (bodyJson?.success === false) {
          const classified = extractCloudflareApiError(400, bodyJson, env);
          const err: any = new Error(classified.message);
          err.status = classified.httpStatus;
          err.code = classified.code;
          throw err;
        }

        const b64 =
          typeof bodyJson?.result?.image === 'string'
            ? bodyJson.result.image
            : typeof bodyJson?.image === 'string'
            ? bodyJson.image
            : '';
        if (!b64) {
          throw new Error('Cloudflare Workers AI did not return valid image output.');
        }
        const imageDataUrl = b64.startsWith('data:image/')
          ? b64
          : `data:image/png;base64,${b64}`;
        return {
          mimeType: 'image/png',
          imageDataUrl,
        };
      } finally {
        clearTimeout(timer);
      }
    }
  );

  return {
    ok: true,
    imageDataUrl: execRes.result.imageDataUrl,
    mimeType: execRes.result.mimeType,
    modelUsed: chosen.id,
    aspectRatio: safeAspect,
    dailyUsage: {
      dateUtc: execRes.usage.dateUtc,
      used: execRes.usage.used,
      limit: execRes.usage.limit,
      remaining: execRes.usage.remaining,
    },
  };
}
