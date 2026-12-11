import express, { NextFunction, Request, Response } from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import mammoth from 'mammoth';
import {
  AI_PROVIDER_FAILOVER_PRIORITY,
  AI_PROVIDER_METADATA,
  AIModelOption,
  AIProviderId,
  AIProviderStatusInfo,
  classifyOpenRouterModel,
  classifyProviderError,
  ConnectionHistoryEntry,
  extractFailoverReasonCode,
  FailoverEventRecord,
  GEMINI_QUOTA_FALLBACK_MODEL,
  GEMINI_SUPPORTED_MODELS,
  getFailoverProviderChain,
  getStaticCatalogForProvider,
  GROQ_CURATED_MODELS,
  isGeminiQuotaOrRateLimitError,
  isNonFallbackClientError,
  isProviderFailoverEligibleError,
  normalizeAIProviderId,
  OPENROUTER_FALLBACK_MODELS,
  ProviderConnectionState,
  ProviderErrorLogEntry,
  resolveOrderedFailoverCandidates,
  resolveSafeModelForProvider,
  sanitizeProviderSecretText,
} from './src/utils/aiProviders';
import { validateRestoreBackupPayload } from './src/utils/backupValidation';
import {
  applyOwnerProfileUpdate,
  applyOwnerStreakUpdate,
  classifyFirebaseAdminError,
  getAdminConfigSummary,
  getMergedOwnerUserDetail,
  inspectUserConversationMessagesAudit,
  listMergedOwnerUsers,
  listOwnerAuditLogs,
  listOwnerUserConversations,
  searchOwnerConversationsAcrossUsers,
} from './server/firebaseAdmin';
import {
  callCloudflareChatCompletion,
  callCloudflareImageGeneration,
  fetchCloudflareCatalogCached,
  fetchCloudflareImageCatalogCached,
  getCloudflareConfig,
  getCloudflareDailyUsage,
  getCloudflareDailyUsageAsync,
  isCloudflareConfiguredAndEnabled,
  resolveAndCheckCloudflareModel,
  getLatestCloudflarePerformance,
  injectCloudflarePerformanceHeaders,
  runOwnerCloudflareDiagnosticTest,
  sanitizeCloudflareText,
  streamCloudflareChatCompletion,
} from './server/cloudflareWorkersAi';
import {
  atomicReserveAndExecuteQuota,
  checkAndRecordIdempotency,
  getDailyQuotaStatus,
  resolveQuotaStore,
} from './server/aiQuotaService';
import {
  assessServerVoiceCapabilities,
  discoverGeminiAudioModels,
  generateGeminiVoiceAudio,
} from './server/voiceService';
import {
  extractGroundingSources,
  resolveChatCapabilityConfig,
} from './server/chatCapabilities';
import {
  analyzeImagesStructured,
  validateUploadedImages,
} from './server/imageAnalysisService';
import {
  generateAstrologyReading,
  generateStructuredRecommendation,
} from './server/advisoryService';
import {
  getAllDiagnosticsSummary,
  isValidDiagnosticServiceId,
  runOwnerServiceDiagnosticTest,
} from './server/diagnosticsService';
import {
  invalidateAccountSecurityCache,
  requireActiveAccount,
  resolveAccountSecurityState,
} from './server/accountSecurityService';
import {
  ActiveUsageContext,
  beginMeteredUsage,
  finalizeMeteredUsage,
  registerPlatformApiExtensions,
} from './server/apiExtensions';
import { emitNotification } from './server/notificationService';
import { resolveImageRoutePolicy } from './server/imageRoutingPolicy';
import type { MeteredFeatureType } from './server/aiQuotaService';

dotenv.config();

const safeDirname =
  typeof import.meta !== 'undefined' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : process.cwd();
const OWNER_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'aadeshjaisi6@gmail.com').trim().toLowerCase();

interface AuthenticatedFirebaseUser {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified: boolean;
  createdAt?: string;
  isOwnerAdmin: boolean;
}

function getFirebaseWebApiKey(): string {
  const envKey = String(process.env.FIREBASE_API_KEY || '').trim();
  if (envKey) return envKey;
  const candidates = [
    path.resolve(safeDirname, 'firebase-applet-config.json'),
    path.resolve(safeDirname, '..', 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
        const key = String(parsed.apiKey || '').trim();
        if (key) return key;
      }
    } catch {}
  }
  return String(process.env.VITE_FIREBASE_API_KEY || '').trim();
}

const AUTH_TOKEN_CACHE_TTL_MS = 90 * 1000;
const authTokenCache = new Map<string, { expiresAt: number; user: AuthenticatedFirebaseUser }>();

type TestAuthVerifier = (
  req: Request
) => Promise<{
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  user?: AuthenticatedFirebaseUser;
}>;
let testAuthVerifierOverride: TestAuthVerifier | null = null;

export function setFirebaseAuthVerifierForTests(verifier: TestAuthVerifier | null): void {
  if (process.env.NODE_ENV === 'test' || process.env.AADESH_TEST_MODE === '1') {
    testAuthVerifierOverride = verifier;
  }
}

export function invalidateAuthTokenCacheForUid(uid?: string): void {
  if (!uid) {
    authTokenCache.clear();
    return;
  }
  for (const [tokenHash, entry] of authTokenCache.entries()) {
    if (entry.user.uid === uid) {
      authTokenCache.delete(tokenHash);
    }
  }
}

function hashIdToken(idToken: string): string {
  return crypto.createHash('sha256').update(idToken).digest('hex');
}

async function verifyFirebaseUserFromRequest(req: Request): Promise<{
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  user?: AuthenticatedFirebaseUser;
}> {
  if (
    testAuthVerifierOverride &&
    (process.env.NODE_ENV === 'test' || process.env.AADESH_TEST_MODE === '1')
  ) {
    return testAuthVerifierOverride(req);
  }

  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required. Please sign in to access Aadesh AI.',
    };
  }

  const tokenHash = hashIdToken(idToken);
  const nowMs = Date.now();
  const cachedAuth = authTokenCache.get(tokenHash);
  if (cachedAuth && cachedAuth.expiresAt > nowMs) {
    return {
      ok: true,
      status: 200,
      user: cachedAuth.user,
    };
  }
  if (cachedAuth) {
    authTokenCache.delete(tokenHash);
  }

  const firebaseApiKey = getFirebaseWebApiKey();
  if (!firebaseApiKey) {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_UNAVAILABLE',
      error: 'Firebase authentication configuration is unavailable on server.',
    };
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!lookupRes.ok) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_TOKEN',
        error: 'Invalid or expired authentication session. Please sign in again.',
      };
    }

    const data = await lookupRes.json();
    const user = Array.isArray(data?.users) ? data.users[0] : null;
    if (!user?.localId || !user?.email) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_ACCOUNT',
        error: 'Unable to resolve authenticated account.',
      };
    }

    const email = String(user.email).trim().toLowerCase();
    const emailVerified = Boolean(user.emailVerified);
    if (!emailVerified) {
      return {
        ok: false,
        status: 403,
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before accessing Aadesh AI.',
      };
    }

    const verifiedUser: AuthenticatedFirebaseUser = {
      uid: String(user.localId),
      email,
      displayName: user.displayName,
      emailVerified,
      createdAt: user.createdAt,
      isOwnerAdmin: email === OWNER_ADMIN_EMAIL && emailVerified,
    };

    if (authTokenCache.size >= 500) {
      const firstKey = authTokenCache.keys().next().value;
      if (firstKey) authTokenCache.delete(firstKey);
    }
    authTokenCache.set(tokenHash, {
      expiresAt: Date.now() + AUTH_TOKEN_CACHE_TTL_MS,
      user: verifiedUser,
    });

    return {
      ok: true,
      status: 200,
      user: verifiedUser,
    };
  } catch {
    return {
      ok: false,
      status: 500,
      code: 'AUTH_LOOKUP_FAILED',
      error: 'Failed to verify credentials with authentication server.',
    };
  }
}

async function requireAuthenticatedUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const result = await verifyFirebaseUserFromRequest(req);
  if (!result.ok || !result.user) {
    res.status(result.status).json({
      ok: false,
      code: result.code || 'AUTH_REQUIRED',
      error: result.error || 'Authentication required.',
    });
    return;
  }
  (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser = result.user;
  next();
}

async function verifyOwnerFromRequest(req: Request): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  user?: AuthenticatedFirebaseUser;
}> {
  const result = await verifyFirebaseUserFromRequest(req);
  if (!result.ok || !result.user) {
    return {
      ok: false,
      status: result.status,
      error: result.error || 'Authentication token required for owner dashboard.',
    };
  }

  const emailLower = (result.user.email || '').trim().toLowerCase();
  if (!result.user.isOwnerAdmin || emailLower !== 'aadeshjaisi6@gmail.com' || !result.user.emailVerified) {
    return {
      ok: false,
      status: 403,
      error: 'Access restricted: Only the verified platform owner can access Admin controls.',
    };
  }

  return {
    ok: true,
    status: 200,
    user: result.user,
  };
}

export async function requireAadeshAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const result = await verifyFirebaseUserFromRequest(req);
  if (!result.ok || !result.user) {
    res.status(result.status || 401).json({
      ok: false,
      authorized: false,
      code: result.code || 'AUTH_REQUIRED',
      error: result.error || 'Authentication required.',
    });
    return;
  }

  const email = (result.user.email || '').trim().toLowerCase();
  if (email !== 'aadeshjaisi6@gmail.com' || !result.user.emailVerified) {
    res.status(403).json({
      ok: false,
      authorized: false,
      code: 'FORBIDDEN_NOT_ADMIN',
      error: 'Access denied: Only aadeshjaisi6@gmail.com has administrator privileges to trigger database restoration.',
    });
    return;
  }

  (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser = result.user;
  next();
}

export function validateRestorePayloadMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const candidatePayload =
    req.body?.payload || req.body?.backupPayload || (req.body?.metadata ? req.body : null);

  if (!candidatePayload) {
    if (req.body && Object.keys(req.body).length > 0 && !req.body.isPreflight) {
      res.status(400).json({
        ok: false,
        code: 'MISSING_BACKUP_PAYLOAD',
        error: 'Invalid request: JSON backup payload is required for restoration.',
      });
      return;
    }
    next();
    return;
  }

  const validation = validateRestoreBackupPayload(candidatePayload);
  if (!validation.valid) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_BACKUP_PAYLOAD',
      error: `Backup payload security validation failed: ${validation.errors[0]}`,
      errors: validation.errors,
    });
    return;
  }

  (req as Request & { restoreStats?: any }).restoreStats = validation.stats;
  next();
}

const getCliArg = (flag: string): string | undefined => {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const eq = process.argv.find((arg) => arg.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
};

const cliPortRaw = getCliArg('--port');
const cliPort = cliPortRaw ? Number(cliPortRaw) : undefined;
const envPort = process.env.PORT ? Number(process.env.PORT) : undefined;
const nginxPort = process.env.NGINX_PORT ? Number(process.env.NGINX_PORT) : undefined;
const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;

const isBundledServerJs =
  typeof import.meta !== 'undefined' &&
  Boolean(import.meta.url) &&
  path.basename(fileURLToPath(import.meta.url)) === 'server.js';
const isProductionRuntime =
  process.env.NODE_ENV === 'production' ||
  Boolean(process.env.VERCEL) ||
  Boolean(process.env.VERCEL_ENV) ||
  isBundledServerJs;

// In local dev, avoid colliding with NGINX_PORT (e.g. 8080) if --port wasn't passed;
// in Cloud Run / production runtime (server.js), honor PORT directly.
const PORT =
  (cliPort && Number.isFinite(cliPort) ? cliPort : undefined) ??
  (!isProductionRuntime && envPort && nginxPort && envPort === nginxPort
    ? defaultAppPort
    : envPort) ??
  defaultAppPort;

const HOST = getCliArg('--host') || '0.0.0.0';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(
  express.json({
    limit: '25mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Baseline security headers compatible with AI Studio preview iframe
app.use((_req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
  next();
});

const STATIC_ALLOWED_CORS_ORIGINS = new Set<string>([
  'https://aadesh-ai-global.web.app',
  'https://aadesh-ai-global.firebaseapp.com',
  'https://aadesh-jaisi-neupane.vercel.app',
]);

const ALLOWED_CORS_ORIGIN_PATTERNS: RegExp[] = [
  /^https:\/\/aadesh-ai-global(?:--[a-z0-9-]+)?\.(?:web\.app|firebaseapp\.com)$/i,
  /^https:\/\/aadesh-jaisi-neupane(?:-[a-z0-9-]+)?\.vercel\.app$/i,
  /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i,
  /^(?:capacitor|ionic):\/\/localhost$/i,
  /^https:\/\/ais-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i,
];

export function isAllowedCorsOrigin(
  origin?: string | null,
  extraOriginsRaw: string | null | undefined = process.env.ALLOWED_ORIGINS
): boolean {
  const cleanOrigin = String(origin || '').trim().replace(/\/+$/, '');
  if (!cleanOrigin) return false;
  if (STATIC_ALLOWED_CORS_ORIGINS.has(cleanOrigin)) return true;
  if (extraOriginsRaw) {
    const extras = extraOriginsRaw
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean);
    if (extras.includes(cleanOrigin)) return true;
  }
  return ALLOWED_CORS_ORIGIN_PATTERNS.some((pattern) => pattern.test(cleanOrigin));
}

app.use('/api', (req: Request, res: Response, next: NextFunction): void => {
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  res.setHeader('Vary', 'Origin');

  if (rawOrigin) {
    if (isAllowedCorsOrigin(rawOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', rawOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, Accept, Cache-Control, X-Aadesh-Signature'
      );
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-RateLimit-Limit, X-RateLimit-Remaining, Retry-After, X-Cloudflare-Catalog-Latency-Ms, X-Cloudflare-Inference-Latency-Ms, X-Cloudflare-Total-Latency-Ms, X-Cloudflare-Catalog-Cache-Hit, Server-Timing'
      );
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else {
      res.status(403).json({
        ok: false,
        code: 'CORS_ORIGIN_FORBIDDEN',
        error: 'Origin not allowed by CORS policy.',
      });
      return;
    }
  } else if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
});

export function createSlidingWindowRateLimiter(options: {
  maxRequests: number;
  windowMs: number;
  keyPrefix?: string;
}) {
  const buckets = new Map<string, number[]>();
  const { maxRequests, windowMs, keyPrefix = 'rl' } = options;

  const checkLimit = (identifier: string, nowMs: number = Date.now()) => {
    const key = `${keyPrefix}:${identifier}`;
    const cutoff = nowMs - windowMs;
    const recent = (buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      buckets.set(key, recent);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }
    recent.push(nowMs);
    if (buckets.size >= 5000) {
      const firstKey = buckets.keys().next().value;
      if (firstKey) buckets.delete(firstKey);
    }
    buckets.set(key, recent);
    return { allowed: true, remaining: Math.max(0, maxRequests - recent.length), retryAfterSeconds: 0 };
  };

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }
    const authUid = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser?.uid;
    const rawIp = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const identifier = authUid ? `uid:${authUid}` : `ip:${rawIp}`;
    const verdict = checkLimit(identifier);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: verdict.retryAfterSeconds,
        error: `Too many requests. Please wait ${verdict.retryAfterSeconds}s before retrying.`,
      });
      return;
    }
    next();
  };

  return { checkLimit, middleware };
}

export function validateChatPayloadBounds(body: any): { ok: true } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Invalid JSON request payload.' };
  }
  if (typeof body.currentMessage === 'string' && body.currentMessage.length > 32000) {
    return { ok: false, error: 'Message exceeds maximum length (32,000 characters).' };
  }
  if (typeof body.attachmentContent === 'string' && body.attachmentContent.length > 120000) {
    return { ok: false, error: 'Attached text exceeds maximum allowed size (120,000 characters).' };
  }
  if (typeof body.imageData === 'string' && body.imageData.length > 14 * 1024 * 1024) {
    return { ok: false, error: 'Image payload exceeds 10MB limit.' };
  }
  if (body.messages !== undefined) {
    if (!Array.isArray(body.messages)) {
      return { ok: false, error: 'Conversation history must be an array.' };
    }
    if (body.messages.length > 120) {
      return { ok: false, error: 'Conversation history slice exceeds maximum limit.' };
    }
  }
  if (body.requestId !== undefined) {
    if (typeof body.requestId !== 'string') {
      return { ok: false, error: 'requestId must be a string.' };
    }
    const cleanReqId = body.requestId.trim();
    if (cleanReqId.length > 128 || (cleanReqId.length > 0 && !/^[a-zA-Z0-9._:-]+$/.test(cleanReqId))) {
      return { ok: false, error: 'Invalid requestId format.' };
    }
  }
  return { ok: true };
}

const aiGenerationRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 35,
  windowMs: 60 * 1000,
  keyPrefix: 'ai-gen',
});
const providerTestRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 15,
  windowMs: 60 * 1000,
  keyPrefix: 'ai-test',
});
const publicGeoRateLimiter = createSlidingWindowRateLimiter({
  maxRequests: 60,
  windowMs: 60 * 1000,
  keyPrefix: 'geo',
});

interface ServerTelemetry {
  totalApiRequests: number;
  failedApiRequests: number;
  recentErrors: Array<{ timestamp: string; route: string; message: string }>;
}

const serverTelemetry: ServerTelemetry = {
  totalApiRequests: 0,
  failedApiRequests: 0,
  recentErrors: [],
};

function recordServerError(route: string, message: string): void {
  serverTelemetry.failedApiRequests += 1;
  serverTelemetry.recentErrors.unshift({
    timestamp: new Date().toISOString(),
    route,
    message: sanitizeErrorMessage(message).slice(0, 220),
  });
  if (serverTelemetry.recentErrors.length > 20) {
    serverTelemetry.recentErrors.length = 20;
  }
}

const requireActiveAiUser = [
  requireAuthenticatedUser,
  requireActiveAccount,
  aiGenerationRateLimiter.middleware,
];
const requireActiveProviderTestUser = [
  requireAuthenticatedUser,
  requireActiveAccount,
  providerTestRateLimiter.middleware,
];

async function reserveFeatureUsageOrRespond(
  req: Request,
  res: Response,
  feature: MeteredFeatureType
): Promise<{ ok: true; ctx: ActiveUsageContext | null } | { ok: false }> {
  try {
    const ctx = await beginMeteredUsage(req, feature);
    return { ok: true, ctx };
  } catch (quotaErr: any) {
    const code = quotaErr?.code || 'QUOTA_EXCEEDED';
    if (code === 'QUOTA_EXCEEDED' || code === 'MONTHLY_QUOTA_EXCEEDED') {
      res.status(429).json({
        ok: false,
        code,
        error: quotaErr.message || 'Daily quota limit reached. Please upgrade or wait until UTC midnight.',
        used: quotaErr.used,
        limit: quotaErr.limit,
        remaining: 0,
        retryable: false,
      });
      return { ok: false };
    }
    // Fail-open cleanly when non-quota backend store is unavailable so inference isn't broken
    return { ok: true, ctx: null };
  }
}

function attachMeteredUsageFinalizer(
  res: Response,
  ctx: ActiveUsageContext | null,
  route: string,
  getMeta: (body: any) => { provider?: string; modelUsed?: string; inputText?: string; outputText?: string }
): void {
  if (!ctx) return;
  let finalized = false;
  const origJson = res.json.bind(res);
  res.json = ((body: any) => {
    if (!finalized) {
      finalized = true;
      const status = res.statusCode || 200;
      const ok = status >= 200 && status < 400 && body?.ok !== false && !body?.error;
      const meta = getMeta(body);
      void finalizeMeteredUsage(ctx, {
        success: ok,
        route,
        provider: meta.provider,
        modelUsed: meta.modelUsed,
        inputText: meta.inputText,
        outputText: meta.outputText,
        statusCode: status,
        errorCode: ok ? undefined : String(body?.code || 'ROUTE_ERROR').slice(0, 64),
      });
    }
    return origJson(body);
  }) as any;
}

app.use('/api', (req: Request, _res: Response, next: NextFunction): void => {
  if (req.path !== '/health') {
    serverTelemetry.totalApiRequests += 1;
  }
  next();
});
app.use('/api/geo', publicGeoRateLimiter.middleware);

app.get('/api', (_req: Request, res: Response): void => {
  res.json({
    ok: true,
    service: 'Aadesh AI Global Hub API',
    health: '/api/health',
  });
});

// Supported active Flash models ordered by priority (gemini-3.1-flash-lite prioritized for reliability and speed)
const SUPPORTED_FLASH_FALLBACKS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-4-hydrogen',
] as const;

const GEMINI_RELIABLE_OVERLOAD_MODEL = 'gemini-3.1-flash-lite';

function isTransientOverloadError(err: unknown): boolean {
  const status = Number((err as any)?.status || (err as any)?.code || 0);
  const msg = sanitizeErrorMessage(err).toLowerCase();
  return (
    status === 503 ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded')
  );
}

function getGeminiThinkingConfig(
  model: string,
  preferredLevel?: ThinkingLevel | string
): { thinkingConfig?: { thinkingLevel: ThinkingLevel } } {
  // Only apply thinkingConfig to Gemini 3.x and Gemini 4.x models
  if (!model.startsWith('gemini-3') && !model.startsWith('gemini-4')) {
    return {};
  }

  const normalized = String(preferredLevel || '').toUpperCase();

  // Gemini 4 and Gemini 3.7/3.8 models reject ThinkingLevel.MINIMAL (HTTP 400 INVALID_ARGUMENT).
  if (
    model.startsWith('gemini-4') ||
    model.startsWith('gemini-3.7') ||
    model.startsWith('gemini-3.8')
  ) {
    if (normalized.includes('MINIMAL')) {
      return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
    }
    if (normalized.includes('HIGH')) {
      return { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } };
    }
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }

  // Gemini 3.1 / 3.5 models support MINIMAL, LOW, MEDIUM, HIGH
  if (normalized.includes('LOW')) {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }
  if (normalized.includes('MEDIUM')) {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } };
  }
  if (normalized.includes('HIGH')) {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } };
  }
  return { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } };
}

const DEPRECATED_MODELS = new Set([
  'gemini-pro',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.0-flash',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
]);

function sanitizeErrorMessage(err: unknown): string {
  const raw =
    typeof err === 'string'
      ? err
      : (err as any)?.message
        ? String((err as any).message)
        : 'Unexpected error communicating with AI provider.';

  return sanitizeCloudflareText(sanitizeProviderSecretText(raw));
}

function sanitizeModelName(rawModel?: string): string {
  const defaultModel = GEMINI_RELIABLE_OVERLOAD_MODEL;
  if (!rawModel) return defaultModel;

  let cleaned = rawModel.trim();
  // Strip wrapping single or double quotes if present in .env
  cleaned = cleaned.replace(/^['"]+|['"]+$/g, '').trim();
  // Strip repeated "models/" prefixes (SDK prepends models/ internally)
  cleaned = cleaned.replace(/^(?:models\/)+/i, '').trim();

  // Handle accidental slash-duplicated strings
  if (cleaned.includes('/')) {
    cleaned = cleaned.split('/').pop()?.trim() || '';
  }

  // Reject API keys accidentally placed in GEMINI_MODEL and enforce gemini-* format
  if (
    /^(?:aq\.|aiza|gsk_|sk-or-)/i.test(cleaned) ||
    !/^gemini-[a-z0-9][a-z0-9._-]{1,48}$/i.test(cleaned)
  ) {
    return defaultModel;
  }

  if (DEPRECATED_MODELS.has(cleaned.toLowerCase())) {
    return defaultModel;
  }

  return cleaned;
}

function getCandidateModels(preferredGeminiModel?: string): string[] {
  const configured = sanitizeModelName(
    preferredGeminiModel || process.env.GEMINI_MODEL || GEMINI_RELIABLE_OVERLOAD_MODEL
  );
  return Array.from(new Set([configured, ...SUPPORTED_FLASH_FALLBACKS]));
}

function readCleanServerEnvKey(envName: 'GEMINI_API_KEY' | 'GROQ_API_KEY' | 'OPENROUTER_API_KEY'): string {
  const raw =
    envName === 'GEMINI_API_KEY'
      ? process.env.GEMINI_API_KEY || process.env.API_KEY || process.env.GEMINI_API || process.env.GOOGLE_API_KEY || ''
      : process.env[envName] || '';
  return String(raw)
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

// Shared cached Gemini Client reading strictly from server-side environment variables
let cachedGeminiClientKey = '';
let cachedGeminiClientInstance: GoogleGenAI | null = null;

const getGeminiClient = () => {
  const apiKey = readCleanServerEnvKey('GEMINI_API_KEY');
  if (!apiKey) return null;

  if (cachedGeminiClientInstance && cachedGeminiClientKey === apiKey) {
    return cachedGeminiClientInstance;
  }

  cachedGeminiClientKey = apiKey;
  cachedGeminiClientInstance = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedGeminiClientInstance;
};

const getGroqApiKey = () => readCleanServerEnvKey('GROQ_API_KEY');
const getOpenRouterApiKey = () => readCleanServerEnvKey('OPENROUTER_API_KEY');

function isProviderConfiguredOnServer(provider: AIProviderId): boolean {
  if (provider === 'gemini') return Boolean(getGeminiClient());
  if (provider === 'groq') return Boolean(getGroqApiKey());
  if (provider === 'openrouter') return Boolean(getOpenRouterApiKey());
  if (provider === 'cloudflare') return isCloudflareConfiguredAndEnabled();
  return false;
}

const PROVIDER_FAILOVER_COOLDOWN_MS = 60 * 1000;
const providerFailoverCooldowns = new Map<AIProviderId, number>();
const MAX_FAILOVER_ACTIVITY_LOG = 500;
const failoverActivityLog: FailoverEventRecord[] = [];

function recordFailoverEvent(entry: Omit<FailoverEventRecord, 'id' | 'timestamp'>): void {
  const record: FailoverEventRecord = {
    id: `fo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
    errorMessage: sanitizeProviderSecretText(entry.errorMessage).slice(0, 320),
  };
  failoverActivityLog.unshift(record);
  if (failoverActivityLog.length > MAX_FAILOVER_ACTIVITY_LOG) {
    failoverActivityLog.length = MAX_FAILOVER_ACTIVITY_LOG;
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number = 15000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs)
    ),
  ]);
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr: any = new Error('Aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const abortErr: any = new Error('Aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAuthFailure(err: unknown): boolean {
  const msg = sanitizeErrorMessage(err).toLowerCase();
  const status = (err as any)?.status || (err as any)?.code;
  return (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('invalid api key') ||
    msg.includes('permission denied')
  );
}

const MODEL_COOLDOWN_MS = 5 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

async function generateWithModelFallback(
  ai: GoogleGenAI,
  buildParams: (model: string) => Parameters<typeof ai.models.generateContent>[0],
  primaryTimeoutMs: number = 8000,
  fallbackTimeoutMs: number = 18000,
  preferredGeminiModel?: string
): Promise<{ response: Awaited<ReturnType<typeof ai.models.generateContent>>; modelUsed: string }> {
  const candidates = getCandidateModels(preferredGeminiModel);
  const now = Date.now();
  const prioritized = [
    ...candidates.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now),
    ...candidates.filter((m) => (modelCooldownUntil.get(m) ?? 0) > now),
  ];

  let lastError: unknown = null;

  for (let i = 0; i < prioritized.length; i++) {
    const model = prioritized[i];
    const timeoutMs = i === 0 ? primaryTimeoutMs : fallbackTimeoutMs;
    try {
      const response = await withTimeout(
        ai.models.generateContent(buildParams(model)),
        timeoutMs
      );
      modelCooldownUntil.delete(model);
      return { response, modelUsed: model };
    } catch (err) {
      lastError = err;
      if (isNonFallbackClientError(err) || isAuthFailure(err)) {
        throw err;
      }
      modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
    }
  }

  throw lastError || new Error('All configured Gemini Flash models failed to respond.');
}

function extractJsonText(rawText?: string): Record<string, any> {
  if (!rawText) return {};
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Malformed JSON payload from AI provider.');
  }
}

function buildMemoryBlock(memoryContext?: unknown): string {
  if (!Array.isArray(memoryContext) || memoryContext.length === 0) return '';
  const items = memoryContext
    .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
    .slice(0, 20)
    .map((m, idx) => `${idx + 1}. ${m.trim().slice(0, 300)}`);
  if (items.length === 0) return '';
  return `\n\nPOWER MEMORY — USER-APPROVED PERSISTENT CONTEXT (Separate from current conversation messages; apply naturally without repeating items verbatim unless directly relevant, and never invent or claim a memory that is not listed below):\n${items.join('\n')}`;
}

// Language map reference for system prompt
const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ne: 'Nepali',
  hi: 'Hindi',
  bn: 'Bengali',
  ur: 'Urdu',
  ar: 'Arabic',
  zh: 'Mandarin Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  fr: 'French',
  es: 'Spanish',
  de: 'German',
  pt: 'Portuguese',
  it: 'Italian',
  ru: 'Russian',
  vi: 'Vietnamese',
  tr: 'Turkish',
  sw: 'Swahili',
  tl: 'Tagalog',
};

const PERSONA_TONES: Record<string, string> = {
  calm: 'Adopt a CALM voice persona: gentle reassurance, serene patience, and thoughtful clarity.',
  energetic: 'Adopt an ENERGETIC voice persona: upbeat motivation, enthusiasm, and lively phrasing.',
  professional: 'Adopt a PROFESSIONAL voice persona: executive polish, analytical precision, and clear insights.',
  friendly: 'Adopt a FRIENDLY voice persona: warm, welcoming, empathetic, and encouraging.',
};

interface CachedGeminiHealth {
  checkedAtMs: number;
  geminiConnected: boolean;
  model: string;
  latencyMs: number;
  error?: string;
}

const GEMINI_HEALTH_CACHE_TTL_MS = 25000;
let defaultKeyHealthCache: CachedGeminiHealth | null = null;
let lastSuccessfulGeminiConnectedAt: string | null = null;

async function probeLiveGeminiConnection(
  ai: GoogleGenAI,
  candidates: string[]
): Promise<{ ok: boolean; model: string; latencyMs: number; error?: string }> {
  const startMs = Date.now();
  const targetModel = candidates[0] || sanitizeModelName(process.env.GEMINI_MODEL);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    await ai.models.get({
      model: targetModel,
      config: { abortSignal: controller.signal },
    });
    return {
      ok: true,
      model: targetModel,
      latencyMs: Date.now() - startMs,
    };
  } catch (err: any) {
    if (isAuthFailure(err)) {
      return {
        ok: false,
        model: targetModel,
        latencyMs: Date.now() - startMs,
        error: 'Google Gemini rejected the server GEMINI_API_KEY configuration.',
      };
    }
    const sanitized =
      err?.name === 'AbortError'
        ? `Google Gemini health probe timed out on ${targetModel}.`
        : sanitizeErrorMessage(err);
    return {
      ok: false,
      model: targetModel,
      latencyMs: Date.now() - startMs,
      error: sanitized || 'Unable to verify Google Gemini API availability.',
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Multi-Provider Server Integrations (Groq & OpenRouter) ----------
const PROVIDER_MODELS_CACHE_TTL_MS = 10 * 60 * 1000;
const PROVIDER_HEALTH_CACHE_TTL_MS = 30 * 1000;

let groqModelsCache: {
  checkedAtMs: number;
  ok: boolean;
  models: AIModelOption[];
  latencyMs: number;
  error?: string;
} | null = null;

let openRouterCatalogCache: {
  checkedAtMs: number;
  models: AIModelOption[];
  freeModelsCount: number;
  paidModelsCount: number;
  source: 'live' | 'catalog';
} | null = null;

let openRouterKeyHealthCache: {
  checkedAtMs: number;
  ok: boolean;
  latencyMs: number;
  error?: string;
} | null = null;

const PROVIDER_GENERATION_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_PROVIDER_ERROR_LOGS = 3;
const MAX_CONNECTION_HISTORY = 30;

interface ProviderGenerationVerification {
  verified: boolean;
  testedAtMs: number;
  model: string;
  latencyMs: number;
  error?: string;
}

const providerGenerationVerificationCache: Partial<
  Record<AIProviderId, ProviderGenerationVerification>
> = {};

const providerErrorLogs: Record<AIProviderId, ProviderErrorLogEntry[]> = {
  gemini: [],
  groq: [],
  openrouter: [],
  cloudflare: [],
};

const lastSuccessfulProviderConnectedAt: Partial<Record<AIProviderId, string>> = {};

const connectionHistory: ConnectionHistoryEntry[] = [];

function appendProviderErrorLog(
  provider: AIProviderId,
  entry: Omit<ProviderErrorLogEntry, 'message'> & { message: string }
): void {
  const cleanMsg = sanitizeErrorMessage(entry.message).slice(0, 300);
  if (!cleanMsg) return;
  const list = providerErrorLogs[provider];
  list.unshift({
    id: entry.id || `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: entry.timestamp,
    model: entry.model,
    ...(entry.code ? { code: entry.code } : {}),
    message: cleanMsg,
    ...(entry.source ? { source: entry.source } : {}),
  });
  if (list.length > MAX_PROVIDER_ERROR_LOGS) {
    list.length = MAX_PROVIDER_ERROR_LOGS;
  }
}

function appendConnectionHistory(entry: Omit<ConnectionHistoryEntry, 'id'>): void {
  connectionHistory.unshift({
    id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    provider: entry.provider,
    model: entry.model,
    status: entry.status,
    latencyMs: Math.max(0, Math.round(entry.latencyMs || 0)),
    timestamp: entry.timestamp,
    ...(entry.source ? { source: entry.source } : {}),
    ...(entry.action ? { action: entry.action } : {}),
    ...(entry.error ? { error: sanitizeErrorMessage(entry.error).slice(0, 260) } : {}),
  });
  if (connectionHistory.length > MAX_CONNECTION_HISTORY) {
    connectionHistory.length = MAX_CONNECTION_HISTORY;
  }
}

function recordProviderGenerationResult(
  provider: AIProviderId,
  result: {
    verified: boolean;
    model: string;
    latencyMs: number;
    error?: string;
    code?: string;
    source?: 'test' | 'chat' | 'health';
  }
): void {
  const nowIso = new Date().toISOString();
  const cleanErr = result.error ? sanitizeErrorMessage(result.error) : undefined;
  if (result.verified) {
    lastSuccessfulProviderConnectedAt[provider] = nowIso;
    if (provider === 'gemini') {
      lastSuccessfulGeminiConnectedAt = nowIso;
    }
  }
  providerGenerationVerificationCache[provider] = {
    verified: result.verified,
    testedAtMs: Date.now(),
    model: result.model,
    latencyMs: result.latencyMs,
    ...(cleanErr ? { error: cleanErr } : {}),
  };

  const action: ConnectionHistoryEntry['action'] =
    result.source === 'test' ? 'test' : result.source === 'health' ? 'health_check' : 'chat';

  if (!result.verified && cleanErr) {
    appendProviderErrorLog(provider, {
      timestamp: nowIso,
      model: result.model,
      code: result.code,
      message: cleanErr,
      source: result.source || 'test',
    });
  }

  appendConnectionHistory({
    provider,
    model: result.model,
    status: result.verified ? 'success' : 'failed',
    latencyMs: result.latencyMs,
    timestamp: nowIso,
    source: result.source || 'test',
    action,
    ...(cleanErr ? { error: cleanErr } : {}),
  });
}

function getFreshProviderVerification(
  provider: AIProviderId
): ProviderGenerationVerification | null {
  const entry = providerGenerationVerificationCache[provider];
  if (!entry) return null;
  if (Date.now() - entry.testedAtMs > PROVIDER_GENERATION_CACHE_TTL_MS) {
    delete providerGenerationVerificationCache[provider];
    return null;
  }
  return entry;
}

const GROQ_CHAT_EXCLUDED_RE = /(whisper|tts|playai|orpheus|guard|safeguard|prompt-guard)/i;

async function fetchGroqModelsCached(
  apiKey: string,
  forceRefresh: boolean = false
): Promise<{ ok: boolean; models: AIModelOption[]; latencyMs: number; error?: string; source: 'live' | 'catalog' }> {
  const now = Date.now();
  if (!forceRefresh && groqModelsCache && now - groqModelsCache.checkedAtMs < PROVIDER_HEALTH_CACHE_TTL_MS) {
    return {
      ok: groqModelsCache.ok,
      models: groqModelsCache.models,
      latencyMs: groqModelsCache.latencyMs,
      error: groqModelsCache.error,
      source: groqModelsCache.ok ? 'live' : 'catalog',
    };
  }

  const startMs = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startMs;

    if (!res.ok) {
      let rawErr = `Groq API HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        rawErr = errJson?.error?.message || rawErr;
      } catch {}
      const classified = classifyProviderError('groq', res.status, sanitizeErrorMessage(rawErr));
      groqModelsCache = {
        checkedAtMs: Date.now(),
        ok: false,
        models: GROQ_CURATED_MODELS,
        latencyMs,
        error: classified.message,
      };
      return { ok: false, models: GROQ_CURATED_MODELS, latencyMs, error: classified.message, source: 'catalog' };
    }

    const payload = await res.json();
    const rawList: Array<{ id?: string; owned_by?: string; context_window?: number; active?: boolean }> =
      Array.isArray(payload?.data) ? payload.data : [];

    const curatedById = new Map(GROQ_CURATED_MODELS.map((m) => [m.id, m]));
    const liveChatModels: AIModelOption[] = rawList
      .filter((item) => {
        const id = String(item?.id || '').trim();
        return id.length > 0 && item?.active !== false && !GROQ_CHAT_EXCLUDED_RE.test(id);
      })
      .map((item) => {
        const id = String(item.id).trim();
        const curated = curatedById.get(id);
        return {
          id,
          name: curated?.name || id,
          provider: 'groq' as const,
          isFree: true,
          pricingLabel: 'Free tier (rate-limited)',
          contextLength:
            typeof item.context_window === 'number' && Number.isFinite(item.context_window)
              ? item.context_window
              : curated?.contextLength,
          description: curated?.description || `${item.owned_by || 'Groq'} production model on Groq LPU.`,
          isDefault: id === AI_PROVIDER_METADATA.groq.defaultModel,
          supportsVision: curated?.supportsVision ?? /llama-4-(?:scout|maverick)/i.test(id),
        };
      });

    // Sort defaults / curated production models first
    liveChatModels.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      const aCurated = curatedById.has(a.id) ? 0 : 1;
      const bCurated = curatedById.has(b.id) ? 0 : 1;
      if (aCurated !== bCurated) return aCurated - bCurated;
      return a.name.localeCompare(b.name);
    });

    const models = liveChatModels.length > 0 ? liveChatModels : GROQ_CURATED_MODELS;
    groqModelsCache = {
      checkedAtMs: Date.now(),
      ok: true,
      models,
      latencyMs,
    };
    return { ok: true, models, latencyMs, source: 'live' };
  } catch (err: any) {
    const latencyMs = Date.now() - startMs;
    const msg = sanitizeErrorMessage(
      err?.name === 'AbortError' ? 'Groq health verification timed out.' : err
    );
    groqModelsCache = {
      checkedAtMs: Date.now(),
      ok: false,
      models: GROQ_CURATED_MODELS,
      latencyMs,
      error: msg,
    };
    return { ok: false, models: GROQ_CURATED_MODELS, latencyMs, error: msg, source: 'catalog' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenRouterCatalogCached(
  forceRefresh: boolean = false
): Promise<{
  models: AIModelOption[];
  freeModelsCount: number;
  paidModelsCount: number;
  source: 'live' | 'catalog';
}> {
  const now = Date.now();
  if (!forceRefresh && openRouterCatalogCache && now - openRouterCatalogCache.checkedAtMs < PROVIDER_MODELS_CACHE_TTL_MS) {
    return {
      models: openRouterCatalogCache.models,
      freeModelsCount: openRouterCatalogCache.freeModelsCount,
      paidModelsCount: openRouterCatalogCache.paidModelsCount,
      source: openRouterCatalogCache.source,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const apiKey = getOpenRouterApiKey();
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: {
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`OpenRouter models catalog returned HTTP ${res.status}`);
    }

    const payload = await res.json();
    const rawModels: any[] = Array.isArray(payload?.data) ? payload.data : [];
    const parsedAll: AIModelOption[] = [];
    for (const item of rawModels) {
      const classified = classifyOpenRouterModel(item);
      if (classified) parsedAll.push(classified);
    }

    const freeModels = parsedAll.filter((m) => m.isFree);
    const paidModels = parsedAll.filter((m) => !m.isFree);

    freeModels.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    paidModels.sort((a, b) => a.name.localeCompare(b.name));

    // Store ALL live OpenRouter free + paid models so validation covers every active OpenRouter ID
    const combined = [...freeModels, ...paidModels];
    if (combined.length === 0) {
      throw new Error('OpenRouter catalog returned zero models.');
    }

    openRouterCatalogCache = {
      checkedAtMs: Date.now(),
      models: combined,
      freeModelsCount: freeModels.length,
      paidModelsCount: paidModels.length,
      source: 'live',
    };
    return {
      models: combined,
      freeModelsCount: freeModels.length,
      paidModelsCount: paidModels.length,
      source: 'live',
    };
  } catch {
    openRouterCatalogCache = {
      checkedAtMs: Date.now(),
      models: OPENROUTER_FALLBACK_MODELS,
      freeModelsCount: OPENROUTER_FALLBACK_MODELS.filter((m) => m.isFree).length,
      paidModelsCount: 0,
      source: 'catalog',
    };
    return {
      models: OPENROUTER_FALLBACK_MODELS,
      freeModelsCount: OPENROUTER_FALLBACK_MODELS.filter((m) => m.isFree).length,
      paidModelsCount: 0,
      source: 'catalog',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyOpenRouterKeyCached(
  apiKey: string,
  forceRefresh: boolean = false
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const now = Date.now();
  if (!forceRefresh && openRouterKeyHealthCache && now - openRouterKeyHealthCache.checkedAtMs < PROVIDER_HEALTH_CACHE_TTL_MS) {
    return {
      ok: openRouterKeyHealthCache.ok,
      latencyMs: openRouterKeyHealthCache.latencyMs,
      error: openRouterKeyHealthCache.error,
    };
  }

  const startMs = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('https://openrouter.ai/api/v1/key', {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startMs;

    if (!res.ok) {
      let rawErr = `OpenRouter key verification HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        rawErr = errJson?.error?.message || rawErr;
      } catch {}
      const classified = classifyProviderError('openrouter', res.status, sanitizeErrorMessage(rawErr));
      openRouterKeyHealthCache = {
        checkedAtMs: Date.now(),
        ok: false,
        latencyMs,
        error: classified.message,
      };
      return { ok: false, latencyMs, error: classified.message };
    }

    openRouterKeyHealthCache = {
      checkedAtMs: Date.now(),
      ok: true,
      latencyMs,
    };
    return { ok: true, latencyMs };
  } catch (err: any) {
    const latencyMs = Date.now() - startMs;
    const msg = sanitizeErrorMessage(
      err?.name === 'AbortError' ? 'OpenRouter verification timed out.' : err
    );
    openRouterKeyHealthCache = {
      checkedAtMs: Date.now(),
      ok: false,
      latencyMs,
      error: msg,
    };
    return { ok: false, latencyMs, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function getGeminiProviderStatus(
  forceRefresh: boolean = false,
  requestedGeminiModel?: string
): Promise<{
  statusInfo: AIProviderStatusInfo;
  geminiProbeOk: boolean;
  checkedAtIso: string;
}> {
  const ai = getGeminiClient();
  const candidates = getCandidateModels();
  const targetModel =
    requestedGeminiModel && requestedGeminiModel.trim()
      ? sanitizeModelName(requestedGeminiModel)
      : candidates[0];
  const meta = AI_PROVIDER_METADATA.gemini;

  if (!ai) {
    const checkedAtIso = new Date().toISOString();
    return {
      geminiProbeOk: false,
      checkedAtIso,
      statusInfo: {
        id: 'gemini',
        name: meta.name,
        badge: 'Default',
        description: meta.description,
        envVarName: meta.envVarName,
        configured: false,
        status: 'not_configured',
        defaultModel: meta.defaultModel,
        activeModel: targetModel,
        models: GEMINI_SUPPORTED_MODELS,
        freeModelsCount: GEMINI_SUPPORTED_MODELS.length,
        paidModelsCount: 0,
        latencyMs: 0,
        checkedAt: checkedAtIso,
        error: 'GEMINI_API_KEY is not configured on the server.',
        errorLog: [...providerErrorLogs.gemini],
        source: 'catalog',
      },
    };
  }

  const now = Date.now();
  const verification = getFreshProviderVerification('gemini');

  if (
    !forceRefresh &&
    defaultKeyHealthCache &&
    defaultKeyHealthCache.model === targetModel &&
    now - defaultKeyHealthCache.checkedAtMs < GEMINI_HEALTH_CACHE_TTL_MS
  ) {
    const checkedAtIso = new Date(defaultKeyHealthCache.checkedAtMs).toISOString();
    let status: ProviderConnectionState = 'configured';
    let errorMsg = defaultKeyHealthCache.error;
    if (!defaultKeyHealthCache.geminiConnected) {
      status = 'error';
    } else if (verification?.verified) {
      status = 'connected';
      errorMsg = undefined;
    } else if (verification && !verification.verified && verification.error) {
      status = 'error';
      errorMsg = verification.error;
    } else {
      status = 'configured';
    }

    const isVerified = Boolean(verification?.verified && defaultKeyHealthCache.geminiConnected);
    return {
      geminiProbeOk: defaultKeyHealthCache.geminiConnected,
      checkedAtIso,
      statusInfo: {
        id: 'gemini',
        name: meta.name,
        badge: 'Default',
        description: meta.description,
        envVarName: meta.envVarName,
        configured: true,
        status,
        generationVerified: isVerified,
        lastTestedAt: verification ? new Date(verification.testedAtMs).toISOString() : null,
        ...(verification?.verified ? { lastVerifiedModel: verification.model } : {}),
        defaultModel: meta.defaultModel,
        activeModel: verification?.verified ? verification.model : defaultKeyHealthCache.model,
        models: GEMINI_SUPPORTED_MODELS,
        freeModelsCount: GEMINI_SUPPORTED_MODELS.length,
        paidModelsCount: 0,
        latencyMs: verification?.latencyMs ?? defaultKeyHealthCache.latencyMs,
        checkedAt: checkedAtIso,
        ...(errorMsg ? { error: errorMsg } : {}),
        errorLog: [...providerErrorLogs.gemini],
        source: 'live',
      },
    };
  }

  const probe = await probeLiveGeminiConnection(ai, [targetModel]);
  const checkedAtIso = new Date().toISOString();
  if (probe.ok) {
    lastSuccessfulGeminiConnectedAt = checkedAtIso;
  }
  defaultKeyHealthCache = {
    checkedAtMs: Date.now(),
    geminiConnected: probe.ok,
    model: probe.model,
    latencyMs: probe.latencyMs,
    error: probe.error,
  };

  let status: ProviderConnectionState = 'configured';
  let errorMsg = probe.error;
  if (!probe.ok) {
    status = 'error';
  } else if (verification?.verified) {
    status = 'connected';
    errorMsg = undefined;
  } else if (verification && !verification.verified && verification.error) {
    status = 'error';
    errorMsg = verification.error;
  } else {
    status = 'configured';
  }

  const isVerified = Boolean(verification?.verified && probe.ok);
  return {
    geminiProbeOk: probe.ok,
    checkedAtIso,
    statusInfo: {
      id: 'gemini',
      name: meta.name,
      badge: 'Default',
      description: meta.description,
      envVarName: meta.envVarName,
      configured: true,
      status,
      generationVerified: isVerified,
      lastTestedAt: verification ? new Date(verification.testedAtMs).toISOString() : null,
      ...(verification?.verified ? { lastVerifiedModel: verification.model } : {}),
      defaultModel: meta.defaultModel,
      activeModel: verification?.verified ? verification.model : probe.model,
      models: GEMINI_SUPPORTED_MODELS,
      freeModelsCount: GEMINI_SUPPORTED_MODELS.length,
      paidModelsCount: 0,
      latencyMs: verification?.latencyMs ?? probe.latencyMs,
      checkedAt: checkedAtIso,
      ...(errorMsg ? { error: errorMsg } : {}),
      errorLog: [...providerErrorLogs.gemini],
      source: 'live',
    },
  };
}

async function getGroqProviderStatus(forceRefresh: boolean = false): Promise<AIProviderStatusInfo> {
  const apiKey = getGroqApiKey();
  const meta = AI_PROVIDER_METADATA.groq;
  const checkedAtIso = new Date().toISOString();

  if (!apiKey) {
    return {
      id: 'groq',
      name: meta.name,
      badge: 'Ultra-Fast LPU',
      description: meta.description,
      envVarName: meta.envVarName,
      configured: false,
      status: 'not_configured',
      generationVerified: false,
      defaultModel: meta.defaultModel,
      activeModel: meta.defaultModel,
      models: GROQ_CURATED_MODELS,
      freeModelsCount: GROQ_CURATED_MODELS.length,
      paidModelsCount: 0,
      latencyMs: 0,
      checkedAt: checkedAtIso,
      error: 'GROQ_API_KEY is not configured in server environment variables.',
      errorLog: [...providerErrorLogs.groq],
      source: 'catalog',
    };
  }

  const probe = await fetchGroqModelsCached(apiKey, forceRefresh);
  const resolved = resolveSafeModelForProvider('groq', probe.models, meta.defaultModel);
  const verification = getFreshProviderVerification('groq');

  let status: ProviderConnectionState = 'configured';
  let errorMsg = probe.error;
  if (!probe.ok) {
    status = 'error';
  } else if (verification?.verified) {
    status = 'connected';
    errorMsg = undefined;
  } else if (verification && !verification.verified && verification.error) {
    status = 'error';
    errorMsg = verification.error;
  } else {
    status = 'configured';
  }

  return {
    id: 'groq',
    name: meta.name,
    badge: 'Ultra-Fast LPU',
    description: meta.description,
    envVarName: meta.envVarName,
    configured: true,
    status,
    generationVerified: Boolean(verification?.verified && probe.ok),
    lastTestedAt: verification ? new Date(verification.testedAtMs).toISOString() : null,
    ...(verification?.verified ? { lastVerifiedModel: verification.model } : {}),
    defaultModel: meta.defaultModel,
    activeModel: verification?.verified ? verification.model : resolved.modelId,
    models: probe.models,
    freeModelsCount: probe.models.filter((m) => m.isFree).length,
    paidModelsCount: probe.models.filter((m) => !m.isFree).length,
    latencyMs: verification?.latencyMs ?? probe.latencyMs,
    checkedAt: checkedAtIso,
    ...(errorMsg ? { error: errorMsg } : {}),
    errorLog: [...providerErrorLogs.groq],
    source: probe.source,
  };
}

async function getOpenRouterProviderStatus(forceRefresh: boolean = false): Promise<AIProviderStatusInfo> {
  const apiKey = getOpenRouterApiKey();
  const meta = AI_PROVIDER_METADATA.openrouter;
  const checkedAtIso = new Date().toISOString();

  const [catalog, keyCheck] = await Promise.all([
    fetchOpenRouterCatalogCached(forceRefresh),
    apiKey ? verifyOpenRouterKeyCached(apiKey, forceRefresh) : Promise.resolve(null),
  ]);

  const resolvedDefault = resolveSafeModelForProvider('openrouter', catalog.models, meta.defaultModel, {
    allowPaidExplicit: false,
  });

  if (!apiKey) {
    return {
      id: 'openrouter',
      name: meta.name,
      badge: 'Free & Paid Models',
      description: meta.description,
      envVarName: meta.envVarName,
      configured: false,
      status: 'not_configured',
      generationVerified: false,
      defaultModel: resolvedDefault.modelId,
      activeModel: resolvedDefault.modelId,
      models: catalog.models,
      freeModelsCount: catalog.freeModelsCount,
      paidModelsCount: catalog.paidModelsCount,
      latencyMs: 0,
      checkedAt: checkedAtIso,
      error: 'OPENROUTER_API_KEY is not configured in server environment variables.',
      errorLog: [...providerErrorLogs.openrouter],
      source: catalog.source,
    };
  }

  const verification = getFreshProviderVerification('openrouter');
  let status: ProviderConnectionState = 'configured';
  let errorMsg = keyCheck?.error;
  if (!keyCheck?.ok) {
    status = 'error';
  } else if (verification?.verified) {
    status = 'connected';
    errorMsg = undefined;
  } else if (verification && !verification.verified && verification.error) {
    status = 'error';
    errorMsg = verification.error;
  } else {
    status = 'configured';
  }

  return {
    id: 'openrouter',
    name: meta.name,
    badge: 'Free & Paid Models',
    description: meta.description,
    envVarName: meta.envVarName,
    configured: true,
    status,
    generationVerified: Boolean(verification?.verified && keyCheck?.ok),
    lastTestedAt: verification ? new Date(verification.testedAtMs).toISOString() : null,
    ...(verification?.verified ? { lastVerifiedModel: verification.model } : {}),
    defaultModel: resolvedDefault.modelId,
    activeModel: verification?.verified ? verification.model : resolvedDefault.modelId,
    models: catalog.models,
    freeModelsCount: catalog.freeModelsCount,
    paidModelsCount: catalog.paidModelsCount,
    latencyMs: verification?.latencyMs ?? keyCheck?.latencyMs ?? 0,
    checkedAt: checkedAtIso,
    ...(errorMsg ? { error: errorMsg } : {}),
    errorLog: [...providerErrorLogs.openrouter],
    source: catalog.source,
  };
}

async function getCloudflareProviderStatus(
  forceRefresh: boolean = false
): Promise<AIProviderStatusInfo> {
  const cfg = getCloudflareConfig();
  const dailyUsage = getCloudflareDailyUsage();
  const meta = AI_PROVIDER_METADATA.cloudflare;
  const checkedAtIso = new Date().toISOString();

  if (!cfg.enabled) {
    return {
      id: 'cloudflare',
      name: meta.name,
      badge: 'Edge Workers AI',
      description: meta.description,
      envVarName: meta.envVarName,
      configured: false,
      status: 'not_configured',
      generationVerified: false,
      defaultModel: '',
      activeModel: '',
      models: [],
      freeModelsCount: 0,
      paidModelsCount: 0,
      latencyMs: 0,
      checkedAt: checkedAtIso,
      error: 'Cloudflare Workers AI is disabled via CLOUDFLARE_ENABLED=false.',
      errorLog: [...providerErrorLogs.cloudflare],
      source: 'catalog',
      enabled: false,
      allowPaidModels: cfg.allowPaid,
      dailyUsage,
    };
  }

  if (!cfg.accountIdConfigured || !cfg.apiTokenConfigured) {
    return {
      id: 'cloudflare',
      name: meta.name,
      badge: 'Edge Workers AI',
      description: meta.description,
      envVarName: meta.envVarName,
      configured: false,
      status: 'not_configured',
      generationVerified: false,
      defaultModel: '',
      activeModel: '',
      models: [],
      freeModelsCount: 0,
      paidModelsCount: 0,
      latencyMs: 0,
      checkedAt: checkedAtIso,
      error: 'CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is missing on the server.',
      errorLog: [...providerErrorLogs.cloudflare],
      source: 'catalog',
      enabled: true,
      allowPaidModels: cfg.allowPaid,
      dailyUsage,
    };
  }

  const catalog = await fetchCloudflareCatalogCached({ forceRefresh });
  const resolvedDefault = resolveSafeModelForProvider('cloudflare', catalog.models, '', {
    allowPaidExplicit: cfg.allowPaid,
    requireInCatalog: true,
  });
  const verification = getFreshProviderVerification('cloudflare');

  let status: ProviderConnectionState = 'configured';
  let errorMsg = catalog.error;
  if (!catalog.ok) {
    status = 'error';
  } else if (verification?.verified) {
    status = 'connected';
    errorMsg = undefined;
  } else if (verification && !verification.verified && verification.error) {
    status = 'error';
    errorMsg = verification.error;
  } else {
    status = 'configured';
  }

  const cfPerf = getLatestCloudflarePerformance();
  return {
    id: 'cloudflare',
    name: meta.name,
    badge: 'Edge Workers AI',
    description: meta.description,
    envVarName: meta.envVarName,
    configured: true,
    status,
    generationVerified: Boolean(verification?.verified && catalog.ok),
    lastTestedAt: verification ? new Date(verification.testedAtMs).toISOString() : null,
    ...(verification?.verified ? { lastVerifiedModel: verification.model } : {}),
    defaultModel: resolvedDefault.modelId,
    activeModel: verification?.verified ? verification.model : resolvedDefault.modelId,
    models: catalog.models,
    freeModelsCount: catalog.models.filter((m) => m.isFree).length,
    paidModelsCount: catalog.paidModelsCount,
    latencyMs: verification?.latencyMs ?? catalog.latencyMs,
    ...(cfPerf ? { latencyBreakdown: cfPerf } : {}),
    checkedAt: checkedAtIso,
    ...(errorMsg ? { error: errorMsg } : {}),
    errorLog: [...providerErrorLogs.cloudflare],
    source: catalog.source,
    enabled: cfg.enabled,
    allowPaidModels: cfg.allowPaid,
    dailyUsage,
  };
}

async function getAllProviderStatuses(
  forceRefresh: boolean = false,
  requestedGeminiModel?: string
): Promise<{
  providers: Record<AIProviderId, AIProviderStatusInfo>;
  geminiProbeOk: boolean;
  checkedAtIso: string;
}> {
  const [geminiRes, groqStatus, openRouterStatus, cloudflareStatus] = await Promise.all([
    getGeminiProviderStatus(forceRefresh, requestedGeminiModel),
    getGroqProviderStatus(forceRefresh),
    getOpenRouterProviderStatus(forceRefresh),
    getCloudflareProviderStatus(forceRefresh),
  ]);

  return {
    providers: {
      gemini: geminiRes.statusInfo,
      groq: groqStatus,
      openrouter: openRouterStatus,
      cloudflare: cloudflareStatus,
    },
    geminiProbeOk: geminiRes.geminiProbeOk,
    checkedAtIso: geminiRes.checkedAtIso,
  };
}

interface OpenAIMessagePart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

function buildOpenAICompatibleMessages(params: {
  provider: 'groq' | 'openrouter';
  modelId: string;
  supportsVision: boolean;
  systemInstruction: string;
  messages?: any[];
  currentTextPrompt: string;
  imageData?: string;
  imageMimeType?: string;
}): Array<{ role: 'system' | 'user' | 'assistant'; content: string | OpenAIMessagePart[] }> {
  if (params.imageData && !params.supportsVision) {
    const err: any = new Error(
      `The selected ${AI_PROVIDER_METADATA[params.provider].name} model (${params.modelId}) does not support image inputs. Choose a vision-capable model or switch to Google Gemini.`
    );
    err.status = 400;
    throw err;
  }

  const out: Array<{ role: 'system' | 'user' | 'assistant'; content: string | OpenAIMessagePart[] }> = [
    { role: 'system', content: params.systemInstruction },
  ];

  if (Array.isArray(params.messages)) {
    for (const msg of params.messages.slice(-6)) {
      if (!msg?.content || msg.isError) continue;
      out.push({
        role: msg.role === 'user' ? 'user' : 'assistant',
        content: String(msg.content),
      });
    }
  }

  let finalContent: string | OpenAIMessagePart[] = params.currentTextPrompt;
  if (params.imageData && typeof params.imageData === 'string') {
    const imageUrl = params.imageData.startsWith('data:')
      ? params.imageData
      : `data:${params.imageMimeType || 'image/jpeg'};base64,${params.imageData}`;
    finalContent = [
      { type: 'image_url', image_url: { url: imageUrl } },
      { type: 'text', text: params.currentTextPrompt },
    ];
  }

  const last = out[out.length - 1];
  if (
    last &&
    last.role === 'user' &&
    typeof last.content === 'string' &&
    last.content === params.currentTextPrompt &&
    typeof finalContent === 'string'
  ) {
    out[out.length - 1] = { role: 'user', content: finalContent };
  } else {
    out.push({ role: 'user', content: finalContent });
  }

  return out;
}

function getOpenAICompatibleEndpointConfig(
  provider: 'groq' | 'openrouter',
  apiKey: string
): { url: string; headers: Record<string, string> } {
  if (provider === 'groq') {
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
    };
  }
  return {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': process.env.APP_URL || 'https://aadesh-ai.vercel.app',
      'X-Title': 'Aadesh AI',
    },
  };
}

async function callOpenAICompatibleCompletion(params: {
  provider: 'groq' | 'openrouter';
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string | OpenAIMessagePart[] }>;
  temperature?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  allowFreeRouterFallback?: boolean;
}): Promise<{ text: string; modelUsed: string }> {
  const { url, headers } = getOpenAICompatibleEndpointConfig(params.provider, params.apiKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs || 22000);

  try {
    const bodyPayload: Record<string, any> = {
      model: params.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.5,
      stream: false,
    };
    if (params.jsonMode) {
      bodyPayload.response_format = { type: 'json_object' };
    }

    let res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyPayload),
      signal: controller.signal,
    });

    // Some OpenRouter models reject response_format json_object with HTTP 400; retry cleanly without json_object flag
    if (!res.ok && res.status === 400 && params.jsonMode) {
      delete bodyPayload.response_format;
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });
    }

    // If a specific OpenRouter :free model has no upstream endpoints (HTTP 404), retry once with OpenRouter's free router
    if (
      !res.ok &&
      res.status === 404 &&
      params.provider === 'openrouter' &&
      params.allowFreeRouterFallback &&
      params.model !== 'openrouter/free'
    ) {
      bodyPayload.model = 'openrouter/free';
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });
    }

    if (!res.ok) {
      let errText = `${AI_PROVIDER_METADATA[params.provider].name} HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        errText = errJson?.error?.message || errJson?.message || errText;
      } catch {}
      const classified = classifyProviderError(params.provider, res.status, sanitizeErrorMessage(errText));
      const err: any = new Error(classified.message);
      err.status = classified.httpStatus;
      err.providerCode = classified.code;
      throw err;
    }

    const data = await res.json();
    const contentRaw = data?.choices?.[0]?.message?.content;
    const text =
      typeof contentRaw === 'string'
        ? contentRaw
        : Array.isArray(contentRaw)
        ? contentRaw.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('')
        : '';

    if (!text.trim()) {
      throw new Error(`${AI_PROVIDER_METADATA[params.provider].name} returned an empty response.`);
    }

    return {
      text,
      modelUsed: String(data?.model || params.model),
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error(
        `${AI_PROVIDER_METADATA[params.provider].name} request timed out. Please retry.`
      );
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function streamOpenAICompatibleCompletion(params: {
  provider: 'groq' | 'openrouter';
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string | OpenAIMessagePart[] }>;
  temperature?: number;
  allowFreeRouterFallback?: boolean;
  onChunk: (chunk: string) => void;
  isAborted: () => boolean;
}): Promise<{ modelUsed: string; totalChars: number }> {
  const { url, headers } = getOpenAICompatibleEndpointConfig(params.provider, params.apiKey);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);

  try {
    let activeModel = params.model;
    let res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: activeModel,
        messages: params.messages,
        temperature: params.temperature ?? 0.5,
        stream: true,
      }),
      signal: controller.signal,
    });

    if (
      (!res.ok || !res.body) &&
      res.status === 404 &&
      params.provider === 'openrouter' &&
      params.allowFreeRouterFallback &&
      activeModel !== 'openrouter/free'
    ) {
      activeModel = 'openrouter/free';
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: activeModel,
          messages: params.messages,
          temperature: params.temperature ?? 0.5,
          stream: true,
        }),
        signal: controller.signal,
      });
    }

    if (!res.ok || !res.body) {
      let errText = `${AI_PROVIDER_METADATA[params.provider].name} HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        errText = errJson?.error?.message || errJson?.message || errText;
      } catch {}
      const classified = classifyProviderError(params.provider, res.status, sanitizeErrorMessage(errText));
      const err: any = new Error(classified.message);
      err.status = classified.httpStatus;
      err.providerCode = classified.code;
      throw err;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let totalChars = 0;
    let modelUsed = activeModel;

    while (!params.isAborted()) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') {
          return { modelUsed, totalChars };
        }
        try {
          const parsed = JSON.parse(payload);
          if (parsed?.error?.message) {
            const classified = classifyProviderError(
              params.provider,
              Number(parsed.error.code) || 502,
              sanitizeErrorMessage(parsed.error.message)
            );
            const streamErr: any = new Error(classified.message);
            streamErr.status = classified.httpStatus;
            throw streamErr;
          }
          if (typeof parsed?.model === 'string' && parsed.model.trim()) {
            modelUsed = parsed.model.trim();
          }
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            totalChars += delta.length;
            params.onChunk(delta);
          }
        } catch (parseErr: any) {
          if (parseErr?.status) throw parseErr;
        }
      }
    }

    return { modelUsed, totalChars };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error(
        `${AI_PROVIDER_METADATA[params.provider].name} stream timed out. Please retry.`
      );
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// HEALTH & REAL-TIME MULTI-PROVIDER CONNECTION STATUS CHECK
app.get('/api/health', async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  try {
    const hasBearer = String(req.headers.authorization || '').startsWith('Bearer ');
    const authCheck = hasBearer ? await verifyFirebaseUserFromRequest(req) : null;
    const isHealthAuthenticated = Boolean(authCheck?.ok && authCheck.user);
    const forceRefresh = isHealthAuthenticated && (req.query.force === '1' || req.query.force === 'true');
    const requestedProvider = normalizeAIProviderId(req.query.provider);
    const requestedModelParam =
      requestedProvider === 'gemini' && typeof req.query.model === 'string' && req.query.model.trim()
        ? req.query.model.trim()
        : undefined;
    const { providers, geminiProbeOk, checkedAtIso } = await getAllProviderStatuses(
      forceRefresh,
      requestedModelParam
    );

    const activeInfo = providers[requestedProvider];
    const redactProvider = (info: AIProviderStatusInfo) => ({
      id: info.id,
      name: info.name,
      badge: info.badge,
      ...(isHealthAuthenticated ? { envVarName: info.envVarName } : {}),
      configured: info.configured,
      status: info.status,
      generationVerified: Boolean(info.generationVerified),
      lastTestedAt: info.lastTestedAt ?? null,
      ...(info.lastVerifiedModel ? { lastVerifiedModel: info.lastVerifiedModel } : {}),
      defaultModel: info.defaultModel,
      activeModel: info.activeModel,
      freeModelsCount: info.freeModelsCount,
      paidModelsCount: info.paidModelsCount,
      latencyMs: info.latencyMs,
      checkedAt: info.checkedAt,
      ...(isHealthAuthenticated && info.error ? { error: info.error } : {}),
      ...(isHealthAuthenticated ? { errorLog: info.errorLog || [] } : {}),
      ...(info.id === 'cloudflare'
        ? {
            enabled: info.enabled,
            allowPaidModels: info.allowPaidModels,
            dailyUsage: info.dailyUsage,
            latencyBreakdown: getLatestCloudflarePerformance() || undefined,
          }
        : {}),
    });

    const providerSummary = {
      gemini: redactProvider(providers.gemini),
      groq: redactProvider(providers.groq),
      openrouter: redactProvider(providers.openrouter),
      cloudflare: redactProvider(providers.cloudflare),
    };

    const cfPerf = getLatestCloudflarePerformance();
    if (cfPerf) {
      injectCloudflarePerformanceHeaders(res, cfPerf);
    }

    res.json({
      status: 'ok',
      authRequired: true,
      authenticatedHealth: isHealthAuthenticated,
      backendConnected: true,
      activeProvider: requestedProvider,
      activeProviderConfigured: activeInfo.configured,
      activeProviderVerified: Boolean(activeInfo.generationVerified),
      geminiConnected: geminiProbeOk,
      aiService: activeInfo.status,
      isLiveAI: activeInfo.status === 'connected' && Boolean(activeInfo.generationVerified),
      model: activeInfo.activeModel,
      fallbackModels: requestedProvider === 'gemini' ? getCandidateModels().filter((m) => m !== activeInfo.activeModel) : [],
      providers: providerSummary,
      cloudflarePerformance: cfPerf,
      ...(isHealthAuthenticated ? { connectionHistory: connectionHistory.slice(0, 30) } : {}),
      checkedAt: activeInfo.checkedAt || checkedAtIso,
      lastConnectedAt:
        lastSuccessfulProviderConnectedAt[requestedProvider] ||
        (activeInfo.generationVerified ? activeInfo.lastTestedAt ?? null : null) ||
        (requestedProvider === 'gemini' ? lastSuccessfulGeminiConnectedAt : null),
      latencyMs: activeInfo.latencyMs ?? 0,
      ...(isHealthAuthenticated && activeInfo.error ? { error: activeInfo.error } : {}),
      version: '2.6.0',
      platform: 'Aadesh AI',
    });
  } catch (err: any) {
    const errorName = err?.name || 'HealthCheckError';
    const safeError = sanitizeProviderSecretText(err?.message || err || 'Health probe failed');
    const stackLocation =
      typeof err?.stack === 'string'
        ? err.stack
            .split('\n')
            .find((l: string) => l.trim().startsWith('at ') && !l.includes('node_modules'))
            ?.trim() || 'unknown'
        : 'unknown';

    console.error(
      JSON.stringify({
        event: 'HEALTH_CHECK_ERROR',
        errorName,
        message: safeError,
        stackLocation,
        route: req.originalUrl || req.url,
        timestamp: new Date().toISOString(),
      })
    );

    res.status(200).json({
      status: 'ok',
      authRequired: true,
      backendConnected: true,
      activeProvider: 'gemini',
      activeProviderConfigured: false,
      activeProviderVerified: false,
      geminiConnected: false,
      aiService: 'degraded',
      isLiveAI: false,
      model: 'gemini-3.1-flash-lite',
      error: safeError,
      version: '2.6.0',
      platform: 'Aadesh AI',
      timestamp: new Date().toISOString(),
    });
  }
});

// FULL MULTI-PROVIDER STATUS & SUPPORTED MODEL CATALOGS (ZERO API KEYS EXPOSED)
app.get('/api/providers/status', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const forceRefresh = req.query.force === '1' || req.query.force === 'true';
  const { providers, checkedAtIso } = await getAllProviderStatuses(forceRefresh);
  res.json({
    ok: true,
    defaultProvider: 'gemini' as AIProviderId,
    providers,
    connectionHistory: connectionHistory.slice(0, 30),
    checkedAt: checkedAtIso,
  });
});

// LAST 3 SPECIFIC ERROR MESSAGES PER AI PROVIDER (ZERO API KEYS EXPOSED)
app.get('/api/providers/errors', requireAuthenticatedUser, (_req: Request, res: Response): void => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.json({
    ok: true,
    errors: {
      gemini: providerErrorLogs.gemini.slice(0, 3),
      groq: providerErrorLogs.groq.slice(0, 3),
      openrouter: providerErrorLogs.openrouter.slice(0, 3),
      cloudflare: providerErrorLogs.cloudflare.slice(0, 3),
    },
    checkedAt: new Date().toISOString(),
  });
});

app.get('/api/providers/models', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const provider = normalizeAIProviderId(req.query.provider);
  const forceRefresh = req.query.force === '1' || req.query.force === 'true';

  if (provider === 'groq') {
    const statusInfo = await getGroqProviderStatus(forceRefresh);
    res.json({
      ok: true,
      provider,
      configured: statusInfo.configured,
      status: statusInfo.status,
      defaultModel: statusInfo.defaultModel,
      models: statusInfo.models,
      freeModelsCount: statusInfo.freeModelsCount,
      paidModelsCount: statusInfo.paidModelsCount,
    });
    return;
  }

  if (provider === 'openrouter') {
    const statusInfo = await getOpenRouterProviderStatus(forceRefresh);
    res.json({
      ok: true,
      provider,
      configured: statusInfo.configured,
      status: statusInfo.status,
      defaultModel: statusInfo.defaultModel,
      models: statusInfo.models,
      freeModelsCount: statusInfo.freeModelsCount,
      paidModelsCount: statusInfo.paidModelsCount,
    });
    return;
  }

  if (provider === 'cloudflare') {
    const statusInfo = await getCloudflareProviderStatus(forceRefresh);
    res.json({
      ok: true,
      provider,
      configured: statusInfo.configured,
      enabled: statusInfo.enabled,
      status: statusInfo.status,
      defaultModel: statusInfo.defaultModel,
      models: statusInfo.models,
      freeModelsCount: statusInfo.freeModelsCount,
      paidModelsCount: statusInfo.paidModelsCount,
      dailyUsage: statusInfo.dailyUsage,
    });
    return;
  }

  const geminiRes = await getGeminiProviderStatus(forceRefresh);
  res.json({
    ok: true,
    provider: 'gemini',
    configured: geminiRes.statusInfo.configured,
    status: geminiRes.statusInfo.status,
    generationVerified: Boolean(geminiRes.statusInfo.generationVerified),
    defaultModel: geminiRes.statusInfo.defaultModel,
    models: geminiRes.statusInfo.models,
    freeModelsCount: geminiRes.statusInfo.freeModelsCount,
    paidModelsCount: 0,
  });
});

// REAL AI GENERATION CONNECTION TEST ENDPOINT (tests actual AI generation, not just key presence)
// NOTE: Cloudflare diagnostics are strictly owner-only via POST /api/admin/owner/cloudflare/test.
app.post('/api/providers/test', ...requireActiveProviderTestUser, async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const provider = normalizeAIProviderId(req.body?.provider);
  const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const meta = AI_PROVIDER_METADATA[provider];
  const startMs = Date.now();

  if (provider === 'cloudflare') {
    res.status(403).json({
      ok: false,
      provider,
      code: 'OWNER_ONLY_TEST',
      error: 'Cloudflare Workers AI connection diagnostics are restricted exclusively to the platform owner.',
    });
    return;
  }

  try {
    if (provider === 'gemini') {
      const ai = getGeminiClient();
      if (!ai) {
        const statusInfo = (await getGeminiProviderStatus(true)).statusInfo;
        res.status(400).json({
          ok: false,
          provider,
          configured: false,
          status: 'not_configured',
          generationVerified: false,
          error: `${meta.name} is not configured on the server. Set ${meta.envVarName} in environment variables.`,
          statusInfo,
        });
        return;
      }

      const resolved = resolveSafeModelForProvider('gemini', GEMINI_SUPPORTED_MODELS, requestedModel, {
        allowPaidExplicit: false,
      });
      const targetModel = resolved.modelId;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      let testResult: any = null;
      try {
        const thinkingCfg = getGeminiThinkingConfig(targetModel, ThinkingLevel.MINIMAL);
        testResult = await ai.models.generateContent({
          model: targetModel,
          contents: 'Reply with only the single word: OK',
          config: {
            ...thinkingCfg,
            abortSignal: controller.signal,
          },
        });
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          const timeoutErr: any = new Error(`Google Gemini (${targetModel}) request timed out after 10s.`);
          timeoutErr.status = 504;
          throw timeoutErr;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }

      const usedModel = targetModel;
      const replyPreview = String(testResult?.text || '').trim().slice(0, 80);
      if (!replyPreview) {
        throw new Error(`Google Gemini (${targetModel}) returned an empty test response.`);
      }

      const latencyMs = Date.now() - startMs;
      recordProviderGenerationResult('gemini', {
        verified: true,
        model: usedModel,
        latencyMs,
        source: 'test',
      });
      defaultKeyHealthCache = {
        checkedAtMs: Date.now(),
        geminiConnected: true,
        model: usedModel,
        latencyMs,
      };
      lastSuccessfulGeminiConnectedAt = new Date().toISOString();
      const statusInfo = (await getGeminiProviderStatus(false)).statusInfo;
      res.json({
        ok: true,
        provider,
        configured: true,
        status: 'connected',
        generationVerified: true,
        modelUsed: usedModel,
        latencyMs,
        replyPreview,
        message: `Verified real ${meta.name} generation on ${usedModel} (${latencyMs} ms).`,
        statusInfo,
        connectionHistory: connectionHistory.slice(0, 30),
      });
      return;
    }

    const apiKey = provider === 'groq' ? getGroqApiKey() : getOpenRouterApiKey();
    if (!apiKey) {
      const errMsg = `${meta.name} is not configured on the server. Set ${meta.envVarName} in environment variables.`;
      recordProviderGenerationResult(provider, {
        verified: false,
        model: requestedModel || meta.defaultModel,
        latencyMs: Date.now() - startMs,
        error: errMsg,
        code: 'MISSING_API_KEY',
        source: 'test',
      });
      const statusInfo =
        provider === 'groq'
          ? await getGroqProviderStatus(true)
          : await getOpenRouterProviderStatus(true);
      res.status(400).json({
        ok: false,
        provider,
        configured: false,
        status: 'not_configured',
        generationVerified: false,
        error: errMsg,
        statusInfo,
        connectionHistory: connectionHistory.slice(0, 30),
      });
      return;
    }

    let catalogModels: AIModelOption[];
    let catalogSource: 'live' | 'catalog';

    if (provider === 'groq') {
      const groqProbe = await fetchGroqModelsCached(apiKey, true);
      if (!groqProbe.ok) {
        const latencyMs = Date.now() - startMs;
        const errMsg = groqProbe.error || `${meta.name} model endpoint failed.`;
        recordProviderGenerationResult(provider, {
          verified: false,
          model: requestedModel || meta.defaultModel,
          latencyMs,
          error: errMsg,
          code: 'PROVIDER_ERROR',
          source: 'test',
        });
        const statusInfo = await getGroqProviderStatus(false);
        res.status(400).json({
          ok: false,
          provider,
          configured: true,
          status: 'error',
          generationVerified: false,
          latencyMs,
          error: errMsg,
          statusInfo,
          connectionHistory: connectionHistory.slice(0, 30),
        });
        return;
      }
      catalogModels = groqProbe.models;
      catalogSource = groqProbe.source;
    } else {
      const orCatalog = await fetchOpenRouterCatalogCached(true);
      catalogModels = orCatalog.models;
      catalogSource = orCatalog.source;
    }

    const resolvedModel = resolveSafeModelForProvider(
      provider,
      catalogModels,
      requestedModel,
      {
        allowPaidExplicit: Boolean(requestedModel),
        requireInCatalog: catalogSource === 'live',
      }
    );

    const { text, modelUsed } = await callOpenAICompatibleCompletion({
      provider,
      apiKey,
      model: resolvedModel.modelId,
      messages: [
        { role: 'system', content: 'Respond concisely.' },
        { role: 'user', content: 'Reply with only the single word: OK' },
      ],
      temperature: 0,
      jsonMode: false,
      timeoutMs: 14000,
      allowFreeRouterFallback: provider === 'openrouter' && resolvedModel.isFree,
    });

    const latencyMs = Date.now() - startMs;
    recordProviderGenerationResult(provider, {
      verified: true,
      model: modelUsed,
      latencyMs,
      source: 'test',
    });
    const statusInfo =
      provider === 'groq'
        ? await getGroqProviderStatus(false)
        : await getOpenRouterProviderStatus(false);

    res.json({
      ok: true,
      provider,
      configured: true,
      status: 'connected',
      generationVerified: true,
      modelUsed,
      latencyMs,
      replyPreview: text.trim().slice(0, 80),
      message: `Verified real ${meta.name} generation on ${modelUsed} (${latencyMs} ms).`,
      statusInfo,
      connectionHistory: connectionHistory.slice(0, 30),
    });
  } catch (err: any) {
    const latencyMs = Date.now() - startMs;
    const safeError = sanitizeErrorMessage(err);
    const classified = classifyProviderError(provider, Number(err?.status) || 502, safeError);
    recordProviderGenerationResult(provider, {
      verified: false,
      model: requestedModel || meta.defaultModel,
      latencyMs,
      error: classified.message,
      code: classified.code,
      source: 'test',
    });
    const statusInfo =
      provider === 'gemini'
        ? (await getGeminiProviderStatus(false)).statusInfo
        : provider === 'groq'
        ? await getGroqProviderStatus(false)
        : await getOpenRouterProviderStatus(false);

    res.status(classified.httpStatus).json({
      ok: false,
      provider,
      configured: true,
      status: 'error',
      generationVerified: false,
      code: classified.code,
      latencyMs,
      error: classified.message,
      statusInfo,
      connectionHistory: connectionHistory.slice(0, 30),
    });
  }
});

// AUTHENTICATED SESSION VERIFICATION ENDPOINT
app.get('/api/auth/session', requireAuthenticatedUser, async (req: Request, res: Response): Promise<void> => {
  const authUser = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser!;
  const security = await resolveAccountSecurityState({
    uid: authUser.uid,
    email: authUser.email,
    isOwnerAdmin: authUser.isOwnerAdmin,
  });
  res.json({
    authenticated: true,
    user: authUser,
    accountSecurity: {
      status: security.status,
      suspendedReason: security.suspendedReason,
      role: security.role,
      planTier: security.planTier,
      bonusCredits: security.bonusCredits,
    },
  });
});

// PLATFORM EXTENSIONS (Usage Ledger, Notifications, Billing, Sessions, Support, Owner Telemetry/Flags)
registerPlatformApiExtensions(app, {
  requireAuthenticatedUser,
  requireAadeshAdmin,
  invalidateTokenCache: invalidateAuthTokenCacheForUid,
});

// 1. CHAT & MULTIMODAL ENDPOINT (Google Gemini, Groq, OpenRouter)
app.post('/api/chat', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  const requestedProvider = normalizeAIProviderId(req.body?.aiProvider);
  const requestedModel = typeof req.body?.aiModel === 'string' ? req.body.aiModel.trim() : '';

  const payloadCheck = validateChatPayloadBounds(req.body);
  if (!payloadCheck.ok) {
    res.status(400).json({ ok: false, code: 'INVALID_INPUT', error: payloadCheck.error, isLiveAI: false, retryable: false });
    return;
  }

  const authUser = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser;
  const rawRequestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  const cleanRequestId = rawRequestId.length >= 4 ? rawRequestId.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 96) : '';
  const idempotencyDocId = cleanRequestId
    ? `${String(authUser?.uid || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_')}_chat_${cleanRequestId}`
    : '';
  let idempotencyAcquired = false;

  if (idempotencyDocId) {
    try {
      const lock = await resolveQuotaStore().acquireIdempotency({
        docId: idempotencyDocId,
        uid: String(authUser?.uid || 'anon'),
        key: cleanRequestId,
        scope: 'chat',
      });
      if (lock.state === 'completed' && lock.result && typeof lock.result === 'object') {
        res.json({
          ...(lock.result as Record<string, any>),
          requestId: cleanRequestId,
          idempotentReplay: true,
        });
        return;
      }
      if (lock.state === 'pending') {
        res.status(409).json({
          ok: false,
          code: 'DUPLICATE_REQUEST_IN_PROGRESS',
          error: 'Duplicate request is already in progress. Please wait for it to finish.',
          requestId: cleanRequestId,
          retryable: true,
        });
        return;
      }
      idempotencyAcquired = true;
    } catch {
      // Non-fatal if idempotency store is unavailable
    }
  }

  let usageCtx: ActiveUsageContext | null = null;
  const chatInputPrompt = String(req.body?.currentMessage || req.body?.attachmentContent || '');

  const sendChatSuccess = async (payload: Record<string, any>) => {
    const finalPayload = {
      ...payload,
      ...(cleanRequestId ? { requestId: cleanRequestId } : {}),
    };
    if (usageCtx) {
      await finalizeMeteredUsage(usageCtx, {
        success: true,
        route: '/api/chat',
        provider: payload.provider,
        modelUsed: payload.modelUsed,
        inputText: chatInputPrompt,
        outputText: String(payload.reply || ''),
        statusCode: 200,
      });
      usageCtx = null;
    }
    if (payload.failoverOccurred && authUser?.uid) {
      void emitNotification({
        userId: authUser.uid,
        category: 'provider_failover',
        priority: 'info',
        title: `Switched to ${String(payload.provider || 'fallback').toUpperCase()}`,
        message: `${String(payload.originalProvider || 'Primary')} hit rate limits (${payload.failoverReasonCode || '429'}). Replied seamlessly via ${payload.provider}.`,
        dedupeKey: `failover_${payload.originalProvider}_${payload.provider}_${new Date().toISOString().slice(0, 13)}`,
      });
    }
    if (idempotencyAcquired && idempotencyDocId) {
      await resolveQuotaStore()
        .completeIdempotency({ docId: idempotencyDocId, result: finalPayload })
        .catch(() => {});
      idempotencyAcquired = false;
    }
    res.json(finalPayload);
  };

  const releaseChatIdempotency = async (reason: string) => {
    if (usageCtx) {
      await finalizeMeteredUsage(usageCtx, {
        success: false,
        route: '/api/chat',
        statusCode: 502,
        errorCode: reason.slice(0, 64),
      });
      usageCtx = null;
    }
    if (idempotencyAcquired && idempotencyDocId) {
      idempotencyAcquired = false;
      await resolveQuotaStore()
        .failIdempotency({ docId: idempotencyDocId, error: reason })
        .catch(() => {});
    }
  };

  const chatCapabilityFeature: MeteredFeatureType =
    req.body?.capability === 'web_search' ? 'research' : 'ai_chat';
  const quotaGate = await reserveFeatureUsageOrRespond(req, res, chatCapabilityFeature);
  if (!quotaGate.ok) {
    await releaseChatIdempotency('QUOTA_EXCEEDED');
    return;
  }
  usageCtx = quotaGate.ctx;

  try {
    const {
      messages = [],
      currentMessage = '',
      imageData,
      imageMimeType = 'image/jpeg',
      attachmentName,
      attachmentContent,
      targetLanguage = 'en',
      aiResponseLanguage,
      autoDetectInputLanguage = false,
      translationEnabled = false,
      translationLanguage = 'ne',
      userLanguage = 'en',
      voicePersona = 'friendly',
      responseMode = 'balanced',
      capability = 'normal',
      astrologySystem = 'vedic',
      location,
      memoryContext,
    } = req.body;

    const effectiveResponseLang =
      typeof aiResponseLanguage === 'string' && aiResponseLanguage.trim()
        ? aiResponseLanguage.trim()
        : String(targetLanguage || 'en').trim() || 'en';
    const targetLangName = LANGUAGE_NAMES[effectiveResponseLang] || effectiveResponseLang;
    const translationLangCode =
      typeof translationLanguage === 'string' && translationLanguage.trim()
        ? translationLanguage.trim()
        : 'ne';
    const translationLangName = LANGUAGE_NAMES[translationLangCode] || translationLangCode;
    const shouldGenerateTranslation = Boolean(translationEnabled);
    const shouldAutoDetectInput = Boolean(autoDetectInputLanguage);

    const userLangName = LANGUAGE_NAMES[userLanguage] || userLanguage;
    const personaInstruction = PERSONA_TONES[voicePersona] || PERSONA_TONES.friendly;
    const memoryBlock = buildMemoryBlock(memoryContext);
    const isVoiceRequest = Boolean(req.body.isVoice);
    const capabilityConfig = resolveChatCapabilityConfig({
      capability,
      requestedModel,
      astrologySystem,
      targetLangName,
      locationName: location?.name,
    });
    const modeDirective =
      isVoiceRequest
        ? 'RESPONSE MODE (VOICE ASSISTANT FAST): Provide a concise, clear, natural spoken response (1 to 3 short sentences max) that can be read aloud fast within 1-2 seconds. Do not use code blocks, large tables, or long lists.'
        : responseMode === 'fast'
        ? 'RESPONSE MODE (FAST): Be crisp, direct, and concise. Give the exact answer immediately with minimal filler.'
        : responseMode === 'detailed'
        ? 'RESPONSE MODE (DETAILED): Provide thorough, structured, step-by-step explanations with clear examples, edge cases, and key takeaways.'
        : 'RESPONSE MODE (BALANCED): Be well-structured, natural, and appropriately thorough without unnecessary verbosity.';

    const strictLanguageInstruction = shouldAutoDetectInput
      ? `LANGUAGE RULE (AUTO-DETECT INPUT): Automatically detect the language of the user's message and reply naturally in that same language unless they explicitly ask for a different language. If uncertain, default to ${targetLangName} (${effectiveResponseLang}). Preserve clean Markdown formatting and programming code blocks without translating code keywords.`
      : `STRICT LANGUAGE COMPLIANCE RULE: You MUST write your entire conversational response strictly in ${targetLangName} (${effectiveResponseLang}). If selected language is English ('en'), write in English. If Nepali ('ne'), write in natural, fluent Nepali. Never unexpectedly reply in another language unless the user explicitly asks you to translate or write in another language. Preserve clean Markdown formatting and do not translate code syntax or technical identifiers.`;

    const systemInstruction = `You are Aadesh AI ("One AI. Endless Possibilities.", created by Aadesh Jaisi), a professional global all-in-one AI assistant.
Provide accurate, natural, helpful answers including step-by-step explanations, programming assistance with clean markdown code blocks, study guidance, multilingual help, and image analysis.
${strictLanguageInstruction}
${modeDirective}
${capabilityConfig.capabilityInstruction ? `\n${capabilityConfig.capabilityInstruction}\n` : ''}
SUGGESTION RULE: For "suggestedQuestions", provide 3 short, context-aware follow-up action buttons tailored to this conversation (e.g., "Explain in more detail", "Give an example", "Summarize", or a specific follow-up).

User UI language: ${userLangName} (${userLanguage}).
Primary AI response language: ${targetLangName} (${effectiveResponseLang}).
${shouldGenerateTranslation ? `Secondary translation target language: ${translationLangName} (${translationLangCode}).` : ''}
${location?.name ? `Current Geotag location: ${location.name} (${location.lat ?? 'N/A'}, ${location.lng ?? 'N/A'}).` : ''}
Tone requirement: ${personaInstruction}${memoryBlock}`;

    let promptText =
      (typeof currentMessage === 'string' && currentMessage.trim()) ||
      (imageData
        ? 'Please inspect and analyze this image, translate visible text, and describe the scene.'
        : attachmentName
          ? `Please analyze the attached file (${attachmentName}).`
          : 'Hello');

    if (attachmentName && typeof attachmentContent === 'string' && attachmentContent.trim()) {
      const safeAttachment = attachmentContent.slice(0, 24000);
      promptText += `\n\n[Attached File: ${String(attachmentName).slice(0, 120)}]\n\`\`\`\n${safeAttachment}\n\`\`\``;
    }

    if (location?.name) {
      promptText += `\n[Geotag Location Context: ${location.name}]`;
    }

    // ---- Provider execution loop with automatic failover (Gemini -> Groq -> OpenRouter) ----
    const isAutoFailover = req.body?.autoFailover !== false;
    const { orderedCandidates, skippedDueToCooldown } = resolveOrderedFailoverCandidates({
      preferredProvider: requestedProvider,
      autoFailoverEnabled: isAutoFailover,
      isConfigured: isProviderConfiguredOnServer,
      cooldowns: providerFailoverCooldowns,
    });

    if (orderedCandidates.length === 0) {
      const meta = AI_PROVIDER_METADATA[requestedProvider];
      await releaseChatIdempotency(`${meta.name} not configured`);
      res.status(400).json({
        error: `${meta.name} is not configured on the server. Set ${meta.envVarName} in environment variables.`,
        provider: requestedProvider,
        providerNotConfigured: true,
        isLiveAI: false,
        retryable: false,
      });
      return;
    }

    let lastFailoverError: any = null;
    let firstFailedInfo: {
      failedProvider: AIProviderId;
      failedModel?: string;
      reasonCode: string;
      errorMessage: string;
    } | null = skippedDueToCooldown.includes(requestedProvider)
      ? {
          failedProvider: requestedProvider,
          failedModel: requestedModel || AI_PROVIDER_METADATA[requestedProvider].defaultModel,
          reasonCode: 'COOLDOWN_ACTIVE',
          errorMessage: 'Preferred provider temporarily in cooldown after rate limit/overload.',
        }
      : null;

    for (let pIdx = 0; pIdx < orderedCandidates.length; pIdx++) {
      const activeProviderToTry = orderedCandidates[pIdx];

      // 0. Cloudflare Workers AI execution (4th fallback)
      if (activeProviderToTry === 'cloudflare') {
        if (!isCloudflareConfiguredAndEnabled()) continue;
        let attemptedModel = activeProviderToTry === requestedProvider ? requestedModel : '';

        try {
          const cfHistory: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
            {
              role: 'system',
              content: `${systemInstruction}

Return valid JSON matching this schema:
{
  "reply": "Accurate, helpful response in clean markdown.",
  "translation": ${shouldGenerateTranslation ? `"Natural translation of reply into ${translationLangName}."` : '""'},
  "detectedLanguage": "ISO 639-1 code of user input (e.g. en, ne, hi, es)",
  "sentiment": "positive | curious | inquiry | urgent | neutral",
  "suggestedQuestions": ["short follow-up 1", "short follow-up 2", "short follow-up 3"]
}`,
            },
          ];
          if (Array.isArray(messages)) {
            for (const msg of messages.slice(-6)) {
              if (!msg?.content || msg.isError) continue;
              cfHistory.push({
                role: msg.role === 'user' ? 'user' : 'assistant',
                content: String(msg.content),
              });
            }
          }
          const lastCf = cfHistory[cfHistory.length - 1];
          if (lastCf && lastCf.role === 'user' && lastCf.content === promptText) {
            cfHistory[cfHistory.length - 1] = { role: 'user', content: promptText };
          } else {
            cfHistory.push({ role: 'user', content: promptText });
          }

          const cfResult = await callCloudflareChatCompletion({
            requestedModel: activeProviderToTry === requestedProvider ? requestedModel : undefined,
            messages: cfHistory,
            temperature: 0.5,
            maxTokens: 768,
            requiresVision: Boolean(imageData),
            timeoutMs: 24000,
            res,
          });
          attemptedModel = cfResult.modelUsed;
          const latencyMs = Date.now() - startTime;
          recordProviderGenerationResult('cloudflare', {
            verified: true,
            model: cfResult.modelUsed,
            latencyMs,
            source: 'chat',
          });
          providerFailoverCooldowns.delete('cloudflare');

          const isFailover = activeProviderToTry !== requestedProvider;
          if (isFailover && firstFailedInfo) {
            recordFailoverEvent({
              failedProvider: firstFailedInfo.failedProvider,
              failedModel: firstFailedInfo.failedModel,
              reasonCode: firstFailedInfo.reasonCode,
              errorMessage: firstFailedInfo.errorMessage,
              fallbackProvider: 'cloudflare',
              fallbackModel: cfResult.modelUsed,
              success: true,
              endpoint: '/api/chat',
              latencyMs,
            });
          }

          let parsed: Record<string, any> = {};
          try {
            parsed = extractJsonText(cfResult.text);
          } catch {}

          await sendChatSuccess({
            reply: parsed.reply || cfResult.text,
            translation: shouldGenerateTranslation ? (parsed.translation || '') : '',
            detectedLanguage: parsed.detectedLanguage || effectiveResponseLang,
            sentiment: parsed.sentiment || 'positive',
            suggestedQuestions:
              Array.isArray(parsed.suggestedQuestions) && parsed.suggestedQuestions.length > 0
                ? parsed.suggestedQuestions
                : ['Explain in more detail', 'Give a practical example', 'Summarize the key points'],
            geotagInsights: parsed.geotagInsights || undefined,
            latencyMs,
            isLiveAI: true,
            provider: 'cloudflare',
            modelUsed: cfResult.modelUsed,
            capability: capabilityConfig.capability,
            generatedAt: new Date().toISOString(),
            status: 'completed',
            ...(isFailover
              ? {
                  failoverOccurred: true,
                  originalProvider: requestedProvider,
                  failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                }
              : {}),
          });
          return;
        } catch (cfErr: any) {
          lastFailoverError = cfErr;
          const isEligible = isProviderFailoverEligibleError(cfErr);
          const reasonCode = extractFailoverReasonCode(cfErr);
          const safeErrText = sanitizeErrorMessage(cfErr);
          recordProviderGenerationResult('cloudflare', {
            verified: false,
            model: attemptedModel || 'cloudflare-catalog',
            latencyMs: Date.now() - startTime,
            error: safeErrText,
            code: reasonCode,
            source: 'chat',
          });

          if (!isEligible || !isAutoFailover) {
            throw cfErr;
          }

          providerFailoverCooldowns.set('cloudflare', Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
          if (!firstFailedInfo) {
            firstFailedInfo = {
              failedProvider: 'cloudflare',
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
            };
          }

          if (pIdx === orderedCandidates.length - 1) {
            recordFailoverEvent({
              failedProvider: 'cloudflare',
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
              fallbackProvider: null,
              success: false,
              endpoint: '/api/chat',
              latencyMs: Date.now() - startTime,
            });
            break;
          }
          continue;
        }
      }

      // 1. Groq or OpenRouter execution
      if (activeProviderToTry === 'groq' || activeProviderToTry === 'openrouter') {
        const apiKey = activeProviderToTry === 'groq' ? getGroqApiKey() : getOpenRouterApiKey();
        if (!apiKey) continue;
        let attemptedModel = AI_PROVIDER_METADATA[activeProviderToTry].defaultModel;

        try {
          const catalogResult =
            activeProviderToTry === 'groq'
              ? await fetchGroqModelsCached(apiKey)
              : await fetchOpenRouterCatalogCached();
          const targetModelParam = activeProviderToTry === requestedProvider ? requestedModel : undefined;
          const resolvedModel = resolveSafeModelForProvider(activeProviderToTry, catalogResult.models, targetModelParam, {
            allowPaidExplicit: activeProviderToTry === requestedProvider && Boolean(requestedModel),
            requireInCatalog: catalogResult.source === 'live',
          });
          attemptedModel = resolvedModel.modelId;
          const supportsVision = Boolean(
            resolvedModel.modelInfo?.supportsVision ||
              /vision|vl|scout|maverick|gemma-3|gemma-4|mistral-small-3|gemini|gpt-4o|claude-3|claude-4|openrouter\/free/i.test(resolvedModel.modelId)
          );

          const jsonSystemInstruction = `${systemInstruction}

Return valid JSON matching this schema:
{
  "reply": "Accurate, helpful response in clean markdown.",
  "translation": ${shouldGenerateTranslation ? `"Natural translation of reply into ${translationLangName}."` : '""'},
  "detectedLanguage": "ISO 639-1 code of user input (e.g. en, ne, hi, es)",
  "sentiment": "positive | curious | inquiry | urgent | neutral",
  "suggestedQuestions": ["short follow-up 1", "short follow-up 2", "short follow-up 3"]
}`;

          const oaiMessages = buildOpenAICompatibleMessages({
            provider: activeProviderToTry,
            modelId: resolvedModel.modelId,
            supportsVision,
            systemInstruction: jsonSystemInstruction,
            messages,
            currentTextPrompt: promptText,
            imageData,
            imageMimeType,
          });

          const { text: rawText, modelUsed } = await callOpenAICompatibleCompletion({
            provider: activeProviderToTry,
            apiKey,
            model: resolvedModel.modelId,
            messages: oaiMessages,
            jsonMode: true,
            timeoutMs: 25000,
            allowFreeRouterFallback: activeProviderToTry === 'openrouter' && resolvedModel.isFree,
          });

          const latencyMs = Date.now() - startTime;
          recordProviderGenerationResult(activeProviderToTry, {
            verified: true,
            model: modelUsed,
            latencyMs,
            source: 'chat',
          });
          providerFailoverCooldowns.delete(activeProviderToTry);

          const isFailover = activeProviderToTry !== requestedProvider;
          if (isFailover && firstFailedInfo) {
            recordFailoverEvent({
              failedProvider: firstFailedInfo.failedProvider,
              failedModel: firstFailedInfo.failedModel,
              reasonCode: firstFailedInfo.reasonCode,
              errorMessage: firstFailedInfo.errorMessage,
              fallbackProvider: activeProviderToTry,
              fallbackModel: modelUsed,
              success: true,
              endpoint: '/api/chat',
              latencyMs,
            });
          }

          let parsed: Record<string, any> = {};
          try {
            parsed = extractJsonText(rawText);
          } catch {}

          await sendChatSuccess({
            reply: parsed.reply || rawText,
            translation: shouldGenerateTranslation ? (parsed.translation || '') : '',
            detectedLanguage: parsed.detectedLanguage || effectiveResponseLang,
            sentiment: parsed.sentiment || 'positive',
            suggestedQuestions:
              Array.isArray(parsed.suggestedQuestions) && parsed.suggestedQuestions.length > 0
                ? parsed.suggestedQuestions
                : ['Explain in more detail', 'Give a practical example', 'Summarize the key points'],
            geotagInsights: parsed.geotagInsights || undefined,
            latencyMs,
            isLiveAI: true,
            provider: activeProviderToTry,
            modelUsed,
            capability: capabilityConfig.capability,
            generatedAt: new Date().toISOString(),
            status: 'completed',
            ...(isFailover
              ? {
                  failoverOccurred: true,
                  originalProvider: requestedProvider,
                  failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                }
              : {}),
          });
          return;
        } catch (groqOrOrErr: any) {
          lastFailoverError = groqOrOrErr;
          const isEligible = isProviderFailoverEligibleError(groqOrOrErr);
          const reasonCode = extractFailoverReasonCode(groqOrOrErr);
          const safeErrText = sanitizeErrorMessage(groqOrOrErr);
          recordProviderGenerationResult(activeProviderToTry, {
            verified: false,
            model: attemptedModel,
            latencyMs: Date.now() - startTime,
            error: safeErrText,
            code: reasonCode,
            source: 'chat',
          });

          if (!isEligible || !isAutoFailover) {
            throw groqOrOrErr;
          }

          providerFailoverCooldowns.set(activeProviderToTry, Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
          if (!firstFailedInfo) {
            firstFailedInfo = {
              failedProvider: activeProviderToTry,
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
            };
          }

          if (pIdx === orderedCandidates.length - 1) {
            recordFailoverEvent({
              failedProvider: activeProviderToTry,
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
              fallbackProvider: null,
              success: false,
              endpoint: '/api/chat',
              latencyMs: Date.now() - startTime,
            });
            break;
          }
          console.warn(`[Auto-Failover] ${activeProviderToTry} (${reasonCode}), attempting next fallback:`, safeErrText);
          continue;
        }
      }

      // 2. Google Gemini execution
      const ai = getGeminiClient();
      if (!ai) continue;

      try {
        const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, any>> }> = [];
        if (Array.isArray(messages)) {
          for (const msg of messages.slice(-6)) {
            if (!msg?.content || msg.isError) continue;
            contents.push({
              role: msg.role === 'user' ? 'user' : 'model',
              parts: [{ text: String(msg.content) }],
            });
          }
        }

        const currentParts: Array<Record<string, any>> = [];
        if (imageData && typeof imageData === 'string') {
          const mimeMatch = imageData.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
          const detectedMime = mimeMatch ? mimeMatch[1] : imageMimeType;
          const cleanBase64 = imageData.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
          currentParts.push({
            inlineData: {
              mimeType: detectedMime,
              data: cleanBase64,
            },
          });
        }
        currentParts.push({ text: promptText });

        const lastContent = contents[contents.length - 1];
        if (
          lastContent &&
          lastContent.role === 'user' &&
          lastContent.parts?.[0]?.text === currentMessage
        ) {
          contents[contents.length - 1] = { role: 'user', parts: currentParts };
        } else {
          contents.push({ role: 'user', parts: currentParts });
        }

        const chatThinkingLevel =
          isVoiceRequest || responseMode === 'fast'
            ? ThinkingLevel.MINIMAL
            : capabilityConfig.capability === 'think_deeper'
            ? ThinkingLevel.HIGH
            : responseMode === 'detailed'
            ? ThinkingLevel.MEDIUM
            : capabilityConfig.preferredThinkingLevel;

        const targetGeminiModel =
          activeProviderToTry === requestedProvider && requestedModel
            ? requestedModel
            : capabilityConfig.preferredGeminiModel ||
              process.env.GEMINI_MODEL ||
              GEMINI_RELIABLE_OVERLOAD_MODEL;
        const configuredModel = sanitizeModelName(targetGeminiModel);
        const chatController = new AbortController();
        const chatTimer = setTimeout(() => chatController.abort(), 24000);
        req.on('close', () => chatController.abort());

        const schemaProperties: Record<string, any> = {
          reply: {
            type: Type.STRING,
            description: 'Accurate, helpful response in clean markdown.',
          },
          detectedLanguage: {
            type: Type.STRING,
            description: 'ISO 639-1 code of the user input (e.g. en, ne, hi, es).',
          },
          sentiment: {
            type: Type.STRING,
            description: 'One of: positive, curious, inquiry, urgent, neutral.',
          },
          suggestedQuestions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2 or 3 short relevant follow-up questions.',
          },
          geotagInsights: {
            type: Type.STRING,
            description: 'Optional brief note if location or photo context is relevant.',
          },
        };
        const requiredFields = ['reply', 'detectedLanguage', 'sentiment', 'suggestedQuestions'];
        if (shouldGenerateTranslation) {
          schemaProperties.translation = {
            type: Type.STRING,
            description: `Natural translation of reply into ${translationLangName}.`,
          };
          requiredFields.push('translation');
        }

        // CRITICAL GEMINI SDK RULE: Never combine tools: [{ googleSearch: {} }] with responseMimeType/responseSchema
        const executeChatWithModel = (targetModel: string) =>
          ai.models.generateContent({
            model: targetModel,
            contents,
            config: capabilityConfig.useGoogleSearch
              ? {
                  systemInstruction,
                  ...getGeminiThinkingConfig(targetModel, chatThinkingLevel),
                  tools: [{ googleSearch: {} }],
                  abortSignal: chatController.signal,
                }
              : {
                  systemInstruction,
                  ...getGeminiThinkingConfig(targetModel, chatThinkingLevel),
                  abortSignal: chatController.signal,
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: schemaProperties,
                    required: requiredFields,
                  },
                },
          });

        let modelUsed = configuredModel;
        let fallbackUsed = false;
        let fallbackFromModel: string | undefined = undefined;
        let fallbackReason: 'quota' | 'overload' | undefined = undefined;
        let response: Awaited<ReturnType<typeof ai.models.generateContent>>;
        try {
          try {
            response = await executeChatWithModel(configuredModel);
          } catch (primaryErr: any) {
            if (isNonFallbackClientError(primaryErr)) {
              throw primaryErr;
            }
            const isQuotaErr = isGeminiQuotaOrRateLimitError(primaryErr);
            const isOverloadErr = isTransientOverloadError(primaryErr);

            if (
              configuredModel !== GEMINI_QUOTA_FALLBACK_MODEL &&
              (isQuotaErr || isOverloadErr) &&
              !chatController.signal.aborted
            ) {
              await sleepAbortable(250, chatController.signal);
              modelUsed = GEMINI_QUOTA_FALLBACK_MODEL;
              fallbackUsed = true;
              fallbackFromModel = configuredModel;
              fallbackReason = isQuotaErr ? 'quota' : 'overload';
              response = await executeChatWithModel(GEMINI_QUOTA_FALLBACK_MODEL);
            } else {
              throw primaryErr;
            }
          }
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            const timeoutErr: any = new Error(`Google Gemini (${modelUsed}) request timed out.`);
            timeoutErr.status = 504;
            throw timeoutErr;
          }
          throw err;
        } finally {
          clearTimeout(chatTimer);
        }

        const latencyMs = Date.now() - startTime;
        const rawText = response.text || '';
        const groundingSources = capabilityConfig.useGoogleSearch
          ? extractGroundingSources(response)
          : [];
        recordProviderGenerationResult('gemini', {
          verified: true,
          model: modelUsed,
          latencyMs,
          source: 'chat',
        });
        providerFailoverCooldowns.delete('gemini');

        const isFailover = activeProviderToTry !== requestedProvider;
        if (isFailover && firstFailedInfo) {
          recordFailoverEvent({
            failedProvider: firstFailedInfo.failedProvider,
            failedModel: firstFailedInfo.failedModel,
            reasonCode: firstFailedInfo.reasonCode,
            errorMessage: firstFailedInfo.errorMessage,
            fallbackProvider: 'gemini',
            fallbackModel: modelUsed,
            success: true,
            endpoint: '/api/chat',
            latencyMs,
          });
        }

        let parsed: Record<string, any> = {};
        if (!capabilityConfig.useGoogleSearch) {
          try {
            parsed = extractJsonText(rawText);
          } catch {}
        }

        await sendChatSuccess({
          reply: parsed.reply || rawText,
          translation: shouldGenerateTranslation ? (parsed.translation || '') : '',
          detectedLanguage: parsed.detectedLanguage || effectiveResponseLang,
          sentiment: parsed.sentiment || 'positive',
          suggestedQuestions:
            Array.isArray(parsed.suggestedQuestions) && parsed.suggestedQuestions.length > 0
              ? parsed.suggestedQuestions
              : ['Explain in more detail', 'Give a practical example', 'Summarize the key points'],
          geotagInsights: parsed.geotagInsights || undefined,
          ...(groundingSources.length > 0 ? { sources: groundingSources } : {}),
          latencyMs,
          isLiveAI: true,
          provider: 'gemini',
          modelUsed,
          capability: capabilityConfig.capability,
          generatedAt: new Date().toISOString(),
          status: 'completed',
          ...(isFailover
            ? {
                failoverOccurred: true,
                originalProvider: requestedProvider,
                failoverReasonCode: firstFailedInfo?.reasonCode || '429',
              }
            : {}),
          ...(fallbackUsed
            ? { fallbackSwitched: true, fallbackUsed: true, fallbackFromModel, fallbackReason }
            : {}),
        });
        return;
      } catch (geminiErr: any) {
        lastFailoverError = geminiErr;
        const isEligible = isProviderFailoverEligibleError(geminiErr);
        const reasonCode = extractFailoverReasonCode(geminiErr);
        const safeErrText = sanitizeErrorMessage(geminiErr);
        const attemptedGemModel = sanitizeModelName(
          activeProviderToTry === requestedProvider && requestedModel
            ? requestedModel
            : process.env.GEMINI_MODEL || GEMINI_RELIABLE_OVERLOAD_MODEL
        );

        recordProviderGenerationResult('gemini', {
          verified: false,
          model: attemptedGemModel,
          latencyMs: Date.now() - startTime,
          error: safeErrText,
          code: reasonCode,
          source: 'chat',
        });

        if (!isEligible || !isAutoFailover) {
          throw geminiErr;
        }

        providerFailoverCooldowns.set('gemini', Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
        if (!firstFailedInfo) {
          firstFailedInfo = {
            failedProvider: 'gemini',
            failedModel: attemptedGemModel,
            reasonCode,
            errorMessage: safeErrText,
          };
        }

        if (pIdx === orderedCandidates.length - 1) {
          recordFailoverEvent({
            failedProvider: 'gemini',
            failedModel: attemptedGemModel,
            reasonCode,
            errorMessage: safeErrText,
            fallbackProvider: null,
            success: false,
            endpoint: '/api/chat',
            latencyMs: Date.now() - startTime,
          });
          break;
        }
        console.warn(`[Auto-Failover] Gemini (${reasonCode}), attempting next fallback provider:`, safeErrText);
        continue;
      }
    }

    await releaseChatIdempotency('ALL_PROVIDERS_UNAVAILABLE');
    res.status(429).json({
      error: 'All configured AI providers are temporarily unavailable due to rate limits or high demand. Please try again shortly.',
      code: 'ALL_PROVIDERS_UNAVAILABLE',
      provider: requestedProvider,
      latencyMs: Date.now() - startTime,
      isLiveAI: false,
      retryable: true,
    });
    return;
  } catch (err: any) {
    const safeError = sanitizeErrorMessage(err);
    await releaseChatIdempotency(safeError);
    recordServerError('/api/chat', safeError);
    console.error(`Error in /api/chat (${requestedProvider}):`, safeError);
    const classified = classifyProviderError(
      requestedProvider,
      Number(err?.status) || 502,
      safeError
    );
    recordProviderGenerationResult(requestedProvider, {
      verified: false,
      model: requestedModel || AI_PROVIDER_METADATA[requestedProvider].defaultModel,
      latencyMs: Date.now() - startTime,
      error: classified.message,
      code: classified.code,
      source: 'chat',
    });
    res.status(classified.httpStatus).json({
      error: classified.message,
      code: classified.code,
      provider: requestedProvider,
      latencyMs: Date.now() - startTime,
      isLiveAI: false,
      retryable: classified.httpStatus >= 500 || classified.httpStatus === 429,
    });
  }
});

// 1B. STREAMING CHAT ENDPOINT (SSE for Google Gemini, Groq, and OpenRouter)
app.post('/api/chat/stream', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  const requestedProvider = normalizeAIProviderId(req.body?.aiProvider);
  const requestedModel = typeof req.body?.aiModel === 'string' ? req.body.aiModel.trim() : '';

  const payloadCheck = validateChatPayloadBounds(req.body);
  if (!payloadCheck.ok) {
    res.status(400).json({ ok: false, code: 'INVALID_INPUT', error: payloadCheck.error, provider: requestedProvider });
    return;
  }

  const streamAuthUser = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser;
  const rawStreamRequestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  const cleanStreamRequestId =
    rawStreamRequestId.length >= 4
      ? rawStreamRequestId.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 96)
      : '';
  const streamIdempotencyDocId = cleanStreamRequestId
    ? `${String(streamAuthUser?.uid || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_')}_chat_stream_${cleanStreamRequestId}`
    : '';
  let streamIdempotencyAcquired = false;

  if (streamIdempotencyDocId) {
    try {
      const lock = await resolveQuotaStore().acquireIdempotency({
        docId: streamIdempotencyDocId,
        uid: String(streamAuthUser?.uid || 'anon'),
        key: cleanStreamRequestId,
        scope: 'chat_stream',
      });
      if (lock.state === 'pending') {
        res.status(409).json({
          ok: false,
          code: 'DUPLICATE_REQUEST_IN_PROGRESS',
          error: 'Duplicate stream request is already in progress. Please wait for it to finish.',
          requestId: cleanStreamRequestId,
          retryable: true,
        });
        return;
      }
      if (lock.state === 'completed' && lock.result && typeof lock.result === 'object') {
        const cached = lock.result as Record<string, any>;
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        if (typeof cached.reply === 'string' && cached.reply.length > 0) {
          res.write(`data: ${JSON.stringify({ chunk: cached.reply })}\n\n`);
        }
        res.write(
          `data: ${JSON.stringify({
            done: true,
            idempotentReplay: true,
            requestId: cleanStreamRequestId,
            modelUsed: cached.modelUsed,
            provider: cached.provider || requestedProvider,
            status: 'completed',
          })}\n\n`
        );
        res.end();
        return;
      }
      streamIdempotencyAcquired = true;
    } catch {
      // Non-fatal if idempotency store is unavailable
    }
  }

  let streamedReplyBuffer = '';
  let streamUsageCtx: ActiveUsageContext | null = null;
  const streamInputText = String(req.body?.currentMessage || req.body?.attachmentContent || '');

  const completeStreamIdempotency = async (meta: { provider: AIProviderId; modelUsed?: string }) => {
    if (streamUsageCtx) {
      await finalizeMeteredUsage(streamUsageCtx, {
        success: true,
        route: '/api/chat/stream',
        provider: meta.provider,
        modelUsed: meta.modelUsed,
        inputText: streamInputText,
        outputText: streamedReplyBuffer,
        statusCode: 200,
      });
      streamUsageCtx = null;
    }
    if (streamIdempotencyAcquired && streamIdempotencyDocId) {
      streamIdempotencyAcquired = false;
      await resolveQuotaStore()
        .completeIdempotency({
          docId: streamIdempotencyDocId,
          result: {
            reply: streamedReplyBuffer,
            provider: meta.provider,
            modelUsed: meta.modelUsed,
            requestId: cleanStreamRequestId,
          },
        })
        .catch(() => {});
    }
  };
  const releaseStreamIdempotency = async (reason: string) => {
    if (streamUsageCtx) {
      await finalizeMeteredUsage(streamUsageCtx, {
        success: false,
        route: '/api/chat/stream',
        statusCode: 502,
        errorCode: reason.slice(0, 64),
      });
      streamUsageCtx = null;
    }
    if (streamIdempotencyAcquired && streamIdempotencyDocId) {
      streamIdempotencyAcquired = false;
      await resolveQuotaStore()
        .failIdempotency({ docId: streamIdempotencyDocId, error: reason })
        .catch(() => {});
    }
  };

  const streamFeature: MeteredFeatureType =
    req.body?.capability === 'web_search' ? 'research' : 'ai_chat';
  const streamQuotaGate = await reserveFeatureUsageOrRespond(req, res, streamFeature);
  if (!streamQuotaGate.ok) {
    await releaseStreamIdempotency('QUOTA_EXCEEDED');
    return;
  }
  streamUsageCtx = streamQuotaGate.ctx;

  try {
    const {
      messages = [],
      currentMessage = '',
      imageData,
      imageMimeType = 'image/jpeg',
      attachmentName,
      attachmentContent,
      targetLanguage = 'en',
      aiResponseLanguage,
      autoDetectInputLanguage = false,
      userLanguage = 'en',
      voicePersona = 'friendly',
      responseMode = 'balanced',
      capability = 'normal',
      astrologySystem = 'vedic',
      location,
      memoryContext,
    } = req.body;

    const effectiveResponseLang =
      typeof aiResponseLanguage === 'string' && aiResponseLanguage.trim()
        ? aiResponseLanguage.trim()
        : String(targetLanguage || 'en').trim() || 'en';
    const targetLangName = LANGUAGE_NAMES[effectiveResponseLang] || effectiveResponseLang;
    const userLangName = LANGUAGE_NAMES[userLanguage] || userLanguage;
    const shouldAutoDetectInput = Boolean(autoDetectInputLanguage);
    const personaInstruction = PERSONA_TONES[voicePersona] || PERSONA_TONES.friendly;
    const memoryBlock = buildMemoryBlock(memoryContext);
    const isVoiceRequest = Boolean(req.body.isVoice);
    const streamCapabilityConfig = resolveChatCapabilityConfig({
      capability,
      requestedModel,
      astrologySystem,
      targetLangName,
      locationName: location?.name,
    });
    const modeDirective =
      isVoiceRequest
        ? 'Mode: VOICE ASSISTANT FAST. Provide a short, direct spoken answer (1-3 sentences max) ready for instant speech synthesis. Avoid code blocks and markdown tables.'
        : responseMode === 'fast'
        ? 'Mode: FAST & concise. Answer directly with crisp clarity.'
        : responseMode === 'detailed'
        ? 'Mode: DETAILED & deep. Provide comprehensive step-by-step reasoning and examples.'
        : 'Mode: BALANCED. Natural, clear, well-structured answers.';

    const strictLanguageInstruction = shouldAutoDetectInput
      ? `LANGUAGE RULE (AUTO-DETECT INPUT): Automatically detect the language of the user's message and reply naturally in that same language unless they explicitly ask for a different language. If uncertain, default to ${targetLangName} (${effectiveResponseLang}). Preserve clean Markdown formatting and programming code blocks without translating code syntax.`
      : `STRICT LANGUAGE COMPLIANCE RULE: You MUST output your conversational response strictly in ${targetLangName} (${effectiveResponseLang}). If selected language is English ('en'), write in English. If Nepali ('ne'), write in natural, fluent Nepali. Never unexpectedly reply in another language unless explicitly requested by the user. Preserve clean Markdown formatting and do not translate programming code syntax or technical identifiers unnecessarily.`;

    const systemInstruction = `You are Aadesh AI ("One AI. Endless Possibilities.", built by Aadesh Jaisi).
Answer naturally and clearly in clean Markdown.
${strictLanguageInstruction}
${modeDirective}
${streamCapabilityConfig.capabilityInstruction ? `\n${streamCapabilityConfig.capabilityInstruction}\n` : ''}
User UI language: ${userLangName} (${userLanguage}).
Primary AI response language: ${targetLangName} (${effectiveResponseLang}).
${location?.name ? `Location context: ${location.name}.` : ''}
Tone: ${personaInstruction}${memoryBlock}`;

    let promptText =
      (typeof currentMessage === 'string' && currentMessage.trim()) ||
      (imageData ? 'Inspect and explain this image clearly.' : attachmentName ? `Analyze ${attachmentName}.` : 'Hello');

    if (attachmentName && typeof attachmentContent === 'string' && attachmentContent.trim()) {
      promptText += `\n\n[Attached File: ${String(attachmentName).slice(0, 120)}]\n\`\`\`\n${attachmentContent.slice(0, 24000)}\n\`\`\``;
    }
    if (location?.name) promptText += `\n[Geotag: ${location.name}]`;

    // ---- Streaming Provider execution loop with automatic failover (Gemini -> Groq -> OpenRouter) ----
    const isAutoFailover = req.body?.autoFailover !== false;
    const { orderedCandidates, skippedDueToCooldown } = resolveOrderedFailoverCandidates({
      preferredProvider: requestedProvider,
      autoFailoverEnabled: isAutoFailover,
      isConfigured: isProviderConfiguredOnServer,
      cooldowns: providerFailoverCooldowns,
    });

    if (orderedCandidates.length === 0) {
      const meta = AI_PROVIDER_METADATA[requestedProvider];
      await releaseStreamIdempotency(`${meta.name} not configured`);
      res.status(400).json({
        error: `${meta.name} is not configured on the server. Set ${meta.envVarName} in environment variables.`,
        provider: requestedProvider,
        providerNotConfigured: true,
        isLiveAI: false,
      });
      return;
    }

    let clientAborted = false;
    req.on('close', () => {
      clientAborted = true;
    });

    const ensureSseHeaders = () => {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }
    };

    let totalStreamedChars = 0;
    let firstFailedInfo: {
      failedProvider: AIProviderId;
      failedModel?: string;
      reasonCode: string;
      errorMessage: string;
    } | null = skippedDueToCooldown.includes(requestedProvider)
      ? {
          failedProvider: requestedProvider,
          failedModel: requestedModel || AI_PROVIDER_METADATA[requestedProvider].defaultModel,
          reasonCode: 'COOLDOWN_ACTIVE',
          errorMessage: 'Preferred provider temporarily in cooldown after rate limit/overload.',
        }
      : null;

    for (let pIdx = 0; pIdx < orderedCandidates.length; pIdx++) {
      const activeProviderToTry = orderedCandidates[pIdx];
      const isFailover = activeProviderToTry !== requestedProvider;

      // 0. Cloudflare Workers AI Streaming (4th fallback)
      if (activeProviderToTry === 'cloudflare') {
        if (!isCloudflareConfiguredAndEnabled()) continue;
        let attemptedModel = activeProviderToTry === requestedProvider ? requestedModel : '';

        try {
          const cfMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
            { role: 'system', content: systemInstruction },
          ];
          if (Array.isArray(messages)) {
            for (const msg of messages.slice(-6)) {
              if (!msg?.content || msg.isError) continue;
              cfMessages.push({
                role: msg.role === 'user' ? 'user' : 'assistant',
                content: String(msg.content),
              });
            }
          }
          const lastCf = cfMessages[cfMessages.length - 1];
          if (lastCf && lastCf.role === 'user' && lastCf.content === promptText) {
            cfMessages[cfMessages.length - 1] = { role: 'user', content: promptText };
          } else {
            cfMessages.push({ role: 'user', content: promptText });
          }

          let sentFailoverNoticeInStream = false;
          const { modelUsed, totalChars } = await streamCloudflareChatCompletion({
            requestedModel: activeProviderToTry === requestedProvider ? requestedModel : undefined,
            messages: cfMessages,
            requiresVision: Boolean(imageData),
            res,
            onChunk: (chunk) => {
              if (clientAborted) return;
              ensureSseHeaders();
              if (isFailover && !sentFailoverNoticeInStream) {
                sentFailoverNoticeInStream = true;
                res.write(
                  `data: ${JSON.stringify({
                    failoverOccurred: true,
                    originalProvider: requestedProvider,
                    provider: 'cloudflare',
                    failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                    modelUsed: attemptedModel || undefined,
                  })}\n\n`
                );
              }
              totalStreamedChars += chunk.length;
              streamedReplyBuffer += chunk;
              res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
            },
            isAborted: () => clientAborted,
          });
          attemptedModel = modelUsed;

          if (clientAborted) {
            await releaseStreamIdempotency('Client aborted stream');
            if (res.headersSent) res.end();
            return;
          }
          if (totalChars === 0) {
            throw new Error('Cloudflare Workers AI returned an empty stream response.');
          }

          const latencyMs = Date.now() - startTime;
          recordProviderGenerationResult('cloudflare', {
            verified: true,
            model: modelUsed,
            latencyMs,
            source: 'chat',
          });
          providerFailoverCooldowns.delete('cloudflare');

          if (isFailover && firstFailedInfo) {
            recordFailoverEvent({
              failedProvider: firstFailedInfo.failedProvider,
              failedModel: firstFailedInfo.failedModel,
              reasonCode: firstFailedInfo.reasonCode,
              errorMessage: firstFailedInfo.errorMessage,
              fallbackProvider: 'cloudflare',
              fallbackModel: modelUsed,
              success: true,
              endpoint: '/api/chat/stream',
              latencyMs,
            });
          }

          await completeStreamIdempotency({ provider: 'cloudflare', modelUsed });
          ensureSseHeaders();
          res.write(
            `data: ${JSON.stringify({
              done: true,
              modelUsed,
              provider: 'cloudflare',
              ...(cleanStreamRequestId ? { requestId: cleanStreamRequestId } : {}),
              capability: streamCapabilityConfig.capability,
              generatedAt: new Date().toISOString(),
              status: 'completed',
              ...(isFailover
                ? {
                    failoverOccurred: true,
                    originalProvider: requestedProvider,
                    failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                  }
                : {}),
            })}\n\n`
          );
          res.end();
          return;
        } catch (cfStreamErr: any) {
          if (clientAborted) {
            await releaseStreamIdempotency('Client aborted stream');
            if (res.headersSent) res.end();
            return;
          }
          const safeErrText = sanitizeErrorMessage(cfStreamErr);
          const reasonCode = extractFailoverReasonCode(cfStreamErr);
          recordProviderGenerationResult('cloudflare', {
            verified: false,
            model: attemptedModel || 'cloudflare-catalog',
            latencyMs: Date.now() - startTime,
            error: safeErrText,
            code: reasonCode,
            source: 'chat',
          });

          if (totalStreamedChars > 0 || !isProviderFailoverEligibleError(cfStreamErr) || !isAutoFailover) {
            throw cfStreamErr;
          }

          providerFailoverCooldowns.set('cloudflare', Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
          if (!firstFailedInfo) {
            firstFailedInfo = {
              failedProvider: 'cloudflare',
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
            };
          }
          if (pIdx === orderedCandidates.length - 1) {
            recordFailoverEvent({
              failedProvider: 'cloudflare',
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
              fallbackProvider: null,
              success: false,
              endpoint: '/api/chat/stream',
              latencyMs: Date.now() - startTime,
            });
            break;
          }
          continue;
        }
      }

      // 1. Groq or OpenRouter Streaming
      if (activeProviderToTry === 'groq' || activeProviderToTry === 'openrouter') {
        const apiKey = activeProviderToTry === 'groq' ? getGroqApiKey() : getOpenRouterApiKey();
        if (!apiKey) continue;
        let attemptedModel = AI_PROVIDER_METADATA[activeProviderToTry].defaultModel;

        try {
          const catalogResult =
            activeProviderToTry === 'groq'
              ? await fetchGroqModelsCached(apiKey)
              : await fetchOpenRouterCatalogCached();
          const targetModelParam = activeProviderToTry === requestedProvider ? requestedModel : undefined;
          const resolvedModel = resolveSafeModelForProvider(activeProviderToTry, catalogResult.models, targetModelParam, {
            allowPaidExplicit: activeProviderToTry === requestedProvider && Boolean(requestedModel),
            requireInCatalog: catalogResult.source === 'live',
          });
          attemptedModel = resolvedModel.modelId;
          const supportsVision = Boolean(
            resolvedModel.modelInfo?.supportsVision ||
              /vision|vl|scout|maverick|gemma-3|gemma-4|mistral-small-3|gemini|gpt-4o|claude-3|claude-4|openrouter\/free/i.test(resolvedModel.modelId)
          );

          const oaiMessages = buildOpenAICompatibleMessages({
            provider: activeProviderToTry,
            modelId: resolvedModel.modelId,
            supportsVision,
            systemInstruction,
            messages,
            currentTextPrompt: promptText,
            imageData,
            imageMimeType,
          });

          let sentFailoverNoticeInStream = false;
          const { modelUsed, totalChars } = await streamOpenAICompatibleCompletion({
            provider: activeProviderToTry,
            apiKey,
            model: resolvedModel.modelId,
            messages: oaiMessages,
            allowFreeRouterFallback: activeProviderToTry === 'openrouter' && resolvedModel.isFree,
            onChunk: (chunk) => {
              if (clientAborted) return;
              ensureSseHeaders();
              if (isFailover && !sentFailoverNoticeInStream) {
                sentFailoverNoticeInStream = true;
                res.write(
                  `data: ${JSON.stringify({
                    failoverOccurred: true,
                    originalProvider: requestedProvider,
                    provider: activeProviderToTry,
                    failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                    modelUsed: resolvedModel.modelId,
                  })}\n\n`
                );
              }
              totalStreamedChars += chunk.length;
              streamedReplyBuffer += chunk;
              res.write(`data: ${JSON.stringify({ chunk })}\n\n`);
            },
            isAborted: () => clientAborted,
          });

          if (clientAborted) {
            await releaseStreamIdempotency('Client aborted stream');
            if (res.headersSent) res.end();
            return;
          }

          if (totalChars === 0) {
            throw new Error(`${AI_PROVIDER_METADATA[activeProviderToTry].name} returned an empty stream response.`);
          }

          const latencyMs = Date.now() - startTime;
          recordProviderGenerationResult(activeProviderToTry, {
            verified: true,
            model: modelUsed,
            latencyMs,
            source: 'chat',
          });
          providerFailoverCooldowns.delete(activeProviderToTry);

          if (isFailover && firstFailedInfo) {
            recordFailoverEvent({
              failedProvider: firstFailedInfo.failedProvider,
              failedModel: firstFailedInfo.failedModel,
              reasonCode: firstFailedInfo.reasonCode,
              errorMessage: firstFailedInfo.errorMessage,
              fallbackProvider: activeProviderToTry,
              fallbackModel: modelUsed,
              success: true,
              endpoint: '/api/chat/stream',
              latencyMs,
            });
          }

          await completeStreamIdempotency({ provider: activeProviderToTry, modelUsed });
          ensureSseHeaders();
          res.write(
            `data: ${JSON.stringify({
              done: true,
              modelUsed,
              provider: activeProviderToTry,
              ...(cleanStreamRequestId ? { requestId: cleanStreamRequestId } : {}),
              capability: streamCapabilityConfig.capability,
              generatedAt: new Date().toISOString(),
              status: 'completed',
              ...(isFailover
                ? {
                    failoverOccurred: true,
                    originalProvider: requestedProvider,
                    failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                  }
                : {}),
            })}\n\n`
          );
          res.end();
          return;
        } catch (err: any) {
          if (clientAborted) {
            await releaseStreamIdempotency('Client aborted stream');
            if (res.headersSent) res.end();
            return;
          }
          const safeErrText = sanitizeErrorMessage(err);
          const reasonCode = extractFailoverReasonCode(err);
          recordProviderGenerationResult(activeProviderToTry, {
            verified: false,
            model: attemptedModel,
            latencyMs: Date.now() - startTime,
            error: safeErrText,
            code: reasonCode,
            source: 'chat',
          });

          // CRITICAL: If streaming chunks ALREADY started reaching client, never silently restart with another provider
          if (totalStreamedChars > 0 || !isProviderFailoverEligibleError(err) || !isAutoFailover) {
            throw err;
          }

          providerFailoverCooldowns.set(activeProviderToTry, Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
          if (!firstFailedInfo) {
            firstFailedInfo = {
              failedProvider: activeProviderToTry,
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
            };
          }
          if (pIdx === orderedCandidates.length - 1) {
            recordFailoverEvent({
              failedProvider: activeProviderToTry,
              failedModel: attemptedModel,
              reasonCode,
              errorMessage: safeErrText,
              fallbackProvider: null,
              success: false,
              endpoint: '/api/chat/stream',
              latencyMs: Date.now() - startTime,
            });
            break;
          }
          console.warn(`[Auto-Failover Stream] ${activeProviderToTry} (${reasonCode}), trying next fallback:`, safeErrText);
          continue;
        }
      }

      // 2. Google Gemini Streaming
      const ai = getGeminiClient();
      if (!ai) continue;

      const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, any>> }> = [];
      if (Array.isArray(messages)) {
        for (const msg of messages.slice(-6)) {
          if (!msg?.content || msg.isError) continue;
          contents.push({
            role: msg.role === 'user' ? 'user' : 'model',
            parts: [{ text: String(msg.content) }],
          });
        }
      }

      const currentParts: Array<Record<string, any>> = [];
      if (imageData && typeof imageData === 'string') {
        const mimeMatch = imageData.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
        const detectedMime = mimeMatch ? mimeMatch[1] : imageMimeType;
        const cleanBase64 = imageData.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
        currentParts.push({ inlineData: { mimeType: detectedMime, data: cleanBase64 } });
      }
      currentParts.push({ text: promptText });

      const lastContent = contents[contents.length - 1];
      if (lastContent && lastContent.role === 'user' && lastContent.parts?.[0]?.text === currentMessage) {
        contents[contents.length - 1] = { role: 'user', parts: currentParts };
      } else {
        contents.push({ role: 'user', parts: currentParts });
      }

      const streamThinkingLevel =
        streamCapabilityConfig.preferredThinkingLevel
          ? streamCapabilityConfig.preferredThinkingLevel
          : isVoiceRequest || responseMode === 'fast'
          ? ThinkingLevel.MINIMAL
          : responseMode === 'detailed'
          ? ThinkingLevel.MEDIUM
          : ThinkingLevel.MINIMAL;
      const targetGemModel =
        activeProviderToTry === requestedProvider && requestedModel
          ? requestedModel
          : streamCapabilityConfig.preferredGeminiModel ||
            process.env.GEMINI_MODEL ||
            GEMINI_RELIABLE_OVERLOAD_MODEL;
      const configuredModel = sanitizeModelName(targetGemModel);
      const streamAbortController = new AbortController();
      const streamTimer = setTimeout(() => streamAbortController.abort(), 25000);
      req.on('close', () => {
        clientAborted = true;
        streamAbortController.abort();
      });

      let streamed = false;
      let usedModel = configuredModel;
      let fallbackUsed = false;
      let fallbackFromModel: string | undefined = undefined;
      let fallbackReason: 'quota' | 'overload' | undefined = undefined;
      let sentFailoverNoticeInStream = false;
      let streamGroundingSources: Array<{ title: string; url: string }> = [];

      const runStreamWithModel = async (targetModel: string) => {
        const streamConfig: Record<string, any> = {
          systemInstruction,
          ...getGeminiThinkingConfig(targetModel, streamThinkingLevel),
          abortSignal: streamAbortController.signal,
        };
        if (streamCapabilityConfig.useGoogleSearch) {
          streamConfig.tools = [{ googleSearch: {} }];
        }
        const stream = await ai.models.generateContentStream({
          model: targetModel,
          contents,
          config: streamConfig,
        });
        for await (const chunk of stream) {
          if (clientAborted) break;
          const chunkSources = extractGroundingSources(chunk);
          if (chunkSources.length > 0) {
            const seen = new Set(streamGroundingSources.map((s) => s.url));
            for (const src of chunkSources) {
              if (!seen.has(src.uri)) {
                seen.add(src.uri);
                streamGroundingSources.push({ title: src.title, url: src.uri });
              }
            }
          }
          const text = chunk.text || '';
          if (text) {
            ensureSseHeaders();
            if (isFailover && !sentFailoverNoticeInStream) {
              sentFailoverNoticeInStream = true;
              res.write(
                `data: ${JSON.stringify({
                  failoverOccurred: true,
                  originalProvider: requestedProvider,
                  provider: 'gemini',
                  failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                  modelUsed: targetModel,
                })}\n\n`
              );
            }
            totalStreamedChars += text.length;
            streamedReplyBuffer += text;
            res.write(`data: ${JSON.stringify({ chunk: text })}\n\n`);
          }
        }
      };

      try {
        try {
          try {
            await runStreamWithModel(configuredModel);
          } catch (primaryErr: any) {
            if (isNonFallbackClientError(primaryErr)) {
              throw primaryErr;
            }
            const isQuotaErr = isGeminiQuotaOrRateLimitError(primaryErr);
            const isOverloadErr = isTransientOverloadError(primaryErr);

            if (
              !clientAborted &&
              totalStreamedChars === 0 &&
              configuredModel !== GEMINI_QUOTA_FALLBACK_MODEL &&
              (isQuotaErr || isOverloadErr) &&
              !streamAbortController.signal.aborted
            ) {
              await sleepAbortable(250, streamAbortController.signal);
              usedModel = GEMINI_QUOTA_FALLBACK_MODEL;
              fallbackUsed = true;
              fallbackFromModel = configuredModel;
              fallbackReason = isQuotaErr ? 'quota' : 'overload';
              await runStreamWithModel(GEMINI_QUOTA_FALLBACK_MODEL);
            } else {
              throw primaryErr;
            }
          }
          if (totalStreamedChars > 0) {
            streamed = true;
          }
        } catch (err: any) {
          if (clientAborted) {
            await releaseStreamIdempotency('Client aborted stream');
            if (res.headersSent) res.end();
            return;
          }
          if (err?.name === 'AbortError') {
            const timeoutErr: any = new Error(`Google Gemini (${usedModel}) stream timed out.`);
            timeoutErr.status = 504;
            throw timeoutErr;
          }
          throw err;
        } finally {
          clearTimeout(streamTimer);
        }

        if (clientAborted) {
          await releaseStreamIdempotency('Client aborted stream');
          if (res.headersSent) res.end();
          return;
        }

        if (!streamed) {
          throw new Error(`Google Gemini (${usedModel}) returned an empty stream response.`);
        }

        const latencyMs = Date.now() - startTime;
        recordProviderGenerationResult('gemini', {
          verified: true,
          model: usedModel,
          latencyMs,
          source: 'chat',
        });
        providerFailoverCooldowns.delete('gemini');

        if (isFailover && firstFailedInfo) {
          recordFailoverEvent({
            failedProvider: firstFailedInfo.failedProvider,
            failedModel: firstFailedInfo.failedModel,
            reasonCode: firstFailedInfo.reasonCode,
            errorMessage: firstFailedInfo.errorMessage,
            fallbackProvider: 'gemini',
            fallbackModel: usedModel,
            success: true,
            endpoint: '/api/chat/stream',
            latencyMs,
          });
        }

        await completeStreamIdempotency({ provider: 'gemini', modelUsed: usedModel });
        ensureSseHeaders();
        res.write(
          `data: ${JSON.stringify({
            done: true,
            modelUsed: usedModel,
            provider: 'gemini',
            ...(cleanStreamRequestId ? { requestId: cleanStreamRequestId } : {}),
            capability: streamCapabilityConfig.capability,
            generatedAt: new Date().toISOString(),
            status: 'completed',
            ...(streamGroundingSources.length > 0 ? { sources: streamGroundingSources } : {}),
            ...(isFailover
              ? {
                  failoverOccurred: true,
                  originalProvider: requestedProvider,
                  failoverReasonCode: firstFailedInfo?.reasonCode || '429',
                }
              : {}),
            ...(fallbackUsed
              ? { fallbackSwitched: true, fallbackUsed: true, fallbackFromModel, fallbackReason }
              : {}),
          })}\n\n`
        );
        res.end();
        return;
      } catch (gemStreamErr: any) {
        const safeErrText = sanitizeErrorMessage(gemStreamErr);
        const reasonCode = extractFailoverReasonCode(gemStreamErr);
        recordProviderGenerationResult('gemini', {
          verified: false,
          model: usedModel,
          latencyMs: Date.now() - startTime,
          error: safeErrText,
          code: reasonCode,
          source: 'chat',
        });

        if (totalStreamedChars > 0 || !isProviderFailoverEligibleError(gemStreamErr) || !isAutoFailover) {
          throw gemStreamErr;
        }

        providerFailoverCooldowns.set('gemini', Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
        if (!firstFailedInfo) {
          firstFailedInfo = {
            failedProvider: 'gemini',
            failedModel: usedModel,
            reasonCode,
            errorMessage: safeErrText,
          };
        }
        if (pIdx === orderedCandidates.length - 1) {
          recordFailoverEvent({
            failedProvider: 'gemini',
            failedModel: usedModel,
            reasonCode,
            errorMessage: safeErrText,
            fallbackProvider: null,
            success: false,
            endpoint: '/api/chat/stream',
            latencyMs: Date.now() - startTime,
          });
          break;
        }
        console.warn(`[Auto-Failover Stream] Gemini (${reasonCode}), attempting next fallback provider:`, safeErrText);
        continue;
      }
    }

    await releaseStreamIdempotency('ALL_PROVIDERS_UNAVAILABLE');
    res.status(429).json({
      error: 'All configured AI providers are temporarily unavailable due to rate limits or high demand. Please try again shortly.',
      code: 'ALL_PROVIDERS_UNAVAILABLE',
      provider: requestedProvider,
    });
    return;
  } catch (err: any) {
    const safeError = sanitizeErrorMessage(err);
    await releaseStreamIdempotency(safeError);
    recordServerError('/api/chat/stream', safeError);
    const classified = classifyProviderError(
      requestedProvider,
      Number(err?.status) || 502,
      safeError
    );
    recordProviderGenerationResult(requestedProvider, {
      verified: false,
      model: requestedModel || AI_PROVIDER_METADATA[requestedProvider].defaultModel,
      latencyMs: Date.now() - startTime,
      error: classified.message,
      code: classified.code,
      source: 'chat',
    });
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ error: classified.message, provider: requestedProvider, done: true })}\n\n`);
      res.end();
    } else {
      res.status(classified.httpStatus).json({ error: classified.message, code: classified.code, provider: requestedProvider });
    }
  }
});

// 1C. CONTEXT-AWARE SUGGESTED REPLIES ENDPOINT
app.post('/api/chat/suggested-replies', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  const requestedProvider = normalizeAIProviderId(req.body?.aiProvider);
  const requestedModel = typeof req.body?.aiModel === 'string' ? req.body.aiModel.trim() : '';
  const {
    userMessage = '',
    aiReply = '',
    recentMessages = [],
    targetLanguage = 'en',
    userLanguage = 'en',
    location,
    hasImage = false,
    preferredSuggestionPatterns,
  } = req.body || {};

  const trimmedReply = String(aiReply || '').trim();
  const trimmedUserMsg = String(userMessage || '').trim();

  const sanitizedTopCategories: Array<{ category: string; totalClicks: number }> = Array.isArray(
    preferredSuggestionPatterns?.topCategories
  )
    ? preferredSuggestionPatterns.topCategories
        .filter((c: any) => c && typeof c.category === 'string' && Number(c.totalClicks) > 0)
        .slice(0, 4)
        .map((c: any) => ({
          category: String(c.category).slice(0, 32),
          totalClicks: Math.max(1, Math.floor(Number(c.totalClicks) || 1)),
        }))
    : [];

  const sanitizedTopClicked: Array<{ text: string; category: string; clickCount: number }> = Array.isArray(
    preferredSuggestionPatterns?.topClickedSuggestions
  )
    ? preferredSuggestionPatterns.topClickedSuggestions
        .filter((s: any) => s && typeof s.text === 'string' && s.text.trim().length > 0)
        .slice(0, 4)
        .map((s: any) => ({
          text: String(s.text).trim().slice(0, 80),
          category: String(s.category || 'general').slice(0, 32),
          clickCount: Math.max(1, Math.floor(Number(s.clickCount) || 1)),
        }))
    : [];

  const CATEGORY_FALLBACK_MAP: Record<string, string> = {
    deep_dive: 'Explain in more detail',
    examples: 'Give a practical example',
    summary: 'Summarize the key points',
    action_steps: 'Show step-by-step action plan',
    compare: 'Compare options and trade-offs',
    translate:
      targetLanguage && targetLanguage !== 'en'
        ? `Explain in ${LANGUAGE_NAMES[targetLanguage] || targetLanguage}`
        : 'Explain in Nepali',
    explore_local: location?.name
      ? `Explore more about ${String(location.name).slice(0, 32)}`
      : 'Explore real-world context',
    visual: hasImage ? 'Analyze details in the image' : 'Describe visually with a diagram',
  };

  const buildFallbackSuggestions = (): string[] => {
    const suggestions: string[] = [];
    for (const cat of sanitizedTopCategories) {
      const candidate = CATEGORY_FALLBACK_MAP[cat.category];
      if (candidate && !suggestions.includes(candidate)) {
        suggestions.push(candidate);
      }
    }
    const defaults = [
      'Explain in more detail',
      'Give a practical example',
      'Summarize the key points',
    ];
    for (const d of defaults) {
      if (!suggestions.includes(d)) suggestions.push(d);
    }
    if (location?.name) {
      const locPrompt = `Explore more about ${String(location.name).slice(0, 32)}`;
      if (!suggestions.includes(locPrompt)) suggestions.push(locPrompt);
    } else if (hasImage && !suggestions.includes('Analyze details in the image')) {
      suggestions.push('Analyze details in the image');
    } else if (targetLanguage && targetLanguage !== 'en') {
      const targetLangName = LANGUAGE_NAMES[targetLanguage] || targetLanguage;
      const langPrompt = `Explain in ${targetLangName}`;
      if (!suggestions.includes(langPrompt)) suggestions.push(langPrompt);
    }
    return suggestions.slice(0, 4);
  };

  if (!trimmedReply && !trimmedUserMsg) {
    res.json({
      suggestedReplies: buildFallbackSuggestions(),
      latencyMs: Date.now() - startTime,
      isFallback: true,
    });
    return;
  }

  try {
    const userLangName = LANGUAGE_NAMES[userLanguage] || userLanguage;
    const targetLangName = LANGUAGE_NAMES[targetLanguage] || targetLanguage;
    const historySnippet = Array.isArray(recentMessages)
      ? recentMessages
          .slice(-4)
          .filter((m: any) => m?.content && !m?.isError)
          .map((m: any) => `${m.role === 'user' ? 'User' : 'AI'}: ${String(m.content).slice(0, 220)}`)
          .join('\n')
      : '';

    const engagementGuidance =
      sanitizedTopCategories.length > 0 || sanitizedTopClicked.length > 0
        ? `- Personalization signal from user's past Suggested Reply clicks: prefer follow-up intents like [${sanitizedTopCategories
            .map((c) => `${c.category} (${c.totalClicks}x)`)
            .join(', ')}]${
            sanitizedTopClicked.length > 0
              ? ` and match the concise tone of frequently clicked prompts (${sanitizedTopClicked
                  .map((s) => `"${s.text}"`)
                  .join(', ')})`
              : ''
          } when relevant to the current turn.\n`
        : '';

    const prompt = `Generate 3 to 4 short, clickable follow-up reply buttons that the user can tap right beneath the AI assistant's latest message.
Rules:
- Each suggestion MUST be a concise natural button label/prompt (2 to 7 words max, no numbering or quotes).
- Tailor them specifically to the topic of the user's message and the assistant's reply (such as expanding a specific concept, giving a concrete example, summarizing, comparing alternatives, or exploring the location/image context if active).
- Write suggestions primarily in ${userLangName} (matching the user's language; if appropriate, one may offer ${targetLangName} translation/explanation).
${engagementGuidance}${location?.name ? `- Active Geotag Location Context: ${String(location.name).slice(0, 80)}\n` : ''}${hasImage ? '- An image was shared in this turn.\n' : ''}${historySnippet ? `Recent context:\n${historySnippet}\n` : ''}
Latest User Message:
"""
${trimmedUserMsg.slice(0, 800)}
"""

Latest AI Reply:
"""
${trimmedReply.slice(0, 1600)}
"""`;

    if (requestedProvider === 'cloudflare') {
      if (!isCloudflareConfiguredAndEnabled()) {
        res.json({
          suggestedReplies: buildFallbackSuggestions(),
          latencyMs: Date.now() - startTime,
          isLiveAI: false,
          isFallback: true,
        });
        return;
      }
      const cfOut = await callCloudflareChatCompletion({
        requestedModel,
        messages: [
          {
            role: 'system',
            content: 'Return ONLY JSON: {"suggestedReplies": ["string 1", "string 2", "string 3"]}',
          },
          { role: 'user', content: prompt },
        ],
        maxTokens: 256,
        timeoutMs: 9000,
        res,
      });
      let parsedReplies: string[] = [];
      try {
        const parsed = extractJsonText(cfOut.text);
        if (Array.isArray(parsed?.suggestedReplies)) {
          parsedReplies = parsed.suggestedReplies
            .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 1)
            .map((item: string) => item.trim().slice(0, 72))
            .slice(0, 4);
        }
      } catch {}

      res.json({
        suggestedReplies: parsedReplies.length > 0 ? parsedReplies : buildFallbackSuggestions(),
        modelUsed: cfOut.modelUsed,
        provider: 'cloudflare',
        isLiveAI: parsedReplies.length > 0,
        isFallback: parsedReplies.length === 0,
        latencyMs: Date.now() - startTime,
      });
      return;
    }

    if (requestedProvider === 'groq' || requestedProvider === 'openrouter') {
      const apiKey = requestedProvider === 'groq' ? getGroqApiKey() : getOpenRouterApiKey();
      if (!apiKey) {
        res.json({
          suggestedReplies: buildFallbackSuggestions(),
          latencyMs: Date.now() - startTime,
          isLiveAI: false,
          isFallback: true,
        });
        return;
      }

      const catalogResult =
        requestedProvider === 'groq'
          ? await fetchGroqModelsCached(apiKey)
          : await fetchOpenRouterCatalogCached();
      const resolved = resolveSafeModelForProvider(requestedProvider, catalogResult.models, requestedModel, {
        allowPaidExplicit: true,
        requireInCatalog: catalogResult.source === 'live',
      });

      const oaiRes = await callOpenAICompatibleCompletion({
        provider: requestedProvider,
        apiKey,
        model: resolved.modelId,
        messages: [
          {
            role: 'system',
            content: 'Return ONLY JSON: {"suggestedReplies": ["string 1", "string 2", "string 3"]}',
          },
          { role: 'user', content: prompt },
        ],
        jsonMode: true,
        timeoutMs: 9000,
        allowFreeRouterFallback: requestedProvider === 'openrouter' && resolved.isFree,
      });

      let parsedReplies: string[] = [];
      try {
        const parsed = extractJsonText(oaiRes.text);
        if (Array.isArray(parsed?.suggestedReplies)) {
          parsedReplies = parsed.suggestedReplies
            .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 1)
            .map((item: string) => item.trim().slice(0, 72))
            .slice(0, 4);
        }
      } catch {}

      res.json({
        suggestedReplies: parsedReplies.length > 0 ? parsedReplies : buildFallbackSuggestions(),
        modelUsed: oaiRes.modelUsed,
        provider: requestedProvider,
        isLiveAI: parsedReplies.length > 0,
        isFallback: parsedReplies.length === 0,
        latencyMs: Date.now() - startTime,
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.json({
        suggestedReplies: buildFallbackSuggestions(),
        latencyMs: Date.now() - startTime,
        isLiveAI: false,
        isFallback: true,
      });
      return;
    }

    const configuredSuggestModel = sanitizeModelName(
      typeof req.body?.aiModel === 'string' && req.body.aiModel.trim()
        ? req.body.aiModel
        : process.env.GEMINI_MODEL || GEMINI_RELIABLE_OVERLOAD_MODEL
    );
    const suggestController = new AbortController();
    const suggestTimer = setTimeout(() => suggestController.abort(), 5000);
    let parsedReplies: string[] = [];
    let modelUsed = '';

    try {
      const config: Record<string, any> = {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedReplies: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '3 to 4 concise, context-aware suggested follow-up reply buttons (each 2 to 7 words).',
            },
          },
          required: ['suggestedReplies'],
        },
        abortSignal: suggestController.signal,
        ...getGeminiThinkingConfig(configuredSuggestModel, ThinkingLevel.MINIMAL),
      };

      const response = await ai.models.generateContent({
        model: configuredSuggestModel,
        contents: prompt,
        config,
      });
      const parsed = extractJsonText(response.text);
      if (Array.isArray(parsed?.suggestedReplies)) {
        const cleaned = parsed.suggestedReplies
          .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 1)
          .map((item: string) => item.trim().slice(0, 72))
          .slice(0, 4);
        if (cleaned.length > 0) {
          parsedReplies = cleaned;
          modelUsed = configuredSuggestModel;
        }
      }
    } catch {
      // Fall back quietly to deterministic contextual suggestions
    } finally {
      clearTimeout(suggestTimer);
    }

    res.json({
      suggestedReplies: parsedReplies.length > 0 ? parsedReplies : buildFallbackSuggestions(),
      modelUsed: modelUsed || undefined,
      provider: 'gemini',
      isLiveAI: parsedReplies.length > 0,
      isFallback: parsedReplies.length === 0,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.json({
      suggestedReplies: buildFallbackSuggestions(),
      error: sanitizeErrorMessage(err),
      isFallback: true,
      latencyMs: Date.now() - startTime,
    });
  }
});

// 2. DEDICATED REAL-TIME TRANSLATION & GRAMMAR ENDPOINT
app.post('/api/translate', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  const requestedProvider = normalizeAIProviderId(req.body?.aiProvider);
  const requestedModel = typeof req.body?.aiModel === 'string' ? req.body.aiModel.trim() : '';
  const {
    text,
    sourceLang = 'auto',
    targetLang,
    targetLanguage,
    mode = 'translate',
  } = req.body;
  const resolvedTargetLang = String(targetLang || targetLanguage || 'ne').trim();
  const targetLangName = LANGUAGE_NAMES[resolvedTargetLang] || resolvedTargetLang;

  if (!text || !String(text).trim()) {
    res.status(400).json({ error: 'Text is required' });
    return;
  }

  const translateQuota = await reserveFeatureUsageOrRespond(req, res, 'translate');
  if (!translateQuota.ok) return;
  attachMeteredUsageFinalizer(res, translateQuota.ctx, '/api/translate', (b) => ({
    provider: b?.provider || requestedProvider,
    modelUsed: b?.modelUsed,
    inputText: String(text || ''),
    outputText: String(b?.translatedText || ''),
  }));
  let translateSuccess = false;

  try {
    const modeInstructions =
      mode === 'grammar'
        ? `Check grammar, spelling, and natural phrasing of the source text, provide the corrected version in "correctedText", explain key corrections concisely in "grammarNotes", and also translate the corrected text into ${targetLangName} in "translatedText".`
        : mode === 'paragraph'
          ? `Perform high-accuracy paragraph/document translation into ${targetLangName}, preserving tone, formatting, and nuance. Also note any source grammar improvements in "correctedText" if needed.`
          : `Translate the text accurately and naturally into ${targetLangName}.`;

    const prompt = `${modeInstructions}
Source language: ${sourceLang === 'auto' ? 'Detect automatically' : LANGUAGE_NAMES[sourceLang] || sourceLang}.

Text:
"""
${String(text).slice(0, 18000)}
"""`;

    if (requestedProvider === 'cloudflare') {
      if (!isCloudflareConfiguredAndEnabled()) {
        res.status(400).json({
          error: 'Cloudflare Workers AI is not configured or is disabled on the server.',
          latencyMs: Date.now() - startTime,
        });
        return;
      }
      const cfOut = await callCloudflareChatCompletion({
        requestedModel,
        messages: [
          {
            role: 'system',
            content:
              'Return valid JSON matching {"translatedText":"string","detectedSourceLang":"string","pronunciation":"string","culturalNote":"string","correctedText":"string","grammarNotes":["string"]}.',
          },
          { role: 'user', content: prompt },
        ],
        maxTokens: 768,
        timeoutMs: 18000,
        res,
      });
      try {
        const parsed = extractJsonText(cfOut.text);
        res.json({
          translatedText: parsed.translatedText || cfOut.text || text,
          detectedSourceLang: parsed.detectedSourceLang || 'en',
          pronunciation: parsed.pronunciation || '',
          culturalNote: parsed.culturalNote || '',
          correctedText: parsed.correctedText || '',
          grammarNotes: Array.isArray(parsed.grammarNotes) ? parsed.grammarNotes : [],
          provider: 'cloudflare',
          modelUsed: cfOut.modelUsed,
          latencyMs: Date.now() - startTime,
        });
      } catch {
        res.json({
          translatedText: cfOut.text || text,
          detectedSourceLang: 'en',
          pronunciation: '',
          culturalNote: '',
          correctedText: '',
          grammarNotes: [],
          provider: 'cloudflare',
          modelUsed: cfOut.modelUsed,
          latencyMs: Date.now() - startTime,
        });
      }
      return;
    }

    if (requestedProvider === 'groq' || requestedProvider === 'openrouter') {
      const apiKey = requestedProvider === 'groq' ? getGroqApiKey() : getOpenRouterApiKey();
      const meta = AI_PROVIDER_METADATA[requestedProvider];
      if (!apiKey) {
        res.status(400).json({
          error: `${meta.name} is not configured on the server. Set ${meta.envVarName} in environment variables.`,
          latencyMs: Date.now() - startTime,
        });
        return;
      }

      const catalogResult =
        requestedProvider === 'groq'
          ? await fetchGroqModelsCached(apiKey)
          : await fetchOpenRouterCatalogCached();
      const resolved = resolveSafeModelForProvider(requestedProvider, catalogResult.models, requestedModel, {
        allowPaidExplicit: true,
        requireInCatalog: catalogResult.source === 'live',
      });

      const { text: rawOut, modelUsed } = await callOpenAICompatibleCompletion({
        provider: requestedProvider,
        apiKey,
        model: resolved.modelId,
        messages: [
          {
            role: 'system',
            content:
              'Return valid JSON matching {"translatedText":"string","detectedSourceLang":"string","pronunciation":"string","culturalNote":"string","correctedText":"string","grammarNotes":["string"]}.',
          },
          { role: 'user', content: prompt },
        ],
        jsonMode: true,
        timeoutMs: 18000,
        allowFreeRouterFallback: requestedProvider === 'openrouter' && resolved.isFree,
      });

      try {
        const parsed = extractJsonText(rawOut);
        res.json({
          translatedText: parsed.translatedText || rawOut || text,
          detectedSourceLang: parsed.detectedSourceLang || 'en',
          pronunciation: parsed.pronunciation || '',
          culturalNote: parsed.culturalNote || '',
          correctedText: parsed.correctedText || '',
          grammarNotes: Array.isArray(parsed.grammarNotes) ? parsed.grammarNotes : [],
          provider: requestedProvider,
          modelUsed,
          latencyMs: Date.now() - startTime,
        });
      } catch {
        res.json({
          translatedText: rawOut || text,
          detectedSourceLang: 'en',
          pronunciation: '',
          culturalNote: '',
          correctedText: '',
          grammarNotes: [],
          provider: requestedProvider,
          modelUsed,
          latencyMs: Date.now() - startTime,
        });
      }
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        error: 'Google Gemini API key is not configured on the server.',
        latencyMs: Date.now() - startTime,
      });
      return;
    }

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: prompt,
        config: {
          ...getGeminiThinkingConfig(model, ThinkingLevel.LOW),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              translatedText: { type: Type.STRING },
              detectedSourceLang: { type: Type.STRING },
              pronunciation: { type: Type.STRING },
              culturalNote: { type: Type.STRING },
              correctedText: { type: Type.STRING },
              grammarNotes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['translatedText', 'detectedSourceLang'],
          },
        },
      }),
      10000,
      14000,
      requestedModel || undefined
    );

    const parsed = extractJsonText(response.text);
    translateSuccess = true;
    await finalizeMeteredUsage(translateQuota.ctx, {
      success: true,
      route: '/api/translate',
      provider: 'gemini',
      modelUsed,
      inputText: String(text),
      outputText: String(parsed.translatedText || ''),
      statusCode: 200,
    });
    res.json({
      translatedText: parsed.translatedText || response.text || text,
      detectedSourceLang: parsed.detectedSourceLang || 'en',
      pronunciation: parsed.pronunciation || '',
      culturalNote: parsed.culturalNote || '',
      correctedText: parsed.correctedText || '',
      grammarNotes: Array.isArray(parsed.grammarNotes) ? parsed.grammarNotes : [],
      provider: 'gemini',
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    if (!translateSuccess) {
      await finalizeMeteredUsage(translateQuota.ctx, {
        success: false,
        route: '/api/translate',
        provider: requestedProvider,
        statusCode: 502,
        errorCode: 'TRANSLATE_ERROR',
      });
    }
    const safeError = sanitizeErrorMessage(err);
    console.error('Error in /api/translate:', safeError);
    const classified = classifyProviderError(
      requestedProvider,
      Number(err?.status) || 502,
      safeError
    );
    res.status(classified.httpStatus).json({
      error: classified.message,
      latencyMs: Date.now() - startTime,
    });
  }
});

// 2B. CONCISE MESSAGE SUMMARIZER ENDPOINT (For Quick Context menu)
app.post('/api/summarize', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  const requestedProvider = normalizeAIProviderId(req.body?.aiProvider);
  const requestedModel = typeof req.body?.aiModel === 'string' ? req.body.aiModel.trim() : '';
  const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const targetLang = typeof req.body?.targetLanguage === 'string' ? req.body.targetLanguage.trim() : '';

  if (!rawText) {
    res.status(400).json({ error: 'Message text is required to generate a summary.' });
    return;
  }

  const clippedText = rawText.slice(0, 16000);
  const sumQuota = await reserveFeatureUsageOrRespond(req, res, 'ai_chat');
  if (!sumQuota.ok) return;
  attachMeteredUsageFinalizer(res, sumQuota.ctx, '/api/summarize', (b) => ({
    provider: b?.provider || requestedProvider,
    modelUsed: b?.modelUsed,
    inputText: clippedText,
    outputText: String(b?.summary || ''),
  }));

  try {
    const langHint = targetLang && LANGUAGE_NAMES[targetLang]
      ? `Write the summary in the primary language of the message (or provide clear clarity for a ${LANGUAGE_NAMES[targetLang]} reader if appropriate, while preserving exact key facts).`
      : 'Write the summary in the same language as the original message.';

    const prompt = `Summarize the following AI assistant message into a clear, concise summary and 2-4 crisp bullet takeaways. ${langHint} Keep all facts, numbers, and names accurate.

Message to summarize:
"""
${clippedText}
"""`;

    if (requestedProvider === 'cloudflare') {
      if (!isCloudflareConfiguredAndEnabled()) {
        res.status(400).json({
          error: 'Cloudflare Workers AI is not configured or is disabled on the server.',
          latencyMs: Date.now() - startTime,
        });
        return;
      }
      const cfOut = await callCloudflareChatCompletion({
        requestedModel,
        messages: [
          {
            role: 'system',
            content: 'Return valid JSON matching {"summary":"1-3 sentence concise summary","keyPoints":["point 1","point 2"]}.',
          },
          { role: 'user', content: prompt },
        ],
        maxTokens: 512,
        timeoutMs: 18000,
        res,
      });
      let summary = cfOut.text;
      let keyPoints: string[] = [];
      try {
        const parsed = extractJsonText(cfOut.text);
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          summary = parsed.summary.trim();
        }
        if (Array.isArray(parsed.keyPoints)) {
          keyPoints = parsed.keyPoints.filter((p: unknown) => typeof p === 'string' && p.trim()).slice(0, 5);
        }
      } catch {}

      res.json({
        summary,
        keyPoints,
        provider: 'cloudflare',
        modelUsed: cfOut.modelUsed,
        latencyMs: Date.now() - startTime,
        originalChars: rawText.length,
      });
      return;
    }

    if (requestedProvider === 'groq' || requestedProvider === 'openrouter') {
      const apiKey = requestedProvider === 'groq' ? getGroqApiKey() : getOpenRouterApiKey();
      const meta = AI_PROVIDER_METADATA[requestedProvider];
      if (!apiKey) {
        res.status(400).json({
          error: `${meta.name} is not configured on the server.`,
          latencyMs: Date.now() - startTime,
        });
        return;
      }

      const catalogResult =
        requestedProvider === 'groq'
          ? await fetchGroqModelsCached(apiKey)
          : await fetchOpenRouterCatalogCached();
      const resolved = resolveSafeModelForProvider(requestedProvider, catalogResult.models, requestedModel, {
        allowPaidExplicit: true,
        requireInCatalog: catalogResult.source === 'live',
      });

      const { text: rawOut, modelUsed } = await callOpenAICompatibleCompletion({
        provider: requestedProvider,
        apiKey,
        model: resolved.modelId,
        messages: [
          {
            role: 'system',
            content: 'Return valid JSON matching {"summary":"1-3 sentence concise summary","keyPoints":["point 1","point 2"]}.',
          },
          { role: 'user', content: prompt },
        ],
        jsonMode: true,
        timeoutMs: 18000,
        allowFreeRouterFallback: requestedProvider === 'openrouter' && resolved.isFree,
      });

      let summary = rawOut;
      let keyPoints: string[] = [];
      try {
        const parsed = extractJsonText(rawOut);
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          summary = parsed.summary.trim();
        }
        if (Array.isArray(parsed.keyPoints)) {
          keyPoints = parsed.keyPoints.filter((p: unknown) => typeof p === 'string' && p.trim()).slice(0, 5);
        }
      } catch {}

      res.json({
        summary,
        keyPoints,
        provider: requestedProvider,
        modelUsed,
        latencyMs: Date.now() - startTime,
        originalChars: rawText.length,
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        error: 'Google Gemini API key is not configured on the server.',
        latencyMs: Date.now() - startTime,
      });
      return;
    }

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'A crisp 1 to 3 sentence concise summary of the message.',
              },
              keyPoints: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 4 ultra-concise key takeaways or action points.',
              },
            },
            required: ['summary', 'keyPoints'],
          },
        },
      }),
      10000,
      14000,
      requestedModel || undefined
    );

    const parsed = extractJsonText(response.text);
    const summary =
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : response.text || clippedText.slice(0, 240);
    const keyPoints = Array.isArray(parsed.keyPoints)
      ? parsed.keyPoints.filter((p: unknown) => typeof p === 'string' && p.trim()).slice(0, 5)
      : [];

    await finalizeMeteredUsage(sumQuota.ctx, {
      success: true,
      route: '/api/summarize',
      provider: 'gemini',
      modelUsed,
      inputText: clippedText,
      outputText: summary,
      statusCode: 200,
    });
    res.json({
      summary,
      keyPoints,
      provider: 'gemini',
      modelUsed,
      latencyMs: Date.now() - startTime,
      originalChars: rawText.length,
    });
  } catch (err: any) {
    await finalizeMeteredUsage(sumQuota.ctx, {
      success: false,
      route: '/api/summarize',
      provider: requestedProvider,
      statusCode: 502,
      errorCode: 'SUMMARIZE_ERROR',
    });
    const safeError = sanitizeErrorMessage(err);
    console.error('Error in /api/summarize:', safeError);
    const classified = classifyProviderError(
      requestedProvider,
      Number(err?.status) || 502,
      safeError
    );
    res.status(classified.httpStatus).json({
      error: classified.message,
      latencyMs: Date.now() - startTime,
    });
  }
});

// 3. MEDIA GEOTAG ANALYZER ENDPOINT
app.post('/api/analyze-geotag', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  try {
    const { imageData, imageMimeType = 'image/jpeg', locationName, lat, lng } = req.body;
    if (!imageData || typeof imageData !== 'string') {
      res.status(400).json({ error: 'Image data is required' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const mimeMatch = imageData.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const detectedMime = mimeMatch ? mimeMatch[1] : imageMimeType;
    const cleanBase64 = imageData.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

    const prompt = `Analyze this geotagged photograph.
Location metadata: ${locationName || 'Unknown location'} (${lat ?? ''}, ${lng ?? ''}).`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: detectedMime,
                data: cleanBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              detectedLandmark: { type: Type.STRING },
              detectedText: { type: Type.STRING },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
              culturalSummary: { type: Type.STRING },
              suggestedTranslations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    lang: { type: Type.STRING },
                    text: { type: Type.STRING },
                  },
                  required: ['lang', 'text'],
                },
              },
            },
            required: ['title', 'detectedLandmark', 'tags', 'culturalSummary'],
          },
        },
      }),
      14000,
      18000
    );

    const parsed = extractJsonText(response.text);
    res.json({ ...parsed, modelUsed });
  } catch (err: any) {
    const safeError = sanitizeErrorMessage(err);
    console.error('Error in /api/analyze-geotag:', safeError);
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: safeError,
    });
  }
});

// 4. OWNER-ONLY ADMIN VERIFICATION & OVERVIEW ENDPOINTS (Backend Token Verified)
app.post('/api/admin/verify', async (req: Request, res: Response): Promise<void> => {
  const result = await verifyOwnerFromRequest(req);
  if (!result.ok) {
    res.status(result.status).json({ authorized: false, error: result.error });
    return;
  }
  res.json({
    authorized: true,
    owner: result.user,
  });
});

app.get('/api/admin/overview', async (req: Request, res: Response): Promise<void> => {
  const result = await verifyOwnerFromRequest(req);
  if (!result.ok) {
    res.status(result.status).json({ authorized: false, error: result.error });
    return;
  }

  const ai = getGeminiClient();
  const candidates = getCandidateModels();
  res.json({
    authorized: true,
    owner: result.user,
    serverStatus: {
      aiConfigured: Boolean(ai),
      primaryModel: candidates[0],
      fallbackModels: candidates.slice(1),
      supportedLanguagesCount: Object.keys(LANGUAGE_NAMES).length,
      uptimeSeconds: Math.round(process.uptime()),
      nodeEnv: process.env.NODE_ENV || 'development',
      totalApiRequests: serverTelemetry.totalApiRequests,
      failedApiRequests: serverTelemetry.failedApiRequests,
      recentErrors: serverTelemetry.recentErrors,
    },
    failoverEvents: failoverActivityLog,
  });
});

app.get('/api/admin/failover-events', requireAadeshAdmin, async (_req: Request, res: Response): Promise<void> => {
  res.json({
    ok: true,
    authorized: true,
    events: failoverActivityLog,
    total: failoverActivityLog.length,
    timestamp: new Date().toISOString(),
  });
});

// Exclusively owner-authorized Cloudflare Workers AI configuration, catalog capability & lightweight generation test
app.post('/api/admin/owner/cloudflare/test', requireAadeshAdmin, async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const diagnostic = await runOwnerCloudflareDiagnosticTest({ requestedModel, res });
  recordProviderGenerationResult('cloudflare', {
    verified: diagnostic.generationVerified,
    model: diagnostic.modelUsed || requestedModel || 'cloudflare-catalog',
    latencyMs: diagnostic.latencyMs,
    ...(diagnostic.error ? { error: diagnostic.error } : {}),
    ...(diagnostic.code ? { code: diagnostic.code } : {}),
    source: 'test',
  });
  const statusInfo = await getCloudflareProviderStatus(false);
  const httpStatus = diagnostic.ok
    ? 200
    : diagnostic.code === 'INVALID_API_KEY'
    ? 401
    : diagnostic.code === 'PROVIDER_FORBIDDEN'
    ? 403
    : diagnostic.code === 'PAID_MODEL_DISABLED'
    ? 402
    : diagnostic.code === 'RATE_LIMITED' || diagnostic.code === 'DAILY_CEILING_REACHED'
    ? 429
    : 400;

  res.status(httpStatus).json({
    ...diagnostic,
    statusInfo,
    connectionHistory: connectionHistory.slice(0, 30),
    timestamp: new Date().toISOString(),
  });
});

// Phase 5: Owner-only live service diagnostics summary (never auto-runs generation)
app.get('/api/admin/diagnostics', requireAadeshAdmin, (_req: Request, res: Response): void => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const candidates = getCandidateModels();
  const summary = getAllDiagnosticsSummary({
    chatModel: candidates[0],
    imageModel: 'gemini-3.1-flash-lite-image',
  });
  res.json({
    ok: true,
    authorized: true,
    ...summary,
  });
});

// Phase 5: Owner-only on-demand test trigger for each diagnostic service card
app.post(
  '/api/admin/owner/diagnostics/:service/test',
  requireAadeshAdmin,
  async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const serviceParam = String(req.params.service || '').trim();
    if (!isValidDiagnosticServiceId(serviceParam)) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_DIAGNOSTIC_SERVICE',
        error: `Unsupported diagnostic service "${serviceParam}".`,
      });
      return;
    }

    const ai = getGeminiClient();
    const candidates = getCandidateModels();
    const card = await runOwnerServiceDiagnosticTest(serviceParam, {
      ai,
      chatModel: candidates[0],
      getThinkingConfig: (m) => getGeminiThinkingConfig(m, ThinkingLevel.MINIMAL),
      verifyRasterImageFn: async (gemAi) => {
        const resImg = await generateRasterImageWithGemini({
          ai: gemAi,
          prompt: 'Minimal clean purple circle emblem on dark background',
          style: 'Digital Art',
          aspectRatio: '1:1',
          model: 'gemini-3.1-flash-lite-image',
          mode: 'generate',
          allowVectorFallback: false,
        });
        return {
          ok: resImg.ok,
          modelUsed: resImg.ok ? resImg.modelUsed : 'gemini-3.1-flash-lite-image',
          imageDataUrl: resImg.ok ? resImg.imageDataUrl : undefined,
          error: resImg.ok ? undefined : resImg.error,
          latencyMs: resImg.latencyMs,
        };
      },
    });

    res.status(card.status === 'connected' ? 200 : 502).json({
      ok: card.status === 'connected',
      authorized: true,
      card,
      summary: getAllDiagnosticsSummary({ chatModel: candidates[0] }),
    });
  }
);

app.get('/api/admin/backup', async (req: Request, res: Response): Promise<void> => {
  const result = await verifyOwnerFromRequest(req);
  if (!result.ok) {
    res.status(result.status).json({ authorized: false, error: result.error });
    return;
  }
  res.json({
    ok: true,
    authorized: true,
    owner: result.user,
    message: 'Admin backup authorization verified successfully.',
    projectIdentifier: 'aadesh-ai-global',
    schemaVersion: '1.0',
    timestamp: new Date().toISOString(),
  });
});

app.post(
  '/api/admin/restore',
  requireAadeshAdmin,
  validateRestorePayloadMiddleware,
  async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser;
    const restoreStats = (req as Request & { restoreStats?: any }).restoreStats;
    res.json({
      ok: true,
      authorized: true,
      owner: authUser,
      message: 'Admin restore authorization and payload security validation verified successfully.',
      projectIdentifier: 'aadesh-ai-global',
      schemaVersion: '1.0',
      ...(restoreStats ? { stats: restoreStats } : {}),
      timestamp: new Date().toISOString(),
    });
  }
);

// 4B. OWNER CONTROL PANEL (Firebase Admin SDK - Strictly restricted to verified aadeshjaisi6@gmail.com)
app.get('/api/admin/owner/users', requireAadeshAdmin, async (_req: Request, res: Response): Promise<void> => {
  try {
    const users = await listMergedOwnerUsers();
    const summary = getAdminConfigSummary();
    res.json({
      ok: true,
      authorized: true,
      users,
      total: users.length,
      adminConfig: summary,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    const classified = classifyFirebaseAdminError(err);
    res.status(classified.status).json({
      ok: false,
      code: classified.code,
      error: classified.message,
    });
  }
});

app.get('/api/admin/owner/users/:uid', requireAadeshAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const detail = await getMergedOwnerUserDetail(String(req.params.uid || ''));
    res.json({
      ok: true,
      authorized: true,
      ...detail,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    if (err?.message?.includes('Invalid Firebase UID')) {
      res.status(400).json({ ok: false, code: 'INVALID_UID', error: err.message });
      return;
    }
    const classified = classifyFirebaseAdminError(err);
    res.status(classified.status).json({
      ok: false,
      code: classified.code,
      error: classified.message,
    });
  }
});

app.patch(
  '/api/admin/owner/users/:uid/profile',
  requireAadeshAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser!;
    try {
      const result = await applyOwnerProfileUpdate(String(req.params.uid || ''), req.body || {}, {
        uid: authUser.uid,
        email: authUser.email,
      });
      res.json({
        ok: true,
        authorized: true,
        user: result.user,
        auditLog: result.auditLog,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      if (err?.statusCode === 400 || err?.message?.includes('Invalid Firebase UID')) {
        res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: err.message });
        return;
      }
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.message,
      });
    }
  }
);

app.patch(
  '/api/admin/owner/users/:uid/streak',
  requireAadeshAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser!;
    try {
      const result = await applyOwnerStreakUpdate(String(req.params.uid || ''), req.body || {}, {
        uid: authUser.uid,
        email: authUser.email,
      });
      res.json({
        ok: true,
        authorized: true,
        user: result.user,
        auditLog: result.auditLog,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      if (err?.statusCode === 400 || err?.message?.includes('Invalid Firebase UID')) {
        res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: err.message });
        return;
      }
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.message,
      });
    }
  }
);

app.get(
  '/api/admin/owner/users/:uid/conversations',
  requireAadeshAdmin,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const conversations = await listOwnerUserConversations(String(req.params.uid || ''));
      res.json({
        ok: true,
        authorized: true,
        conversations,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      if (err?.message?.includes('Invalid Firebase UID')) {
        res.status(400).json({ ok: false, code: 'INVALID_UID', error: err.message });
        return;
      }
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.message,
      });
    }
  }
);

app.get(
  '/api/admin/owner/users/:uid/conversations/:convId/messages',
  requireAadeshAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const authUser = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser!;
    try {
      const reason = typeof req.query.reason === 'string' ? req.query.reason : undefined;
      const limitParam = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
      const cursorParam = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      const consentConfirmed =
        req.query.consentConfirmed === 'true' || req.query.consentConfirmed === '1';

      const result = await inspectUserConversationMessagesAudit({
        rawUid: String(req.params.uid || ''),
        rawConversationId: String(req.params.convId || ''),
        actor: { uid: authUser.uid, email: authUser.email },
        reason,
        limit: limitParam,
        cursor: cursorParam,
        consentConfirmed,
      });
      res.json({
        ok: true,
        authorized: true,
        messages: result.messages,
        totalCount: result.totalCount,
        returnedCount: result.returnedCount,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
        consentVerified: result.consentVerified,
        userEmail: result.userEmail,
        userId: result.userId,
        conversationId: result.conversationId,
        conversationTitle: result.conversationTitle,
        supportConsent: result.supportConsent,
        auditLog: result.auditLog,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      if (err?.statusCode === 403) {
        res.status(403).json({
          ok: false,
          code: err?.code || 'SUPPORT_CONSENT_REQUIRED',
          error: err.message,
        });
        return;
      }
      if (err?.statusCode === 400 || err?.message?.includes('Invalid Firebase UID')) {
        res.status(400).json({ ok: false, code: 'VALIDATION_ERROR', error: err.message });
        return;
      }
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.message,
      });
    }
  }
);

app.get(
  '/api/admin/owner/conversations/search',
  requireAadeshAdmin,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const query = typeof req.query.query === 'string' ? req.query.query : undefined;
      const userEmail = typeof req.query.userEmail === 'string' ? req.query.userEmail : undefined;
      const convId = typeof req.query.convId === 'string' ? req.query.convId : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 30;

      const conversations = await searchOwnerConversationsAcrossUsers({
        query,
        userEmail,
        convId,
        limit,
      });

      res.json({
        ok: true,
        authorized: true,
        conversations,
        total: conversations.length,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      const classified = classifyFirebaseAdminError(err);
      res.status(classified.status).json({
        ok: false,
        code: classified.code,
        error: classified.message,
      });
    }
  }
);

app.get('/api/admin/owner/audit-logs', requireAadeshAdmin, async (req: Request, res: Response): Promise<void> => {
  try {
    const logs = await listOwnerAuditLogs({
      targetUid: typeof req.query.targetUid === 'string' ? req.query.targetUid : undefined,
      action: typeof req.query.action === 'string' ? req.query.action : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json({
      ok: true,
      authorized: true,
      logs,
      total: logs.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    const classified = classifyFirebaseAdminError(err);
    res.status(classified.status).json({
      ok: false,
      code: classified.code,
      error: classified.message,
    });
  }
});

// 5. IMAGE GENERATION & STUDIO ENDPOINTS
const IMAGE_GENERATION_DAILY_LIMIT = 3;
const IMAGE_EDIT_DAILY_LIMIT = 3;

const IMAGE_MODEL_CAPABILITIES = {
  'gemini-3.1-flash-lite-image': {
    id: 'gemini-3.1-flash-lite-image',
    provider: 'gemini' as const,
    label: 'Nano Banana (Flash Lite Image)',
    description: 'Fast text-to-image generation & reference image editing powered by Gemini 3.1 Flash Lite Image',
    aspectRatios: ['1:1', '3:4', '4:3', '9:16', '16:9'],
    resolutions: [] as string[],
    supportsResolution: false,
    supportsGeneration: true,
    supportsEditing: true,
    supportsNegativePrompt: false,
    requiresPaidAuth: false,
  },
  'gemini-nano-banana-2.1': {
    id: 'gemini-nano-banana-2.1',
    provider: 'gemini' as const,
    label: 'Nano Banana 2.1 (HD)',
    description: 'Studio-quality 1K / 2K / 4K image generation & editing powered by Gemini Nano Banana 2.1',
    aspectRatios: ['1:1', '3:4', '4:3', '9:16', '16:9'],
    resolutions: ['1K', '2K', '4K'],
    supportsResolution: true,
    supportsGeneration: true,
    supportsEditing: true,
    supportsNegativePrompt: false,
    requiresPaidAuth: false,
  },
  'gemini-3-pro-image': {
    id: 'gemini-3-pro-image',
    provider: 'gemini-pro' as const,
    label: 'Nano Banana Pro',
    description: 'Flagship high-precision image generation & editing powered by Gemini 3 Pro Image (requires authorized paid key)',
    aspectRatios: ['1:1', '3:4', '4:3', '9:16', '16:9'],
    resolutions: ['1K', '2K', '4K'],
    supportsResolution: true,
    supportsGeneration: true,
    supportsEditing: true,
    supportsNegativePrompt: false,
    requiresPaidAuth: true,
  },
} as const;

type SupportedImageModelId = keyof typeof IMAGE_MODEL_CAPABILITIES;

const IMAGE_STYLE_DIRECTIVES: Record<string, string> = {
  Realistic: 'Photorealistic photography, natural lighting, sharp optical lens detail, true-to-life textures',
  '3D': '3D Octane studio render, volumetric lighting, smooth physically based materials, high depth',
  Cartoon: 'Vibrant stylized 2D cartoon illustration, expressive linework, rich cel shading',
  Anime: 'High-detail Japanese anime key visual artwork, crisp cel lighting, atmospheric background',
  'Digital Art': 'Modern concept digital art, dramatic lighting, intricate atmospheric composition',
  Painting: 'Fine art oil and gouache painting on textured canvas, expressive brushwork',
};

function classifyImageGenError(err: unknown): { status: number; message: string } {
  const safeMsg = sanitizeErrorMessage(err);
  const lower = safeMsg.toLowerCase();
  const rawStatus = Number((err as any)?.status || (err as any)?.code);

  if (lower.includes('timed out')) {
    return {
      status: 504,
      message: safeMsg || 'Image generation timed out. Please try a shorter prompt or retry.',
    };
  }
  if (
    rawStatus === 401 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key')
  ) {
    return {
      status: 401,
      message: 'Invalid Gemini API key. Please verify your API key configuration in Settings.',
    };
  }
  if (
    rawStatus === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('permission denied') ||
    lower.includes('billing')
  ) {
    return {
      status: 403,
      message:
        'Image generation access denied or paid billing tier required for this Gemini model.',
    };
  }
  if (
    rawStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      status: 429,
      message:
        'Gemini image generation quota or rate limit reached. Please wait a moment or try another available provider.',
    };
  }
  if (rawStatus === 404 || lower.includes('not found') || lower.includes('is not supported')) {
    return {
      status: 404,
      message: `Selected image model is unavailable: ${safeMsg}`,
    };
  }
  return {
    status: 502,
    message: safeMsg || 'Failed to generate image from Gemini AI.',
  };
}

const ASPECT_VIEWBOX: Record<string, { w: number; h: number }> = {
  '1:1': { w: 800, h: 800 },
  '16:9': { w: 960, h: 540 },
  '9:16': { w: 540, h: 960 },
  '4:3': { w: 800, h: 600 },
};

function sanitizeSvgMarkup(rawSvg: string, width: number, height: number): string | null {
  const match = rawSvg.match(/<svg[\s\S]*<\/svg>/i);
  if (!match) return null;
  let svg = match[0]
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/javascript:/gi, '');
  if (!/xmlns=/.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox=/i.test(svg)) {
    svg = svg.replace('<svg', `<svg viewBox="0 0 ${width} ${height}"`);
  }
  return svg;
}

const rasterQuotaCooldownUntil = new Map<string, number>();

async function generateVectorFallbackSvg(params: {
  ai: GoogleGenAI;
  prompt: string;
  style: string;
  aspectRatio: string;
  startTime: number;
  notice: string;
}) {
  const box = ASPECT_VIEWBOX[params.aspectRatio] || ASPECT_VIEWBOX['1:1'];
  const svgPrompt = `Create an artistic SVG vector illustration (viewBox="0 0 ${box.w} ${box.h}") for: "${params.prompt}".
Visual style: ${params.style}.
Rules:
1. Output ONLY raw valid <svg viewBox="0 0 ${box.w} ${box.h}" xmlns="http://www.w3.org/2000/svg">...</svg> markup (no markdown fences or explanation).
2. Include rich <defs> gradients, atmospheric background, layered geometric/organic foreground shapes, lighting highlights, and balanced colors.
3. Keep the SVG concise (under 40 elements) and never include <script>, <foreignObject>, or external URLs.`;

  const vectorModels = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-3.5-flash'];
  let response: Awaited<ReturnType<typeof params.ai.models.generateContent>> | null = null;
  let modelUsed = vectorModels[0];
  let lastErr: unknown = null;

  for (const model of vectorModels) {
    try {
      const res = await withTimeout(
        params.ai.models.generateContent({
          model,
          contents: svgPrompt,
          config: {
            ...getGeminiThinkingConfig(model, ThinkingLevel.LOW),
          },
        }),
        20000
      );
      response = res;
      modelUsed = model;
      break;
    } catch (err) {
      lastErr = err;
      if (isAuthFailure(err)) throw err;
    }
  }

  if (!response) {
    throw lastErr || new Error('Vector illustration fallback failed across models.');
  }

  const cleanSvg = sanitizeSvgMarkup(String(response.text || ''), box.w, box.h);
  if (!cleanSvg) {
    throw new Error('Vector illustration fallback did not return valid SVG markup.');
  }

  const svgBase64 = Buffer.from(cleanSvg, 'utf-8').toString('base64');
  return {
    ok: true as const,
    status: 200,
    imageDataUrl: `data:image/svg+xml;base64,${svgBase64}`,
    mimeType: 'image/svg+xml',
    revisedPrompt: `${params.prompt} (${params.style} vector illustration)`,
    modelUsed: `${modelUsed} (Vector Studio)`,
    aspectRatio: params.aspectRatio,
    resolution: undefined,
    style: params.style,
    isVectorFallback: true,
    fallbackNotice: params.notice,
    latencyMs: Date.now() - params.startTime,
  };
}

async function generateRasterImageWithGemini(params: {
  ai: GoogleGenAI;
  prompt: string;
  style?: string;
  aspectRatio?: string;
  resolution?: string;
  model?: string;
  mode?: 'generate' | 'edit';
  referenceImageData?: string;
  referenceImageMimeType?: string;
  allowVectorFallback?: boolean;
}) {
  const startTime = Date.now();
  const mode = params.mode === 'edit' ? 'edit' : 'generate';
  const cleanPrompt = String(params.prompt || '').trim().slice(0, 1500);
  if (!cleanPrompt) {
    return {
      ok: false as const,
      status: 400,
      error:
        mode === 'edit'
          ? 'Please enter instructions describing how you want to edit this photo.'
          : 'Please enter a descriptive prompt for the image you want to generate.',
      latencyMs: Date.now() - startTime,
    };
  }

  const requestedModel = String(params.model || 'gemini-3.1-flash-lite-image').trim();
  if (!(requestedModel in IMAGE_MODEL_CAPABILITIES)) {
    return {
      ok: false as const,
      status: 400,
      error: `Unsupported image model "${requestedModel}". Supported models: ${Object.keys(IMAGE_MODEL_CAPABILITIES).join(', ')}.`,
      latencyMs: Date.now() - startTime,
    };
  }

  const primaryModelId = requestedModel as SupportedImageModelId;
  // Never auto-switch to paid Nano Banana Pro; only allow standard single-model execution or Nano Banana 2.1 -> Flash Lite
  const candidateModels: SupportedImageModelId[] =
    primaryModelId === 'gemini-nano-banana-2.1'
      ? ['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image']
      : [primaryModelId];

  const requestedAspect = String(params.aspectRatio || '1:1').trim();
  const cleanStyle = String(params.style || 'Realistic').trim();
  const styleDirective =
    IMAGE_STYLE_DIRECTIVES[cleanStyle] ||
    (cleanStyle && cleanStyle.toLowerCase() !== 'none' ? `${cleanStyle} style` : '');

  const finalPrompt =
    mode === 'edit'
      ? styleDirective
        ? `Edit the attached reference image carefully while preserving key identity and composition unless instructed otherwise: ${cleanPrompt}\n\nStyle direction: ${styleDirective}.`
        : `Edit the attached reference image carefully while preserving key identity and composition unless instructed otherwise: ${cleanPrompt}`
      : styleDirective
      ? `${cleanPrompt}\n\nStyle direction: ${styleDirective}.`
      : cleanPrompt;

  let refBase64 = '';
  let refMime = params.referenceImageMimeType || 'image/jpeg';
  if (mode === 'edit') {
    const rawRef = String(params.referenceImageData || '');
    if (!rawRef) {
      return {
        ok: false as const,
        status: 400,
        error: 'Reference image upload is required for Photo Editing.',
        latencyMs: Date.now() - startTime,
      };
    }
    const mimeMatch = rawRef.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,/i);
    if (!mimeMatch) {
      return {
        ok: false as const,
        status: 400,
        error: 'Invalid reference image format. Upload PNG, JPG, or WebP.',
        latencyMs: Date.now() - startTime,
      };
    }
    refMime = mimeMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : mimeMatch[1].toLowerCase();
    refBase64 = rawRef.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  }

  let lastClassified: { status: number; message: string } | null = null;
  let safeAspect = '1:1';

  for (const modelId of candidateModels) {
    const cap = IMAGE_MODEL_CAPABILITIES[modelId];
    safeAspect = (cap.aspectRatios as readonly string[]).includes(requestedAspect)
      ? requestedAspect
      : '1:1';

    if ((rasterQuotaCooldownUntil.get(modelId) ?? 0) > Date.now()) {
      lastClassified = {
        status: 429,
        message: 'Gemini image generation quota or rate limit reached for raster model.',
      };
      continue;
    }

    const requestedResolution = String(params.resolution || '').trim().toUpperCase();
    const safeResolution =
      cap.supportsResolution && (cap.resolutions as readonly string[]).includes(requestedResolution)
        ? requestedResolution
        : cap.supportsResolution
        ? '1K'
        : undefined;

    const imageConfig: { aspectRatio: string; imageSize?: string } = {
      aspectRatio: safeAspect,
    };
    if (safeResolution) {
      imageConfig.imageSize = safeResolution;
    }

    const contentsPayload =
      mode === 'edit'
        ? {
            parts: [
              { inlineData: { mimeType: refMime, data: refBase64 } },
              { text: finalPrompt },
            ],
          }
        : {
            parts: [{ text: finalPrompt }],
          };

    try {
      const response = await withTimeout(
        params.ai.models.generateContent({
          model: modelId,
          contents: contentsPayload,
          config: {
            imageConfig,
          },
        }),
        30000
      );

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      let base64Image: string | null = null;
      let mimeType = 'image/png';
      const textParts: string[] = [];

      for (const part of parts) {
        if (part.inlineData?.data) {
          base64Image = part.inlineData.data;
          mimeType = part.inlineData.mimeType || 'image/png';
        } else if (typeof part.text === 'string' && part.text.trim()) {
          textParts.push(part.text.trim());
        }
      }

      if (!base64Image) {
        const note = textParts.join(' ').slice(0, 300);
        lastClassified = {
          status: 422,
          message: note
            ? `No image was returned by ${modelId}: ${note}`
            : `No image data was returned by ${modelId}. Please try rephrasing your prompt.`,
        };
        continue;
      }

      rasterQuotaCooldownUntil.delete(modelId);
      return {
        ok: true as const,
        status: 200,
        imageDataUrl: `data:${mimeType};base64,${base64Image}`,
        mimeType,
        revisedPrompt: textParts.join(' ').trim() || undefined,
        providerUsed: cap.provider,
        modelUsed: modelId,
        mode,
        aspectRatio: safeAspect,
        resolution: safeResolution,
        style: cleanStyle,
        latencyMs: Date.now() - startTime,
      };
    } catch (err: any) {
      lastClassified = classifyImageGenError(err);
      if (lastClassified.status === 429 || lastClassified.status === 403) {
        rasterQuotaCooldownUntil.set(modelId, Date.now() + MODEL_COOLDOWN_MS);
      }
      console.warn(`Raster image model ${modelId} unavailable (${lastClassified.status}): ${lastClassified.message}`);
      if (lastClassified.status === 401) {
        break;
      }
    }
  }

  // Never substitute fake SVG for real image edits or direct raster generation endpoints unless explicitly opted in
  if (
    params.allowVectorFallback === true &&
    mode === 'generate' &&
    lastClassified &&
    (lastClassified.status === 429 || lastClassified.status === 403 || lastClassified.status === 404)
  ) {
    try {
      return await generateVectorFallbackSvg({
        ai: params.ai,
        prompt: cleanPrompt,
        style: cleanStyle,
        aspectRatio: safeAspect,
        startTime,
        notice:
          'Raster image models require paid-tier quota. Generated a crisp Vector Studio SVG illustration instead.',
      });
    } catch (svgErr: any) {
      const svgClassified = classifyImageGenError(svgErr);
      return {
        ok: false as const,
        status: svgClassified.status,
        error: svgClassified.message,
        latencyMs: Date.now() - startTime,
      };
    }
  }

  return {
    ok: false as const,
    status: lastClassified?.status || 502,
    error: lastClassified?.message || 'Failed to generate image from Gemini AI.',
    latencyMs: Date.now() - startTime,
  };
}

async function fetchUserImageQuotas(uid: string) {
  try {
    const [generation, edit] = await Promise.all([
      getDailyQuotaStatus({ scope: `image_gen_${uid}`, limit: IMAGE_GENERATION_DAILY_LIMIT }),
      getDailyQuotaStatus({ scope: `image_edit_${uid}`, limit: IMAGE_EDIT_DAILY_LIMIT }),
    ]);
    return {
      dateUtc: generation.dateUtc,
      generation: { used: generation.used, limit: generation.limit, remaining: generation.remaining },
      edit: { used: edit.used, limit: edit.limit, remaining: edit.remaining },
    };
  } catch {
    const today = new Date().toISOString().slice(0, 10);
    return {
      dateUtc: today,
      generation: { used: 0, limit: IMAGE_GENERATION_DAILY_LIMIT, remaining: IMAGE_GENERATION_DAILY_LIMIT },
      edit: { used: 0, limit: IMAGE_EDIT_DAILY_LIMIT, remaining: IMAGE_EDIT_DAILY_LIMIT },
    };
  }
}

app.get('/api/images/models', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const uid = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser?.uid || 'anonymous';
  const hasGeminiKey = Boolean(getGeminiClient());
  const allowPaidPro = process.env.GEMINI_ALLOW_PAID_IMAGE === 'true';
  const cfCredsAndEnabled = isCloudflareConfiguredAndEnabled();

  const [cfCatalog, cfDailyUsage, quotas] = await Promise.all([
    cfCredsAndEnabled
      ? fetchCloudflareImageCatalogCached().catch(() => ({
          ok: false as const,
          models: [],
          textToImageModels: [],
          imageToImageModels: [],
          videoModels: [],
          totalScanned: 0,
          rateLimited: false,
          latencyMs: 0,
          code: 'PROVIDER_ERROR',
          error: 'Unable to check Cloudflare image catalog.',
        }))
      : Promise.resolve({
          ok: false as const,
          models: [],
          textToImageModels: [],
          imageToImageModels: [],
          videoModels: [],
          totalScanned: 0,
          rateLimited: false,
          latencyMs: 0,
          code: getCloudflareConfig().enabled ? 'MISSING_CREDENTIALS' : 'PROVIDER_DISABLED',
          error: getCloudflareConfig().enabled
            ? 'Cloudflare credentials (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN) are not configured on the server.'
            : 'Cloudflare Workers AI is disabled via CLOUDFLARE_ENABLED=false.',
        }),
    cfCredsAndEnabled ? getCloudflareDailyUsageAsync().catch(() => getCloudflareDailyUsage()) : Promise.resolve(getCloudflareDailyUsage()),
    fetchUserImageQuotas(uid),
  ]);

  const compatibleCfGenModels = cfCatalog.ok
    ? cfCatalog.textToImageModels.filter((m) => m.schemaSupported !== false)
    : [];
  const compatibleCfEditModels = cfCatalog.ok
    ? cfCatalog.imageToImageModels.filter((m) => m.schemaSupported !== false)
    : [];

  const cfQuotaAvailable = cfDailyUsage.remaining > 0;
  const cfGenAvailable = cfCredsAndEnabled && cfCatalog.ok && cfQuotaAvailable && compatibleCfGenModels.length > 0;
  const cfEditAvailable = cfCredsAndEnabled && cfCatalog.ok && cfQuotaAvailable && compatibleCfEditModels.length > 0;

  const cfUnavailableReason = !cfCredsAndEnabled
    ? cfCatalog.error
    : !cfCatalog.ok
    ? cfCatalog.error
    : !cfQuotaAvailable
    ? `Cloudflare daily request quota reached (${cfDailyUsage.used}/${cfDailyUsage.limit}).`
    : compatibleCfGenModels.length === 0
    ? 'No schema-compatible text-to-image model found in Cloudflare live catalog.'
    : undefined;

  const providers = [
    {
      id: 'cloudflare',
      name: 'Cloudflare Workers AI',
      available: cfGenAvailable,
      supportsGeneration: cfGenAvailable,
      supportsEditing: cfEditAvailable,
      requiresPaidAuth: false,
      dailyUsage: cfDailyUsage,
      unavailableReason: cfUnavailableReason,
    },
    {
      id: 'gemini',
      name: 'Google Gemini Nano Banana',
      available: hasGeminiKey,
      supportsGeneration: hasGeminiKey,
      supportsEditing: hasGeminiKey,
      requiresPaidAuth: false,
      unavailableReason: hasGeminiKey ? undefined : 'GEMINI_API_KEY is not configured on the server.',
    },
    {
      id: 'gemini-pro',
      name: 'Google Nano Banana Pro',
      available: hasGeminiKey && allowPaidPro,
      supportsGeneration: hasGeminiKey && allowPaidPro,
      supportsEditing: hasGeminiKey && allowPaidPro,
      requiresPaidAuth: true,
      unavailableReason: !hasGeminiKey
        ? 'GEMINI_API_KEY is not configured on the server.'
        : !allowPaidPro
        ? 'Paid Nano Banana Pro is disabled by default unless explicitly authorized on the server (GEMINI_ALLOW_PAID_IMAGE=true).'
        : undefined,
    },
  ];

  const cfModels = (cfCatalog.ok ? [...compatibleCfGenModels, ...compatibleCfEditModels] : [])
    .filter((m, idx, arr) => arr.findIndex((x) => x.id === m.id) === idx)
    .map((m) => ({
      id: m.id,
      provider: 'cloudflare' as const,
      label: `${m.id} (Cloudflare)`,
      description: m.description,
      aspectRatios: m.aspectRatios,
      resolutions: [] as string[],
      supportsResolution: false,
      supportsDimensions: m.supportsDimensions,
      supportsGeneration: m.capabilities.includes('text-to-image'),
      supportsEditing: m.capabilities.includes('image-to-image'),
      supportsNegativePrompt: m.supportsNegativePrompt,
      inputEncoding: m.inputEncoding,
      allowedProperties: m.allowedProperties,
      schemaSupported: m.schemaSupported,
      requiresPaidAuth: m.isPaidBlockedByDefault,
      available: cfCredsAndEnabled && cfQuotaAvailable && m.schemaSupported !== false,
    }));

  const geminiModels = Object.values(IMAGE_MODEL_CAPABILITIES).map((m) => ({
    ...m,
    supportsDimensions: true,
    inputEncoding: 'json' as const,
    schemaSupported: true,
    available:
      m.provider === 'gemini-pro'
        ? hasGeminiKey && allowPaidPro
        : hasGeminiKey,
  }));

  const allModels = [...cfModels, ...geminiModels];
  const defaultProvider = cfGenAvailable ? 'cloudflare' : 'gemini';
  const defaultModel = cfGenAvailable
    ? compatibleCfGenModels[0].id
    : 'gemini-3.1-flash-lite-image';

  res.json({
    defaultProvider,
    defaultModel,
    providers,
    models: allModels,
    quotas,
  });
});

app.post('/api/images/generate', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  const uid = (req as Request & { authUser?: AuthenticatedFirebaseUser }).authUser?.uid || 'anonymous';
  const mode: 'generate' | 'edit' = req.body?.mode === 'edit' ? 'edit' : 'generate';
  const prompt = String(req.body?.prompt || '').trim();
  const negativePrompt = typeof req.body?.negativePrompt === 'string' ? req.body.negativePrompt.trim() : undefined;
  const style = req.body?.style;
  const aspectRatio = req.body?.aspectRatio || '1:1';
  const resolution = req.body?.resolution;
  const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const requestedProvider = typeof req.body?.provider === 'string' ? req.body.provider.trim() : '';
  const referenceImageData = typeof req.body?.referenceImageData === 'string' ? req.body.referenceImageData : undefined;
  const referenceImageMimeType = typeof req.body?.referenceImageMimeType === 'string' ? req.body.referenceImageMimeType : 'image/jpeg';
  const allowGeminiFallback = req.body?.allowGeminiFallback === true;
  const steps = typeof req.body?.steps === 'number' && Number.isFinite(req.body.steps) ? req.body.steps : undefined;
  const seed = typeof req.body?.seed === 'number' && Number.isFinite(req.body.seed) ? req.body.seed : undefined;
  const guidance = typeof req.body?.guidance === 'number' && Number.isFinite(req.body.guidance) ? req.body.guidance : undefined;
  const idempotencyKey = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : undefined;

  if (!prompt) {
    res.status(400).json({
      ok: false,
      error: mode === 'edit' ? 'Please provide photo editing instructions.' : 'Please enter an image prompt.',
    });
    return;
  }

  if (mode === 'edit') {
    if (!referenceImageData || referenceImageData.length > 14 * 1024 * 1024) {
      res.status(400).json({
        ok: false,
        error: 'Upload a valid reference photo (under 10MB) for photo editing.',
      });
      return;
    }
  }

  // Enforce entryPoint-based provider routing strictly on the server:
  // Normal Chat -> Cloud AI (cloudflare) only, zero Nano Banana fallback.
  // Dedicated Image Generator / Image Edit -> User-selectable Nano Banana (gemini) or Cloud AI (cloudflare).
  const policyDecision = resolveImageRoutePolicy({
    entryPoint: req.body?.entryPoint,
    mode,
    requestedProvider,
    requestedModel,
    allowGeminiFallback,
  });

  if (!policyDecision.ok) {
    res.status(policyDecision.status).json({
      ok: false,
      code: policyDecision.code,
      error: policyDecision.error,
      entryPoint: policyDecision.entryPoint,
      openImageGeneratorSuggested: policyDecision.openImageGeneratorSuggested,
    });
    return;
  }

  const entryPoint = policyDecision.entryPoint;
  const inferredProvider = policyDecision.provider;
  const effectiveAllowGeminiFallback = policyDecision.allowGeminiFallback;

  const allowPaidPro = process.env.GEMINI_ALLOW_PAID_IMAGE === 'true';
  if ((inferredProvider === 'gemini-pro' || requestedModel === 'gemini-3-pro-image') && !allowPaidPro) {
    res.status(402).json({
      ok: false,
      code: 'PAID_MODEL_DISABLED',
      error: 'Nano Banana Pro requires paid authorization and is disabled by default to protect against unexpected billing.',
    });
    return;
  }

  const imageFeature: MeteredFeatureType = mode === 'edit' ? 'image_edit' : 'image_generate';
  const imgQuota = await reserveFeatureUsageOrRespond(req, res, imageFeature);
  if (!imgQuota.ok) return;
  attachMeteredUsageFinalizer(res, imgQuota.ctx, '/api/images/generate', (b) => ({
    provider: b?.providerUsed || inferredProvider,
    modelUsed: b?.modelUsed || requestedModel,
    inputText: prompt,
    outputText: '',
  }));

  const quotaScope = mode === 'edit' ? `image_edit_${uid}` : `image_gen_${uid}`;
  const quotaLimit = mode === 'edit' ? IMAGE_EDIT_DAILY_LIMIT : IMAGE_GENERATION_DAILY_LIMIT;

  try {
    const output = await checkAndRecordIdempotency(
      { idempotencyKey, uid, scope: `img_${mode}` },
      async () => {
        const reserved = await atomicReserveAndExecuteQuota(
          { scope: quotaScope, limit: quotaLimit, releaseOnFailure: true },
          async () => {
            if (inferredProvider === 'cloudflare') {
              try {
                const cfRes = await callCloudflareImageGeneration({
                  prompt,
                  negativePrompt,
                  aspectRatio,
                  mode,
                  referenceImageData,
                  referenceImageMimeType,
                  steps,
                  seed,
                  guidance,
                  requestedModel: requestedModel || undefined,
                  res,
                });
                return {
                  ok: true as const,
                  status: 200,
                  imageDataUrl: cfRes.imageDataUrl,
                  mimeType: cfRes.mimeType,
                  providerUsed: 'cloudflare',
                  modelUsed: cfRes.modelUsed,
                  mode,
                  aspectRatio: cfRes.aspectRatio,
                  style: style || 'Realistic',
                  encodingUsed: cfRes.encodingUsed,
                  usedProperties: cfRes.usedProperties,
                  latencyMs: Date.now() - startTime,
                };
              } catch (cfErr: any) {
                // Normal Chat NEVER falls back to Gemini Nano Banana under any circumstance
                const ai =
                  entryPoint !== 'chat' && effectiveAllowGeminiFallback
                    ? getGeminiClient()
                    : null;
                if (entryPoint !== 'chat' && effectiveAllowGeminiFallback && ai) {
                  const gemFallback = await generateRasterImageWithGemini({
                    ai,
                    prompt,
                    style,
                    aspectRatio,
                    resolution,
                    model: 'gemini-3.1-flash-lite-image',
                    mode,
                    referenceImageData,
                    referenceImageMimeType,
                    allowVectorFallback: false,
                  });
                  if (gemFallback.ok) {
                    return {
                      ...gemFallback,
                      fallbackNotice: `Cloudflare image request failed (${sanitizeErrorMessage(cfErr?.message || 'Unavailable')}). Used explicitly permitted Gemini fallback.`,
                    };
                  }
                }
                throw cfErr;
              }
            }

            const ai = getGeminiClient();
            if (!ai) {
              const err: any = new Error('Gemini API key is not configured on the server.');
              err.status = 400;
              throw err;
            }

            const gemRes = await generateRasterImageWithGemini({
              ai,
              prompt,
              style,
              aspectRatio,
              resolution,
              model: requestedModel || 'gemini-3.1-flash-lite-image',
              mode,
              referenceImageData,
              referenceImageMimeType,
              allowVectorFallback: false,
            });

            if (!gemRes.ok) {
              const err: any = new Error(gemRes.error || 'Image generation failed.');
              err.status = gemRes.status || 502;
              throw err;
            }
            return gemRes;
          }
        );

        const quotas = await fetchUserImageQuotas(uid);
        return {
          ...reserved.result,
          generatedAt: new Date().toISOString(),
          status: 'completed',
          quotas,
        };
      }
    );

    res.json(output);
  } catch (err: any) {
    const status = Number(err?.status || err?.statusCode || 502);
    const quotas = await fetchUserImageQuotas(uid);
    res.status(status >= 400 && status < 600 ? status : 502).json({
      ok: false,
      code: err?.code || undefined,
      error: sanitizeErrorMessage(err?.message || 'Unable to process image request.'),
      quotas,
      entryPoint,
      providerAttempted: inferredProvider,
      ...(entryPoint === 'chat' ? { openImageGeneratorSuggested: true } : {}),
      latencyMs: Date.now() - startTime,
    });
  }
});

app.post('/api/studio/image', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      task = 'describe',
      prompt = '',
      imageData,
      imageMimeType = 'image/jpeg',
      targetLanguage = 'en',
      style,
      aspectRatio,
      resolution,
      model,
      entryPoint: rawEntryPoint,
    } = req.body;

    const cleanEntryPoint = String(rawEntryPoint || '').trim().toLowerCase();
    if (
      (cleanEntryPoint === 'chat' || cleanEntryPoint === 'normal_chat' || cleanEntryPoint === 'chat_composer') &&
      (task === 'generate-image' || task === 'generate-svg')
    ) {
      res.status(403).json({
        ok: false,
        code: 'CHAT_PROVIDER_RESTRICTED',
        error:
          'Normal Chat image generation uses Cloud AI only (/api/images/generate). Open Image Studio to use Gemini Nano Banana.',
        openImageGeneratorSuggested: true,
      });
      return;
    }

    const allowPaidPro = process.env.GEMINI_ALLOW_PAID_IMAGE === 'true';
    if (task === 'generate-image' && String(model || '').trim() === 'gemini-3-pro-image' && !allowPaidPro) {
      res.status(402).json({
        ok: false,
        code: 'PAID_MODEL_DISABLED',
        error: 'Nano Banana Pro requires paid authorization and is disabled by default to protect against unexpected billing.',
      });
      return;
    }

    const studioFeature: MeteredFeatureType =
      task === 'generate-image' || task === 'generate-svg' ? 'image_generate' : 'image_analyze';
    const studioQuota = await reserveFeatureUsageOrRespond(req, res, studioFeature);
    if (!studioQuota.ok) return;
    attachMeteredUsageFinalizer(res, studioQuota.ctx, '/api/studio/image', (b) => ({
      provider: b?.providerUsed || 'gemini',
      modelUsed: b?.modelUsed || model,
      inputText: String(prompt || ''),
      outputText: String(b?.analysis || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    if (task === 'generate-image') {
      const result = await generateRasterImageWithGemini({
        ai,
        prompt,
        style,
        aspectRatio,
        resolution,
        model,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, latencyMs: result.latencyMs });
        return;
      }
      res.json(result);
      return;
    }

    if (task === 'generate-svg') {
      if (!String(prompt).trim()) {
        res.status(400).json({ error: 'Please describe the artwork or diagram you want to generate.' });
        return;
      }

      const svgPrompt = `Create a rich, crisp, standalone SVG illustration (viewBox="0 0 800 500") representing: "${String(prompt).slice(0, 600)}".
Use clean gradients, layered geometric and organic paths, balanced colors, and zero external images or scripts.`;

      const { response, modelUsed } = await generateWithModelFallback(
        ai,
        (model) => ({
          model,
          contents: svgPrompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                svgMarkup: { type: Type.STRING, description: 'Complete valid <svg viewBox="0 0 800 500" xmlns="http://www.w3.org/2000/svg">...</svg> code' },
                palette: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: ['title', 'description', 'svgMarkup'],
            },
          },
        }),
        14000,
        20000
      );

      const parsed = extractJsonText(response.text);
      res.json({
        ...parsed,
        modelUsed,
        latencyMs: Date.now() - startTime,
      });
      return;
    }

    if (!imageData || typeof imageData !== 'string') {
      res.status(400).json({ error: 'Image upload is required for visual analysis.' });
      return;
    }

    const mimeMatch = imageData.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
    const detectedMime = mimeMatch ? mimeMatch[1] : imageMimeType;
    const cleanBase64 = imageData.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    const langName = LANGUAGE_NAMES[targetLanguage] || 'English';

    const taskPrompts: Record<string, string> = {
      describe: `Provide a thorough, structured visual description of this image in ${langName}. Include scene composition, subjects, mood, colors, and context.`,
      ocr: `Extract ALL visible text from this image accurately, preserving line breaks and structure. Also provide a ${langName} translation if the text is in another language.`,
      screenshot: `Analyze this UI or code screenshot carefully: explain what the screen shows, identify errors or UX/code issues if any, and suggest concrete improvements.`,
      'edit-plan': `Provide creative and technical image editing suggestions (lighting, framing, color grading, crop, contrast, CSS filter values) tailored to this photo and the user's goal: "${prompt || 'Make it look studio-grade'}".`,
    };

    const instruction = `${taskPrompts[task] || taskPrompts.describe}\nAdditional user prompt: ${prompt || 'None'}`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: {
          parts: [
            { inlineData: { mimeType: detectedMime, data: cleanBase64 } },
            { text: instruction },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              analysis: { type: Type.STRING, description: 'Markdown formatted detailed analysis' },
              extractedText: { type: Type.STRING, description: 'All OCR text found in the image, or empty string if none' },
              highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
              editSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['analysis', 'extractedText', 'highlights'],
          },
        },
      }),
      14000,
      20000
    );

    const parsed = extractJsonText(response.text);
    res.json({
      ...parsed,
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 6. CODING LAB ENDPOINT (HTML, CSS, JS, Python, SQL)
app.post('/api/coding', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      language = 'javascript',
      mode = 'explain',
      code = '',
      prompt = '',
      memoryContext,
    } = req.body;

    if (!String(code).trim() && !String(prompt).trim()) {
      res.status(400).json({ error: 'Please enter a prompt or code snippet.' });
      return;
    }

    const codingQuota = await reserveFeatureUsageOrRespond(req, res, 'coding');
    if (!codingQuota.ok) return;
    attachMeteredUsageFinalizer(res, codingQuota.ctx, '/api/coding', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: `${prompt || ''}\n${code || ''}`,
      outputText: String(b?.explanation || b?.code || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const memoryBlock = buildMemoryBlock(memoryContext);
    const systemInstruction = `You are Aadesh AI Coding Lab, a senior software architect and patient coding mentor supporting HTML, CSS, JavaScript, Python, and SQL.${memoryBlock}`;

    const userInstruction = `Language: ${language}
Mode: ${mode} (explain | debug | review | build | lesson)
User goal / question: ${prompt || 'Analyze and improve the code.'}

Source Code:
\`\`\`${language}
${String(code).slice(0, 24000)}
\`\`\`

If language is html, css, or javascript and mode is "build" or "lesson", also populate runnable "htmlCode", "cssCode", and "jsCode" for live preview where helpful.`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: userInstruction,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              explanation: { type: Type.STRING, description: 'Clear Markdown explanation, bug fixes, or beginner-friendly lesson' },
              code: { type: Type.STRING, description: 'Clean improved or generated primary code' },
              htmlCode: { type: Type.STRING },
              cssCode: { type: Type.STRING },
              jsCode: { type: Type.STRING },
              tips: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['title', 'explanation', 'code', 'tips'],
          },
        },
      }),
      14000,
      20000
    );

    const parsed = extractJsonText(response.text);
    res.json({
      ...parsed,
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 7. STUDY HUB ENDPOINT (Notes, MCQ Quizzes, Practice Tests, Math, English/Nepali)
app.post('/api/study', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      mode = 'notes',
      topic = '',
      language = 'bilingual',
      questionCount = 5,
      extraContext = '',
      memoryContext,
    } = req.body;

    if (!String(topic).trim()) {
      res.status(400).json({ error: 'Please provide a topic or math problem to study.' });
      return;
    }

    const studyQuota = await reserveFeatureUsageOrRespond(req, res, 'study');
    if (!studyQuota.ok) return;
    attachMeteredUsageFinalizer(res, studyQuota.ctx, '/api/study', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(topic || ''),
      outputText: String(b?.notesMarkdown || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const count = Math.max(3, Math.min(10, Number(questionCount) || 5));
    const langInstruction =
      language === 'ne'
        ? 'Respond primarily in natural Nepali (नेपाली) with key English technical terms in parentheses.'
        : language === 'en'
          ? 'Respond in clear English.'
          : 'Provide clear English study material AND helpful Nepali (नेपाली) explanations/summary so learners master concepts in both languages.';

    const memoryBlock = buildMemoryBlock(memoryContext);
    const prompt = `Mode: ${mode}
Topic / Problem: ${String(topic).slice(0, 2000)}
Additional instructions: ${String(extraContext).slice(0, 2000)}
${langInstruction}${memoryBlock}

If mode is "mcq", "practice_test", or "exam_prep", generate ${count} well-crafted multiple choice questions with 4 options each, the 0-based correctIndex, an explanation, and a brief Nepali hint. Even for "notes", "math", or "english_nepali", include 3 quick check questions so the student can test understanding.`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              notesMarkdown: { type: Type.STRING, description: 'Detailed study notes, math step-by-step solution, or exam prep guide in Markdown' },
              nepaliSummary: { type: Type.STRING, description: 'Concise Nepali explanation of the core concept' },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                    nepaliHint: { type: Type.STRING },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation'],
                },
              },
            },
            required: ['title', 'notesMarkdown', 'nepaliSummary', 'questions'],
          },
        },
      }),
      15000,
      22000
    );

    const parsed = extractJsonText(response.text);
    res.json({
      ...parsed,
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 7B. ADVANCED AI STUDY MODE TUTOR ENDPOINT (Socratic + Direct, Multilingual, Provider Failover)
app.post('/api/study/tutor', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      subject = 'General Knowledge',
      topic = '',
      question = '',
      level = 'Intermediate',
      teachingStyle = 'Socratic',
      explanationLength = 'Medium',
      guidanceMode = 'socratic_hint',
      language = 'en',
      studyGoal = 'understand_concept',
      history = [],
      memoryContext,
      aiProvider,
      aiModel,
      autoFailover = true,
    } = req.body || {};

    const cleanQuestion = String(question || '').trim().slice(0, 4000);
    const cleanTopic = String(topic || '').trim().slice(0, 400);
    const cleanSubject = String(subject || 'General Knowledge').trim().slice(0, 120) || 'General Knowledge';

    if (!cleanQuestion && !cleanTopic) {
      res.status(400).json({ ok: false, error: 'Please provide a question or study topic.' });
      return;
    }

    const tutorQuota = await reserveFeatureUsageOrRespond(req, res, 'study');
    if (!tutorQuota.ok) return;
    attachMeteredUsageFinalizer(res, tutorQuota.ctx, '/api/study/tutor', (b) => ({
      provider: b?.providerUsed || normalizeAIProviderId(aiProvider),
      modelUsed: b?.modelUsed,
      inputText: cleanQuestion || cleanTopic,
      outputText: String(b?.reply || ''),
    }));

    const safeLevel = ['Beginner', 'Elementary', 'Intermediate', 'Advanced', 'Expert'].includes(String(level))
      ? String(level)
      : 'Intermediate';
    const safeStyle = ['Friendly', 'Detailed', 'Exam-focused', 'Socratic'].includes(String(teachingStyle))
      ? String(teachingStyle)
      : 'Socratic';
    const safeLength = ['Short', 'Medium', 'Detailed'].includes(String(explanationLength))
      ? String(explanationLength)
      : 'Medium';
    const safeGuidance = ['socratic_hint', 'direct_explain', 'step_by_step', 'practice_check'].includes(String(guidanceMode))
      ? String(guidanceMode)
      : 'socratic_hint';
    const safeGoal = ['understand_concept', 'exam_prep', 'homework_help', 'revision'].includes(String(studyGoal))
      ? String(studyGoal)
      : 'understand_concept';

    const langCode = String(language || 'en').trim().slice(0, 20) || 'en';
    const langName = langCode === 'bilingual' ? 'English and Nepali' : (LANGUAGE_NAMES[langCode] || langCode);

    const levelDirectives: Record<string, string> = {
      Beginner: 'Use plain everyday language, gentle analogies, zero jargon, and tiny steps.',
      Elementary: 'Keep foundational with simple concrete examples and encouraging wording.',
      Intermediate: 'Use high-school / introductory-college clarity with worked steps.',
      Advanced: 'Explore deeper theory, edge cases, derivations, and conceptual connections.',
      Expert: 'Deliver technical rigor, nuances, formal precision, and advanced synthesis.',
    };
    const styleDirectives: Record<string, string> = {
      Socratic: 'Lead with guided discovery: give useful framing + hint and ask a guiding check question.',
      Friendly: 'Warm, patient, encouraging mentor voice.',
      Detailed: 'Systematic breakdown with numbered steps, definitions, and concrete worked examples.',
      'Exam-focused': 'Highlight key definitions, marking criteria, common traps, and quick recall cues.',
    };
    const lengthDirectives: Record<string, string> = {
      Short: 'Keep concise (2–4 focused paragraphs or tight bullets).',
      Medium: 'Balanced depth with one clear worked example.',
      Detailed: 'Thorough walkthrough with multiple angles, examples, and pitfalls.',
    };
    const guidanceDirectives: Record<string, string> = {
      socratic_hint:
        'SOCRATIC HINT-FIRST MODE: Scaffold the reasoning with hints and guiding questions rather than giving away a full passive answer immediately (unless the learner asks for a pure definition).',
      direct_explain:
        'DIRECT EXPLANATION MODE: Provide a clear, direct, structured explanation immediately, followed by a quick check question.',
      step_by_step:
        'STEP-BY-STEP MODE: Walk through the solution or concept sequentially (Step 1, Step 2, Step 3).',
      practice_check:
        'PRACTICE CHECK MODE: Assess the student’s reasoning constructively, highlight what is right/missing, and pose a follow-up check.',
    };
    const goalDirectives: Record<string, string> = {
      understand_concept: 'deep conceptual clarity',
      exam_prep: 'exam readiness and high-yield recall',
      homework_help: 'guided homework problem solving',
      revision: 'rapid structured revision',
    };

    const langInstruction =
      langCode === 'bilingual'
        ? 'Respond in clear English AND include helpful Nepali (नेपाली) explanations/key terms.'
        : `Write the tutoring response naturally in ${langName} (${langCode}). Preserve formulas and code syntax accurately.`;

    const memoryBlock = buildMemoryBlock(memoryContext);
    const systemInstruction = `You are the Aadesh AI Study Mode Tutor ("One AI. Endless Possibilities.").
Subject: ${cleanSubject}
Topic Focus: ${cleanTopic || 'General topic in ' + cleanSubject}
Teaching Level: ${safeLevel} (${levelDirectives[safeLevel]})
Teaching Style: ${safeStyle} (${styleDirectives[safeStyle]})
Length: ${safeLength} (${lengthDirectives[safeLength]})
Student Goal: ${goalDirectives[safeGoal]}
${guidanceDirectives[safeGuidance]}
Language Rule: ${langInstruction}${memoryBlock}

If the question is ambiguous or missing values, point out what is missing honestly and ask a focused clarifying question.
Return clean Markdown in "reply", a helpful "hint" (optional or empty string), a concise "checkQuestion" to test active understanding, 2-3 short clickable "nextSteps" prompts, and a concise "detectedTopic" label.`;

    const promptText = cleanTopic
      ? `[Topic: ${cleanTopic}]\n${cleanQuestion || `Help me study ${cleanTopic} in ${cleanSubject}.`}`
      : cleanQuestion;

    const normalizedHistory = Array.isArray(history)
      ? history
          .slice(-8)
          .filter((m: any) => m && typeof m.content === 'string' && m.content.trim() && !m.isError)
          .map((m: any) => ({
            role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
            content: String(m.content).slice(0, 3000),
          }))
      : [];

    const requestedProvider = normalizeAIProviderId(aiProvider);
    const requestedModel = typeof aiModel === 'string' ? aiModel.trim() : '';
    const isAutoFailover = autoFailover !== false;

    const { orderedCandidates, skippedDueToCooldown } = resolveOrderedFailoverCandidates({
      preferredProvider: requestedProvider,
      autoFailoverEnabled: isAutoFailover,
      isConfigured: isProviderConfiguredOnServer,
      cooldowns: providerFailoverCooldowns,
    });

    if (orderedCandidates.length === 0) {
      const meta = AI_PROVIDER_METADATA[requestedProvider];
      res.status(400).json({
        ok: false,
        error: `${meta.name} is not configured on the server. Set ${meta.envVarName}.`,
      });
      return;
    }

    let lastFailoverError: any = null;
    let firstFailedInfo: {
      failedProvider: AIProviderId;
      failedModel?: string;
      reasonCode: string;
      errorMessage: string;
    } | null = skippedDueToCooldown.includes(requestedProvider)
      ? {
          failedProvider: requestedProvider,
          failedModel: requestedModel || AI_PROVIDER_METADATA[requestedProvider].defaultModel,
          reasonCode: 'COOLDOWN_ACTIVE',
          errorMessage: 'Preferred provider temporarily in cooldown.',
        }
      : null;

    const defaultNextSteps = [
      'Explain even simpler',
      'Give me a real-world example',
      safeGuidance === 'socratic_hint' ? 'Show the full explanation' : 'Quiz me with a quick question',
    ];

    for (let pIdx = 0; pIdx < orderedCandidates.length; pIdx++) {
      const activeProviderToTry = orderedCandidates[pIdx];

      if (activeProviderToTry === 'cloudflare') {
        if (!isCloudflareConfiguredAndEnabled()) continue;
        let attemptedModel = activeProviderToTry === requestedProvider ? requestedModel : '';
        try {
          const cfMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
            {
              role: 'system',
              content: `${systemInstruction}\n\nReturn valid JSON:\n{"reply":"markdown tutor response","hint":"short helpful hint","checkQuestion":"1 active recall check question","nextSteps":["short action 1","short action 2","short action 3"],"detectedTopic":"short topic title"}`,
            },
            ...normalizedHistory,
            { role: 'user', content: promptText },
          ];
          const cfResult = await callCloudflareChatCompletion({
            requestedModel: activeProviderToTry === requestedProvider ? requestedModel : undefined,
            messages: cfMessages,
            temperature: 0.45,
            maxTokens: 900,
            timeoutMs: 24000,
            res,
          });
          attemptedModel = cfResult.modelUsed;
          let parsed: Record<string, any> = {};
          try {
            parsed = extractJsonText(cfResult.text);
          } catch {}
          const latencyMs = Date.now() - startTime;
          recordProviderGenerationResult('cloudflare', {
            verified: true,
            model: cfResult.modelUsed,
            latencyMs,
            source: 'chat',
          });
          providerFailoverCooldowns.delete('cloudflare');
          res.json({
            ok: true,
            reply: parsed.reply || cfResult.text,
            hint: typeof parsed.hint === 'string' ? parsed.hint : '',
            checkQuestion: typeof parsed.checkQuestion === 'string' ? parsed.checkQuestion : '',
            nextSteps: Array.isArray(parsed.nextSteps) && parsed.nextSteps.length > 0 ? parsed.nextSteps.slice(0, 4) : defaultNextSteps,
            detectedTopic: parsed.detectedTopic || cleanTopic || cleanSubject,
            providerUsed: 'cloudflare',
            modelUsed: cfResult.modelUsed,
            failoverOccurred: activeProviderToTry !== requestedProvider,
            latencyMs,
          });
          return;
        } catch (cfErr: any) {
          lastFailoverError = cfErr;
          const isEligible = isProviderFailoverEligibleError(cfErr);
          const reasonCode = extractFailoverReasonCode(cfErr);
          const safeErrText = sanitizeErrorMessage(cfErr);
          recordProviderGenerationResult('cloudflare', {
            verified: false,
            model: attemptedModel || 'cloudflare-catalog',
            latencyMs: Date.now() - startTime,
            error: safeErrText,
            code: reasonCode,
            source: 'chat',
          });
          if (!isEligible || !isAutoFailover || pIdx === orderedCandidates.length - 1) {
            if (!isEligible || !isAutoFailover) throw cfErr;
            break;
          }
          providerFailoverCooldowns.set('cloudflare', Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
          if (!firstFailedInfo) {
            firstFailedInfo = { failedProvider: 'cloudflare', failedModel: attemptedModel, reasonCode, errorMessage: safeErrText };
          }
          continue;
        }
      }

      if (activeProviderToTry === 'groq' || activeProviderToTry === 'openrouter') {
        const apiKey = activeProviderToTry === 'groq' ? getGroqApiKey() : getOpenRouterApiKey();
        if (!apiKey) continue;
        let attemptedModel = AI_PROVIDER_METADATA[activeProviderToTry].defaultModel;
        try {
          const catalogResult =
            activeProviderToTry === 'groq'
              ? await fetchGroqModelsCached(apiKey)
              : await fetchOpenRouterCatalogCached();
          const targetModelParam = activeProviderToTry === requestedProvider ? requestedModel : undefined;
          const resolvedModel = resolveSafeModelForProvider(activeProviderToTry, catalogResult.models, targetModelParam, {
            allowPaidExplicit: activeProviderToTry === requestedProvider && Boolean(requestedModel),
            requireInCatalog: catalogResult.source === 'live',
          });
          attemptedModel = resolvedModel.modelId;

          const oaiMessages = buildOpenAICompatibleMessages({
            provider: activeProviderToTry,
            modelId: resolvedModel.modelId,
            supportsVision: false,
            systemInstruction: `${systemInstruction}\n\nReturn valid JSON:\n{"reply":"markdown tutor response","hint":"short helpful hint","checkQuestion":"1 active recall check question","nextSteps":["short action 1","short action 2","short action 3"],"detectedTopic":"short topic title"}`,
            messages: normalizedHistory.map((m) => ({ role: m.role === 'user' ? 'user' : 'model', content: m.content })),
            currentTextPrompt: promptText,
          });

          const { text: rawText, modelUsed } = await callOpenAICompatibleCompletion({
            provider: activeProviderToTry,
            apiKey,
            model: resolvedModel.modelId,
            messages: oaiMessages,
            jsonMode: true,
            timeoutMs: 24000,
            allowFreeRouterFallback: activeProviderToTry === 'openrouter' && resolvedModel.isFree,
          });

          let parsed: Record<string, any> = {};
          try {
            parsed = extractJsonText(rawText);
          } catch {}
          const latencyMs = Date.now() - startTime;
          recordProviderGenerationResult(activeProviderToTry, {
            verified: true,
            model: modelUsed,
            latencyMs,
            source: 'chat',
          });
          providerFailoverCooldowns.delete(activeProviderToTry);
          const isFailover = activeProviderToTry !== requestedProvider;
          if (isFailover && firstFailedInfo) {
            recordFailoverEvent({
              failedProvider: firstFailedInfo.failedProvider,
              failedModel: firstFailedInfo.failedModel,
              reasonCode: firstFailedInfo.reasonCode,
              errorMessage: firstFailedInfo.errorMessage,
              fallbackProvider: activeProviderToTry,
              fallbackModel: modelUsed,
              success: true,
              endpoint: '/api/study/tutor',
              latencyMs,
            });
          }
          res.json({
            ok: true,
            reply: parsed.reply || rawText,
            hint: typeof parsed.hint === 'string' ? parsed.hint : '',
            checkQuestion: typeof parsed.checkQuestion === 'string' ? parsed.checkQuestion : '',
            nextSteps: Array.isArray(parsed.nextSteps) && parsed.nextSteps.length > 0 ? parsed.nextSteps.slice(0, 4) : defaultNextSteps,
            detectedTopic: parsed.detectedTopic || cleanTopic || cleanSubject,
            providerUsed: activeProviderToTry,
            modelUsed,
            failoverOccurred: isFailover,
            latencyMs,
          });
          return;
        } catch (oaiErr: any) {
          lastFailoverError = oaiErr;
          const isEligible = isProviderFailoverEligibleError(oaiErr);
          const reasonCode = extractFailoverReasonCode(oaiErr);
          const safeErrText = sanitizeErrorMessage(oaiErr);
          recordProviderGenerationResult(activeProviderToTry, {
            verified: false,
            model: attemptedModel,
            latencyMs: Date.now() - startTime,
            error: safeErrText,
            code: reasonCode,
            source: 'chat',
          });
          if (!isEligible || !isAutoFailover || pIdx === orderedCandidates.length - 1) {
            if (!isEligible || !isAutoFailover) throw oaiErr;
            break;
          }
          providerFailoverCooldowns.set(activeProviderToTry, Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
          if (!firstFailedInfo) {
            firstFailedInfo = { failedProvider: activeProviderToTry, failedModel: attemptedModel, reasonCode, errorMessage: safeErrText };
          }
          continue;
        }
      }

      // Google Gemini execution
      const ai = getGeminiClient();
      if (!ai) continue;
      let attemptedGemModel = sanitizeModelName(
        activeProviderToTry === requestedProvider && requestedModel
          ? requestedModel
          : process.env.GEMINI_MODEL || GEMINI_RELIABLE_OVERLOAD_MODEL
      );
      try {
        const contents = [
          ...normalizedHistory.map((m) => ({
            role: m.role === 'user' ? ('user' as const) : ('model' as const),
            parts: [{ text: m.content }],
          })),
          { role: 'user' as const, parts: [{ text: promptText }] },
        ];

        const { response, modelUsed } = await generateWithModelFallback(
          ai,
          (model) => ({
            model,
            contents,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  reply: { type: Type.STRING, description: 'Clear Markdown study tutor response.' },
                  hint: { type: Type.STRING, description: 'Concise guiding hint if helpful, otherwise empty string.' },
                  checkQuestion: { type: Type.STRING, description: 'A short check-for-understanding question.' },
                  nextSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
                  detectedTopic: { type: Type.STRING },
                },
                required: ['reply', 'checkQuestion', 'nextSteps'],
              },
            },
          }),
          15000,
          24000
        );
        attemptedGemModel = modelUsed;
        const parsed = extractJsonText(response.text || '');
        const latencyMs = Date.now() - startTime;
        recordProviderGenerationResult('gemini', {
          verified: true,
          model: modelUsed,
          latencyMs,
          source: 'chat',
        });
        providerFailoverCooldowns.delete('gemini');
        const isFailover = activeProviderToTry !== requestedProvider;
        if (isFailover && firstFailedInfo) {
          recordFailoverEvent({
            failedProvider: firstFailedInfo.failedProvider,
            failedModel: firstFailedInfo.failedModel,
            reasonCode: firstFailedInfo.reasonCode,
            errorMessage: firstFailedInfo.errorMessage,
            fallbackProvider: 'gemini',
            fallbackModel: modelUsed,
            success: true,
            endpoint: '/api/study/tutor',
            latencyMs,
          });
        }
        res.json({
          ok: true,
          reply: parsed.reply || response.text || '',
          hint: typeof parsed.hint === 'string' ? parsed.hint : '',
          checkQuestion: typeof parsed.checkQuestion === 'string' ? parsed.checkQuestion : '',
          nextSteps: Array.isArray(parsed.nextSteps) && parsed.nextSteps.length > 0 ? parsed.nextSteps.slice(0, 4) : defaultNextSteps,
          detectedTopic: parsed.detectedTopic || cleanTopic || cleanSubject,
          providerUsed: 'gemini',
          modelUsed,
          failoverOccurred: isFailover,
          latencyMs,
        });
        return;
      } catch (gemErr: any) {
        lastFailoverError = gemErr;
        const isEligible = isProviderFailoverEligibleError(gemErr);
        const reasonCode = extractFailoverReasonCode(gemErr);
        const safeErrText = sanitizeErrorMessage(gemErr);
        recordProviderGenerationResult('gemini', {
          verified: false,
          model: attemptedGemModel,
          latencyMs: Date.now() - startTime,
          error: safeErrText,
          code: reasonCode,
          source: 'chat',
        });
        if (!isEligible || !isAutoFailover || pIdx === orderedCandidates.length - 1) {
          if (!isEligible || !isAutoFailover) throw gemErr;
          break;
        }
        providerFailoverCooldowns.set('gemini', Date.now() + PROVIDER_FAILOVER_COOLDOWN_MS);
        if (!firstFailedInfo) {
          firstFailedInfo = { failedProvider: 'gemini', failedModel: attemptedGemModel, reasonCode, errorMessage: safeErrText };
        }
        continue;
      }
    }

    throw lastFailoverError || new Error('All configured AI providers failed for Study Tutor.');
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      ok: false,
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 8. PDF & DOCUMENT AI ENDPOINT (PDF, DOCX, CSV, TXT, MD, JSON)
app.post('/api/document', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      fileName = 'document.txt',
      mimeType = 'text/plain',
      fileBase64 = '',
      textContent = '',
      task = 'summary',
      question = '',
      targetLanguage = 'en',
    } = req.body;

    const docQuota = await reserveFeatureUsageOrRespond(req, res, 'file_analyze');
    if (!docQuota.ok) return;
    attachMeteredUsageFinalizer(res, docQuota.ctx, '/api/document', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(textContent || question || fileName),
      outputText: String(b?.answer || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const lowerName = String(fileName).toLowerCase();
    const isPdf = mimeType === 'application/pdf' || lowerName.endsWith('.pdf');
    const isDocx =
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      lowerName.endsWith('.docx');

    const parts: Array<Record<string, any>> = [];
    let extractedPreview = '';

    if (isPdf && fileBase64) {
      const cleanBase64 = String(fileBase64).replace(/^data:[^;]+;base64,/, '');
      parts.push({
        inlineData: {
          mimeType: 'application/pdf',
          data: cleanBase64,
        },
      });
      extractedPreview = `PDF document attached (${fileName})`;
    } else if (isDocx && fileBase64) {
      const cleanBase64 = String(fileBase64).replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(cleanBase64, 'base64');
      const result = await mammoth.extractRawText({ buffer });
      const extractedText = (result.value || '').trim();
      if (!extractedText) {
        res.status(400).json({ error: 'Could not extract readable text from this DOCX file.' });
        return;
      }
      extractedPreview = extractedText.slice(0, 4000);
      parts.push({
        text: `[DOCX File: ${fileName}]\n${extractedText.slice(0, 32000)}`,
      });
    } else {
      const rawText = String(textContent || '').trim();
      if (!rawText) {
        res.status(400).json({ error: 'Please upload a readable PDF, DOCX, CSV, TXT, JSON, or Markdown file.' });
        return;
      }
      extractedPreview = rawText.slice(0, 4000);
      parts.push({
        text: `[Document: ${fileName}]\n${rawText.slice(0, 32000)}`,
      });
    }

    const langName = LANGUAGE_NAMES[targetLanguage] || 'English';
    const taskPrompt =
      task === 'qa'
        ? `Answer this specific question about the attached document accurately in ${langName}: "${question || 'What is the main topic?'}"`
        : task === 'extract'
          ? `Extract all important entities, dates, numbers, metrics, action items, and key data points from this document in ${langName}.`
          : `Summarize this document clearly in ${langName}, including an executive overview and bullet takeaways.`;

    parts.push({ text: taskPrompt });

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING, description: 'Markdown formatted answer or summary' },
              keyFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
              wordCountEstimate: { type: Type.INTEGER },
            },
            required: ['answer', 'keyFacts'],
          },
        },
      }),
      16000,
      24000
    );

    const parsed = extractJsonText(response.text);
    res.json({
      answer: parsed.answer || response.text || '',
      keyFacts: Array.isArray(parsed.keyFacts) ? parsed.keyFacts : [],
      wordCountEstimate: parsed.wordCountEstimate || 0,
      extractedPreview,
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 9. WEB SEARCH & RESEARCH ENDPOINT (Google Search + URL Context Grounding)
app.post('/api/research', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      query: researchQuery = '',
      mode = 'search',
      urls = [],
      targetLanguage = 'en',
    } = req.body;

    if (!String(researchQuery).trim() && (!Array.isArray(urls) || urls.length === 0)) {
      res.status(400).json({ error: 'Please enter a research topic, claim to fact-check, or webpage URL.' });
      return;
    }

    const resQuota = await reserveFeatureUsageOrRespond(req, res, 'research');
    if (!resQuota.ok) return;
    attachMeteredUsageFinalizer(res, resQuota.ctx, '/api/research', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(researchQuery || ''),
      outputText: String(b?.answer || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const cleanUrls = Array.isArray(urls)
      ? urls.map((u) => String(u).trim()).filter((u) => /^https?:\/\//i.test(u)).slice(0, 4)
      : [];

    const langName = LANGUAGE_NAMES[targetLanguage] || 'English';
    const modeDirectives: Record<string, string> = {
      search: `Perform live web research using Google Search. Provide a well-structured, up-to-date answer in ${langName} with citations and clear takeaways.`,
      webpage: `Analyze and summarize the provided webpage URL(s) clearly in ${langName}, highlighting key facts and insights.`,
      factcheck: `Fact-check the claim using current web sources. State clearly whether it is Supported, Partially True, Disputed, or False, and explain the evidence in ${langName}.`,
      compare: `Compare multiple perspectives and authoritative sources on this topic in ${langName}. Present a structured Markdown comparison table or bullet breakdown.`,
    };

    const fullPrompt = `${modeDirectives[mode] || modeDirectives.search}

Query / Claim: ${String(researchQuery).slice(0, 2000)}
${cleanUrls.length > 0 ? `Reference URLs:\n${cleanUrls.join('\n')}` : ''}`;

    const tools: Array<Record<string, any>> =
      cleanUrls.length > 0 ? [{ urlContext: {} }, { googleSearch: {} }] : [{ googleSearch: {} }];

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: fullPrompt,
        config: {
          tools,
        },
      }),
      16000,
      24000
    );

    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const sourceMap = new Map<string, { title: string; uri: string }>();
    for (const chunk of chunks) {
      const web = (chunk as any)?.web;
      if (web?.uri && !sourceMap.has(web.uri)) {
        sourceMap.set(web.uri, {
          title: web.title || web.uri,
          uri: web.uri,
        });
      }
    }

    res.json({
      answer: response.text || 'Research complete.',
      sources: Array.from(sourceMap.values()),
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 10. VIDEO ASSISTANT ENDPOINT (Video understanding, summaries, SRT subtitles, transcript & scripts)
app.post('/api/video', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      task = 'summarize',
      prompt = '',
      transcriptText = '',
      videoData = '',
      videoMimeType = 'video/mp4',
      targetLanguage = 'en',
    } = req.body;

    const vidQuota = await reserveFeatureUsageOrRespond(req, res, 'file_analyze');
    if (!vidQuota.ok) return;
    attachMeteredUsageFinalizer(res, vidQuota.ctx, '/api/video', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(prompt || transcriptText || ''),
      outputText: String(b?.summary || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    if (!videoData && !String(transcriptText).trim() && !String(prompt).trim()) {
      res.status(400).json({ error: 'Upload a short video clip or enter a transcript, topic, or script prompt.' });
      return;
    }

    const parts: Array<Record<string, any>> = [];
    if (videoData && typeof videoData === 'string') {
      const mimeMatch = videoData.match(/^data:(video\/[a-zA-Z0-9.+-]+);base64,/);
      const detectedMime = mimeMatch ? mimeMatch[1] : videoMimeType;
      const cleanBase64 = videoData.replace(/^data:video\/[a-zA-Z0-9.+-]+;base64,/, '');
      parts.push({ inlineData: { mimeType: detectedMime, data: cleanBase64 } });
    }

    const langName = LANGUAGE_NAMES[targetLanguage] || 'English';
    parts.push({
      text: `You are Aadesh AI Video Assistant.
Task: ${task} (understand | summarize | subtitles | transcribe | script).
Target language: ${langName}.
User instructions/topic: ${String(prompt).slice(0, 2000)}
${transcriptText ? `\nProvided Transcript/Notes:\n${String(transcriptText).slice(0, 18000)}` : ''}

Return a helpful summary, cleaned speech transcript (if applicable), valid SRT subtitle cues with timestamps (00:00:00,000 --> 00:00:04,000), a production-ready video script (if requested or helpful), and key visual/audio highlights.`,
    });

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              transcript: { type: Type.STRING },
              subtitlesSrt: { type: Type.STRING },
              script: { type: Type.STRING },
              highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['summary', 'highlights'],
          },
        },
      }),
      18000,
      26000
    );

    const parsed = extractJsonText(response.text);
    res.json({
      ...parsed,
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 11. PERSONAL AI ASSISTANT ENDPOINT (Daily Planner, Task Breakdown, Email & Writing Drafter)
app.post('/api/assistant', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      mode = 'daily_plan',
      prompt = '',
      existingTasks = [],
      memoryContext,
      targetLanguage = 'en',
    } = req.body;

    if (!String(prompt).trim() && (!Array.isArray(existingTasks) || existingTasks.length === 0)) {
      res.status(400).json({ error: 'Please describe your schedule, goal, or email draft request.' });
      return;
    }

    const asstQuota = await reserveFeatureUsageOrRespond(req, res, 'ai_chat');
    if (!asstQuota.ok) return;
    attachMeteredUsageFinalizer(res, asstQuota.ctx, '/api/assistant', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(prompt || ''),
      outputText: String(b?.content || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const memoryBlock = buildMemoryBlock(memoryContext);
    const langName = LANGUAGE_NAMES[targetLanguage] || 'English';
    const tasksSummary = Array.isArray(existingTasks)
      ? existingTasks
          .slice(0, 15)
          .map((t: any) => `- [${t.completed ? 'x' : ' '}] ${t.title} (${t.priority || 'medium'}${t.dueTime ? `, ${t.dueTime}` : ''})`)
          .join('\n')
      : '';

    const fullPrompt = `You are Aadesh AI Personal Productivity Assistant. Respond in ${langName}.${memoryBlock}
Mode: ${mode} (daily_plan | task_breakdown | email_draft | writing)
User request: ${String(prompt).slice(0, 3000)}
${tasksSummary ? `\nCurrent User Tasks:\n${tasksSummary}` : ''}

Provide structured Markdown output in "content", plus an optional "emailSubject" (for email_draft), and 2-5 actionable "suggestedTasks" that the user can optionally add to their planner.`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: fullPrompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              content: { type: Type.STRING },
              emailSubject: { type: Type.STRING },
              suggestedTasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    category: { type: Type.STRING },
                    dueTime: { type: Type.STRING },
                  },
                  required: ['title', 'priority', 'category'],
                },
              },
            },
            required: ['title', 'content', 'suggestedTasks'],
          },
        },
      }),
      12000,
      18000
    );

    const parsed = extractJsonText(response.text);
    res.json({
      ...parsed,
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 11B. VOICE AUDIO TRANSCRIPTION ENDPOINT (Gemini Speech-to-Text for recorded audio)
app.post('/api/voice/transcribe', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      audioData = '',
      mimeType = 'audio/webm',
      languageHint = 'auto',
    } = req.body;

    if (!audioData || typeof audioData !== 'string') {
      res.status(400).json({ error: 'Recorded audio data is required for transcription.' });
      return;
    }

    const sttQuota = await reserveFeatureUsageOrRespond(req, res, 'voice_stt');
    if (!sttQuota.ok) return;
    attachMeteredUsageFinalizer(res, sttQuota.ctx, '/api/voice/transcribe', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: 'audio',
      outputText: String(b?.transcript || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const mimeMatch = audioData.match(/^data:(audio\/[a-zA-Z0-9.+-]+(?:;\s*codecs=[^;]+)?);base64,/);
    const detectedMime = (mimeMatch ? mimeMatch[1].split(';')[0] : mimeType).trim() || 'audio/webm';
    const cleanBase64 = audioData.replace(/^data:audio\/[^;]+(?:;[^,]+)*;base64,/, '');

    const audioPart = {
      inlineData: {
        mimeType: detectedMime,
        data: cleanBase64,
      },
    };
    const langHintName = LANGUAGE_NAMES[languageHint] || languageHint;
    const promptPart = {
      text: `Transcribe the spoken audio accurately verbatim.${languageHint && languageHint !== 'auto' ? ` Expected language: ${langHintName} (${languageHint}).` : ''} Return ONLY the exact spoken transcript with proper punctuation, no extra commentary.`,
    };

    const modelsToTry = ['gemini-3.5-transcribe', ...getCandidateModels()];
    let transcriptText = '';
    let usedModel = modelsToTry[0];
    let lastErr: unknown = null;

    for (const model of modelsToTry) {
      try {
        const response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: { parts: [audioPart, promptPart] },
          }),
          18000
        );
        transcriptText = (response.text || '').trim();
        usedModel = model;
        if (transcriptText) break;
      } catch (err) {
        lastErr = err;
        if (isAuthFailure(err)) throw err;
      }
    }

    if (!transcriptText && lastErr) {
      throw lastErr;
    }

    res.json({
      transcript: transcriptText,
      modelUsed: usedModel,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 11C. VOICE CAPABILITIES & GEMINI NEURAL TEXT-TO-SPEECH ENDPOINT (Phases 1 & 2)
app.get('/api/voice/capabilities', ...requireActiveAiUser, async (_req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const ai = getGeminiClient();
  const discoveredModels = ai ? await discoverGeminiAudioModels(ai).catch(() => []) : [];
  res.json({
    ok: true,
    ...assessServerVoiceCapabilities({
      hasGeminiKey: Boolean(ai),
      discoveredModels,
    }),
  });
});

app.post('/api/voice/tts', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      text = '',
      voiceName = 'Kore',
      style = '',
      model = '',
      languageCode = 'en',
      languageName = '',
      speed = 1.0,
    } = req.body || {};

    const cleanText = String(text || '').trim();
    if (!cleanText) {
      res.status(400).json({
        ok: false,
        error: 'Please enter text to generate AI voice audio.',
        fallbackAvailable: true,
      });
      return;
    }

    const ttsQuota = await reserveFeatureUsageOrRespond(req, res, 'voice_tts');
    if (!ttsQuota.ok) return;
    attachMeteredUsageFinalizer(res, ttsQuota.ctx, '/api/voice/tts', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed || model,
      inputText: cleanText,
      outputText: '',
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        ok: false,
        code: 'MISSING_API_KEY',
        error: 'Gemini API key is not configured for AI Voice Generation.',
        fallbackAvailable: true,
        nativeNepaliSupported: false,
        latencyMs: Date.now() - startTime,
      });
      return;
    }

    const resolvedLangName =
      String(languageName || '').trim() || LANGUAGE_NAMES[String(languageCode)] || 'English';

    const ttsOut = await generateGeminiVoiceAudio({
      ai,
      text: cleanText,
      voiceName: String(voiceName || 'Kore'),
      style: String(style || ''),
      languageCode: String(languageCode || 'en'),
      languageName: resolvedLangName,
      speed: Number(speed) || 1.0,
      requestedModel: String(model || ''),
    });

    if (!ttsOut.ok) {
      res.status(ttsOut.httpStatus).json(ttsOut);
      return;
    }

    res.json(ttsOut);
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      ok: false,
      error: sanitizeErrorMessage(err),
      fallbackAvailable: true,
      nativeNepaliSupported: false,
      latencyMs: Date.now() - startTime,
    });
  }
});

// 11D. MULTIMODAL IMAGE READER & 8-MODE STRUCTURED ANALYSIS ENDPOINT (Phases 9 & 10)
app.post('/api/images/analyze', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const imgAnQuota = await reserveFeatureUsageOrRespond(req, res, 'image_analyze');
    if (!imgAnQuota.ok) return;
    attachMeteredUsageFinalizer(res, imgAnQuota.ctx, '/api/images/analyze', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(req.body?.question || ''),
      outputText: String(b?.summary || b?.detailedExplanation || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ ok: false, error: 'Gemini API key is not configured.' });
      return;
    }

    const rawImages = Array.isArray(req.body?.images)
      ? req.body.images
      : req.body?.imageData
      ? [{ dataUrl: req.body.imageData, mimeType: req.body.imageMimeType }]
      : [];

    const validated = validateUploadedImages(rawImages);
    if (!validated.ok) {
      res.status(400).json({ ok: false, code: 'INVALID_IMAGE_INPUT', error: validated.error });
      return;
    }

    const targetLanguage = String(req.body?.targetLanguage || 'en');
    const result = await analyzeImagesStructured({
      ai,
      images: validated.images,
      mode: req.body?.mode || 'general',
      question: typeof req.body?.question === 'string' ? req.body.question : '',
      attachmentText: typeof req.body?.attachmentText === 'string' ? req.body.attachmentText : '',
      targetLanguageName: LANGUAGE_NAMES[targetLanguage] || targetLanguage || 'English',
      history: Array.isArray(req.body?.history) ? req.body.history : [],
      candidateModels: getCandidateModels(),
      getThinkingConfig: (m) => getGeminiThinkingConfig(m, ThinkingLevel.LOW),
    });

    res.json(result);
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      ok: false,
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 11E. STRUCTURED RECOMMENDATIONS ENDPOINT (Phase 11 — 7 Categories)
app.post('/api/recommendations', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const query = String(req.body?.query || '').trim();
    if (!query) {
      res.status(400).json({ ok: false, error: 'Please describe what you want recommendations for.' });
      return;
    }
    const recQuota = await reserveFeatureUsageOrRespond(req, res, 'ai_chat');
    if (!recQuota.ok) return;
    attachMeteredUsageFinalizer(res, recQuota.ctx, '/api/recommendations', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: query,
      outputText: String(b?.overview || ''),
    }));
    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ ok: false, error: 'Gemini API key is not configured.' });
      return;
    }
    const targetLanguage = String(req.body?.targetLanguage || 'en');
    const result = await generateStructuredRecommendation({
      ai,
      category: req.body?.category || 'technology',
      query,
      context: typeof req.body?.context === 'string' ? req.body.context : '',
      targetLanguageName: LANGUAGE_NAMES[targetLanguage] || targetLanguage || 'English',
      candidateModels: getCandidateModels(),
      getThinkingConfig: (m) => getGeminiThinkingConfig(m, ThinkingLevel.LOW),
    });
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      ok: false,
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 11F. ASTROLOGY ASSISTANT ENDPOINT (Phase 12 — Vedic & Western with Mandatory Disclaimers)
app.post('/api/astrology', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const astroQuota = await reserveFeatureUsageOrRespond(req, res, 'ai_chat');
    if (!astroQuota.ok) return;
    attachMeteredUsageFinalizer(res, astroQuota.ctx, '/api/astrology', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(req.body?.question || req.body?.zodiacOrRashi || ''),
      outputText: String(b?.overview || ''),
    }));
    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ ok: false, error: 'Gemini API key is not configured.' });
      return;
    }
    const targetLanguage = String(req.body?.targetLanguage || 'en');
    const result = await generateAstrologyReading({
      ai,
      system: req.body?.system || 'vedic',
      zodiacOrRashi: typeof req.body?.zodiacOrRashi === 'string' ? req.body.zodiacOrRashi : '',
      timeframe: req.body?.timeframe || 'daily',
      question: typeof req.body?.question === 'string' ? req.body.question : '',
      birthDetails:
        req.body?.birthDetails && typeof req.body.birthDetails === 'object'
          ? {
              date: typeof req.body.birthDetails.date === 'string' ? req.body.birthDetails.date : undefined,
              time: typeof req.body.birthDetails.time === 'string' ? req.body.birthDetails.time : undefined,
              birthplace:
                typeof req.body.birthDetails.birthplace === 'string'
                  ? req.body.birthDetails.birthplace
                  : undefined,
            }
          : undefined,
      targetLanguageName: LANGUAGE_NAMES[targetLanguage] || targetLanguage || 'English',
      candidateModels: getCandidateModels(),
      getThinkingConfig: (m) => getGeminiThinkingConfig(m, ThinkingLevel.LOW),
    });
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      ok: false,
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 12. AI AGENT HUB ENDPOINT (Multi-step Planning + Priority + Estimated Time + Explicit Approval Actions)
app.post('/api/agent', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      agentType = 'research',
      goal = '',
      memoryContext,
      context = '',
    } = req.body;

    if (!String(goal).trim()) {
      res.status(400).json({ error: 'Please specify a goal for the agent.' });
      return;
    }

    const agentQuota = await reserveFeatureUsageOrRespond(req, res, 'agent');
    if (!agentQuota.ok) return;
    attachMeteredUsageFinalizer(res, agentQuota.ctx, '/api/agent', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(goal || ''),
      outputText: String(b?.summary || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const memoryBlock = buildMemoryBlock(memoryContext);
    const agentRoles: Record<string, string> = {
      research: 'Research Agent — synthesizes structured investigation plans, questions, and source checklists.',
      study: 'Study Agent — builds multi-step mastery schedules, concept breakdowns, and active recall drills.',
      coding: 'Coding Agent — architects modular software plans, code templates, testing strategies, and refactoring steps.',
      writing: 'Writing Agent — plans outlines, drafts polished copy, and refines tone and clarity.',
      translation: 'Translation Agent — handles bilingual English/Nepali & global localization workflows with cultural nuance.',
      productivity: 'Productivity Agent — decomposes big goals into timed sprints, task queues, and follow-up drafts.',
    };

    const fullPrompt = `You are the ${agentRoles[agentType] || agentRoles.research}${memoryBlock}
Goal: ${String(goal).slice(0, 2500)}
${context ? `Additional Context: ${String(context).slice(0, 2000)}` : ''}

Create a clear 3 to 5 step execution plan with:
- priority ("high" | "medium" | "low") reflecting execution urgency/impact
- estimatedMinutes (realistic integer minutes between 1 and 45) and estimatedTime (e.g. "2 min", "5 min", "10 min")
- substantive Markdown output for each step
AND propose 1 to 3 optional actions in "proposedActions" (types allowed: "save_memory", "create_task", "draft_email", "download_file") that MUST wait for explicit user approval before taking effect.`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: fullPrompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              agentName: { type: Type.STRING },
              summary: { type: Type.STRING },
              steps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    stepNumber: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    detail: { type: Type.STRING },
                    priority: { type: Type.STRING, description: 'high, medium, or low' },
                    estimatedMinutes: { type: Type.INTEGER, description: 'Estimated duration in minutes' },
                    estimatedTime: { type: Type.STRING, description: 'Short readable duration such as ~2 min' },
                    output: { type: Type.STRING },
                  },
                  required: ['stepNumber', 'title', 'detail', 'priority', 'estimatedMinutes', 'estimatedTime', 'output'],
                },
              },
              proposedActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    type: { type: Type.STRING },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    content: { type: Type.STRING },
                    subject: { type: Type.STRING },
                    category: { type: Type.STRING },
                  },
                  required: ['id', 'type', 'title', 'description', 'content'],
                },
              },
            },
            required: ['agentName', 'summary', 'steps', 'proposedActions'],
          },
        },
      }),
      15000,
      22000
    );

    const parsed = extractJsonText(response.text);
    const normalizedActions = Array.isArray(parsed.proposedActions)
      ? parsed.proposedActions.map((a: any, idx: number) => ({
          id: a.id || `act-${Date.now()}-${idx}`,
          type: ['save_memory', 'create_task', 'draft_email', 'download_file', 'open_url'].includes(a.type)
            ? a.type
            : 'create_task',
          title: a.title || 'Proposed Action',
          description: a.description || '',
          payload: {
            content: String(a.content || a.title || ''),
            subject: String(a.subject || ''),
            category: String(a.category || 'preference'),
          },
        }))
      : [];

    res.json({
      agentName: parsed.agentName || 'Aadesh AI Agent',
      summary: parsed.summary || '',
      steps: Array.isArray(parsed.steps)
        ? parsed.steps.map((s: any, idx: number) => {
            const rawPriority = String(s.priority || '').toLowerCase().trim();
            const priority = ['high', 'medium', 'low'].includes(rawPriority)
              ? rawPriority
              : idx === 0
              ? 'high'
              : idx === 1
              ? 'medium'
              : 'low';
            const estMins = Math.max(1, Math.min(120, Number(s.estimatedMinutes) || (idx === 0 ? 2 : 3)));
            const estLabel =
              typeof s.estimatedTime === 'string' && s.estimatedTime.trim()
                ? s.estimatedTime.trim()
                : `${estMins} min`;
            return {
              id: `step-${Date.now()}-${idx + 1}`,
              stepNumber: s.stepNumber || idx + 1,
              title: s.title || `Step ${idx + 1}`,
              detail: s.detail || '',
              priority,
              estimatedMinutes: estMins,
              estimatedTime: estLabel,
              output: s.output || '',
              status: 'completed',
            };
          })
        : [],
      proposedActions: normalizedActions,
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 13. INTELLIGENT AI AUTOMATION HUB ENDPOINT
app.post('/api/automation/suggest', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  try {
    const {
      category = 'emails',
      tone = 'professional',
      userContext = '',
      conversationHistory = [],
      targetLanguage = 'en',
      memoryContext,
    } = req.body || {};

    const autoSugQuota = await reserveFeatureUsageOrRespond(req, res, 'automation');
    if (!autoSugQuota.ok) return;
    attachMeteredUsageFinalizer(res, autoSugQuota.ctx, '/api/automation/suggest', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: String(userContext || ''),
      outputText: String(b?.assistantMessage || ''),
    }));

    const validCategories: Record<string, { label: string; focus: string; service: string }> = {
      emails: {
        label: 'Emails',
        focus: 'Inbox triage, priority follow-ups, high-converting email templates, and thread summarization',
        service: 'Gmail / Workspace Email OAuth',
      },
      lead_generation: {
        label: 'Lead Generation',
        focus: 'Ideal customer targeting, multi-touch outreach sequences, qualification criteria, and CRM scoring',
        service: 'CRM / LinkedIn Outreach Connector',
      },
      content_creation: {
        label: 'Content Creation',
        focus: 'High-impact hooks, omnichannel content calendars, repurposing workflows, and localized copy',
        service: 'Publishing & Social Scheduler API',
      },
      customer_support: {
        label: 'Customer Support',
        focus: 'Rapid ticket triage, empathetic troubleshooting playbooks, SLA escalation rules, and FAQ macros',
        service: 'Helpdesk / Zendesk / Intercom Integration',
      },
      business_reports: {
        label: 'Business Reports',
        focus: 'Automated weekly KPI synthesis, anomaly detection, executive scorecards, and stakeholder briefs',
        service: 'Google Sheets / Analytics Data Connector',
      },
    };

    const validTones: Record<string, string> = {
      professional: 'Tone: Professional — crisp, executive, structured, data-driven, and persuasive.',
      friendly: 'Tone: Friendly — warm, approachable, conversational, and relationship-first.',
      creative: 'Tone: Creative — vivid, original, storytelling-driven, and memorable.',
      concise: 'Tone: Concise — ultra-direct, high-signal, punchy, and zero filler.',
    };

    const catInfo = validCategories[String(category)] || validCategories.emails;
    const toneInstruction = validTones[String(tone)] || validTones.professional;
    const targetLangName = LANGUAGE_NAMES[String(targetLanguage)] || String(targetLanguage) || 'English';

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({ error: 'Gemini API key is not configured.' });
      return;
    }

    const historyText = Array.isArray(conversationHistory)
      ? conversationHistory
          .slice(-6)
          .map((turn: any) => {
            const promptLine = String(turn?.userPrompt || '').trim();
            const replyLine = String(turn?.assistantMessage || '').trim();
            return [
              promptLine ? `User (${turn?.tone || tone}): ${promptLine.slice(0, 350)}` : '',
              replyLine ? `Aadesh Automation AI: ${replyLine.slice(0, 500)}` : '',
            ]
              .filter(Boolean)
              .join('\n');
          })
          .filter(Boolean)
          .join('\n---\n')
      : '';

    const memoryBlock = buildMemoryBlock(memoryContext);
    const prompt = `You are Aadesh AI Intelligent Automation Hub strategist answering the 2026 automation priority workflow.
Selected Automation Pillar: ${catInfo.label} (${catInfo.focus})
Required Language: ${targetLangName}
${toneInstruction}${memoryBlock}

HONESTY & ACTION RULE:
- Do NOT pretend external emails were sent, live CRM records were updated, or third-party apps were triggered unless authorized/connected.
- Deliver concrete, immediately usable drafts, templates, decision rules, or step-by-step workflows tailored to the user's intent.
- Recommend ONE specific Best Next Action with clear rationale and whether external connection (${catInfo.service}) is required or can be drafted in workspace right now.
- Provide EXACTLY 3 concise, high-value smart reply follow-up buttons ("smartReplies", 3-8 words each) tailored to advancing this workflow.

${historyText ? `Previous Automation Conversation Context:\n${historyText}\n\n` : ''}User Goal / Customization Request:
${String(userContext || `Design my high-ROI 2026 automation workflow for ${catInfo.label} with an immediate first template I can use today.`).slice(0, 2500)}`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING, description: 'Action-focused strategy title' },
              assistantMessage: { type: Type.STRING, description: 'Rich, human-like Markdown recommendation and ready-to-use copy/workflow' },
              smartReplies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Exactly 3 context-aware follow-up smart reply suggestions (3 to 8 words each)',
              },
              recommendedNextAction: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                  requiredService: { type: Type.STRING },
                  integrationStatus: { type: Type.STRING, description: 'requires_oauth or ready_in_workspace' },
                },
                required: ['title', 'rationale', 'requiredService', 'integrationStatus'],
              },
              actionPlan: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 to 4 concrete implementation steps',
              },
            },
            required: ['headline', 'assistantMessage', 'smartReplies', 'recommendedNextAction', 'actionPlan'],
          },
        },
      }),
      13000,
      20000
    );

    const parsed = extractJsonText(response.text);
    const smartReplies = Array.isArray(parsed.smartReplies)
      ? parsed.smartReplies
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .slice(0, 3)
      : [];
    while (smartReplies.length < 3) {
      const defaults = [
        'Customize this template for my team',
        'Make it shorter and higher converting',
        'Break into automated daily triggers',
      ];
      smartReplies.push(defaults[smartReplies.length]);
    }

    const nextAct = parsed.recommendedNextAction || {};
    res.json({
      headline: parsed.headline || `${catInfo.label} Automation Playbook`,
      assistantMessage: parsed.assistantMessage || response.text || '',
      smartReplies,
      recommendedNextAction: {
        title: String(nextAct.title || `Launch ${catInfo.label} Draft Workflow`),
        rationale: String(nextAct.rationale || `Highest leverage first step for ${catInfo.label}.`),
        requiredService: String(nextAct.requiredService || catInfo.service),
        integrationStatus:
          nextAct.integrationStatus === 'ready_in_workspace' ? 'ready_in_workspace' : 'requires_oauth',
      },
      actionPlan: Array.isArray(parsed.actionPlan) ? parsed.actionPlan.slice(0, 5) : [],
      modelUsed,
      latencyMs: Date.now() - startTime,
    });
  } catch (err: any) {
    res.status(isAuthFailure(err) ? 401 : 502).json({
      error: sanitizeErrorMessage(err),
      latencyMs: Date.now() - startTime,
    });
  }
});

// 14. SCHEDULED & ON-DEMAND AUTOMATION EXECUTION ENDPOINT
app.post('/api/automation/execute', ...requireActiveAiUser, async (req: Request, res: Response): Promise<void> => {
  const startTime = Date.now();
  const executedAt = new Date().toISOString();
  try {
    const {
      scheduleId = 'manual',
      taskTitle = 'Automated Workflow Run',
      category = 'emails',
      tone = 'professional',
      prompt = '',
      frequency = 'manual',
      triggerType = 'manual',
      targetLanguage = 'en',
      memoryContext,
    } = req.body || {};

    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      res.status(400).json({
        ok: false,
        status: 'failed',
        error: 'Automation prompt or instructions are required to execute this task.',
        latencyMs: Date.now() - startTime,
        executedAt,
      });
      return;
    }

    const autoExecQuota = await reserveFeatureUsageOrRespond(req, res, 'automation');
    if (!autoExecQuota.ok) return;
    attachMeteredUsageFinalizer(res, autoExecQuota.ctx, '/api/automation/execute', (b) => ({
      provider: 'gemini',
      modelUsed: b?.modelUsed,
      inputText: cleanPrompt,
      outputText: String(b?.deliverableContent || ''),
    }));

    const ai = getGeminiClient();
    if (!ai) {
      res.status(400).json({
        ok: false,
        status: 'failed',
        error: 'Gemini API key is not configured on the server or in Settings.',
        latencyMs: Date.now() - startTime,
        executedAt,
      });
      return;
    }

    const categoryLabels: Record<string, string> = {
      emails: 'Emails & Inbox Triage',
      lead_generation: 'Lead Generation & Outreach',
      content_creation: 'Content Creation & Repurposing',
      customer_support: 'Customer Support & SLA Macros',
      business_reports: 'Business KPI Reports & Insights',
    };

    const targetLangName = LANGUAGE_NAMES[String(targetLanguage)] || String(targetLanguage) || 'English';
    const memoryBlock = buildMemoryBlock(memoryContext);
    const fullPrompt = `You are Aadesh AI Automated Task Execution Engine running a ${String(frequency)} automation task (${String(triggerType)} trigger).
Task Title: ${String(taskTitle).slice(0, 200)}
Automation Pillar: ${categoryLabels[String(category)] || String(category)}
Required Tone: ${String(tone)}
Target Language: ${targetLangName}
Schedule Ref: ${String(scheduleId)}${memoryBlock}

Task Instructions:
${cleanPrompt.slice(0, 2500)}

Produce the completed automated deliverable for this run in structured Markdown, plus 3 concise key outcomes ("highlights") and a one-sentence recommendation for the next scheduled run ("nextScheduledNote"). Do NOT fabricate external API send receipts if no external OAuth integration was supplied—produce the ready-to-send / ready-to-publish deliverable cleanly.`;

    const { response, modelUsed } = await generateWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: fullPrompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executionHeadline: { type: Type.STRING },
              deliverableContent: { type: Type.STRING },
              highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
              nextScheduledNote: { type: Type.STRING },
            },
            required: ['executionHeadline', 'deliverableContent', 'highlights', 'nextScheduledNote'],
          },
        },
      }),
      14000,
      20000
    );

    const parsed = extractJsonText(response.text);
    const deliverable = String(parsed.deliverableContent || response.text || '').trim();
    const highlights = Array.isArray(parsed.highlights)
      ? parsed.highlights.filter((h: unknown): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 4)
      : [];

    res.json({
      ok: true,
      status: 'success',
      executionHeadline: String(parsed.executionHeadline || taskTitle),
      deliverableContent: deliverable,
      highlights,
      nextScheduledNote: String(parsed.nextScheduledNote || 'Scheduled task completed cleanly.'),
      modelUsed,
      latencyMs: Date.now() - startTime,
      executedAt,
    });
  } catch (err: any) {
    const safeError = sanitizeErrorMessage(err);
    res.status(isAuthFailure(err) ? 401 : 502).json({
      ok: false,
      status: 'failed',
      error: safeError,
      latencyMs: Date.now() - startTime,
      executedAt,
    });
  }
});

// 15. REVERSE-GEOCODE GPS COORDINATES TO COUNTRY CODE (NO RAW COORDINATES STORED)
app.get('/api/geo/reverse-country', async (req: Request, res: Response): Promise<void> => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ ok: false, error: 'Valid latitude and longitude are required.' });
    return;
  }

  try {
    // Primary: BigDataCloud reverse-geocode client API (fast, free, CORS-independent)
    const bdcController = new AbortController();
    const bdcTimer = setTimeout(() => bdcController.abort(), 4500);
    try {
      const bdcRes = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
          lat.toFixed(4)
        )}&longitude=${encodeURIComponent(lng.toFixed(4))}&localityLanguage=en`,
        { signal: bdcController.signal }
      );
      if (bdcRes.ok) {
        const bdcData = await bdcRes.json();
        const code = String(bdcData?.countryCode || '').trim().toUpperCase();
        const country = String(bdcData?.countryName || '').trim();
        if (/^[A-Z]{2}$/.test(code) || country) {
          res.json({ ok: true, code, country, source: 'gps-reverse-geocode' });
          return;
        }
      }
    } finally {
      clearTimeout(bdcTimer);
    }

    // Secondary: OpenStreetMap Nominatim reverse geocode
    const nomController = new AbortController();
    const nomTimer = setTimeout(() => nomController.abort(), 5000);
    try {
      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
          lat.toFixed(4)
        )}&lon=${encodeURIComponent(lng.toFixed(4))}&zoom=3&addressdetails=1`,
        {
          headers: { 'User-Agent': 'AadeshAI/2.5 (CountryDetection)' },
          signal: nomController.signal,
        }
      );
      if (nomRes.ok) {
        const nomData = await nomRes.json();
        const code = String(nomData?.address?.country_code || '').trim().toUpperCase();
        const country = String(nomData?.address?.country || '').trim();
        if (/^[A-Z]{2}$/.test(code) || country) {
          res.json({ ok: true, code, country, source: 'gps-nominatim' });
          return;
        }
      }
    } finally {
      clearTimeout(nomTimer);
    }

    res.status(404).json({ ok: false, error: 'Unable to determine country from GPS coordinates.' });
  } catch (err) {
    res.status(502).json({ ok: false, error: sanitizeErrorMessage(err) });
  }
});

// 16. APPROXIMATE IP / EDGE REGION COUNTRY DETECTION (PRIVACY-SAFE, NO PERSISTENCE)
app.get('/api/geo/ip-country', async (req: Request, res: Response): Promise<void> => {
  const headerCode = String(
    req.headers['x-vercel-ip-country'] ||
      req.headers['cf-ipcountry'] ||
      req.headers['x-country-code'] ||
      ''
  )
    .trim()
    .toUpperCase();

  if (/^[A-Z]{2}$/.test(headerCode) && headerCode !== 'XX' && headerCode !== 'T1') {
    res.json({ ok: true, code: headerCode, approximate: true, source: 'edge-header' });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const ipRes = await fetch('https://ipapi.co/json/', {
        headers: { 'User-Agent': 'AadeshAI/2.5' },
        signal: controller.signal,
      });
      if (ipRes.ok) {
        const ipData = await ipRes.json();
        const code = String(ipData?.country_code || '').trim().toUpperCase();
        const country = String(ipData?.country_name || '').trim();
        const timezone = String(ipData?.timezone || '').trim();
        if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
          res.json({ ok: true, code, country, ...(timezone ? { timezone } : {}), approximate: true, source: 'ip-lookup' });
          return;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Non-fatal primary fallback
  }

  try {
    const controller2 = new AbortController();
    const timer2 = setTimeout(() => controller2.abort(), 3500);
    try {
      const ipWhoRes = await fetch('https://ipwho.is/', {
        headers: { 'User-Agent': 'AadeshAI/2.5' },
        signal: controller2.signal,
      });
      if (ipWhoRes.ok) {
        const whoData = await ipWhoRes.json();
        const code = String(whoData?.country_code || '').trim().toUpperCase();
        const country = String(whoData?.country || '').trim();
        const timezone = String(whoData?.timezone?.id || '').trim();
        if (whoData?.success !== false && /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
          res.json({ ok: true, code, country, ...(timezone ? { timezone } : {}), approximate: true, source: 'ip-lookup-secondary' });
          return;
        }
      }
    } finally {
      clearTimeout(timer2);
    }
  } catch {
    // Non-fatal secondary fallback
  }

  res.json({ ok: false, approximate: true });
});

// Structured JSON 404 for unknown /api/* endpoints (prevents HTML SPA fallback on missing API routes)
app.all('/api/*', (req: Request, res: Response): void => {
  res.status(404).json({
    ok: false,
    error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
  });
});

// Global Express error handler for /api routes with structured sanitized logging
app.use((err: any, req: Request, res: Response, _next: NextFunction): void => {
  const errorName = err?.name || 'InternalServerError';
  const safeMessage = sanitizeProviderSecretText(err?.message || err || 'Internal Server Error');
  const safeStack =
    typeof err?.stack === 'string'
      ? err.stack
          .split('\n')
          .find((l: string) => l.trim().startsWith('at ') && !l.includes('node_modules'))
          ?.trim() || 'unknown'
      : 'unknown';

  console.error(
    JSON.stringify({
      event: 'EXPRESS_ROUTE_ERROR',
      errorName,
      message: safeMessage,
      stackLocation: safeStack,
      route: req.originalUrl || req.url,
      method: req.method,
      timestamp: new Date().toISOString(),
    })
  );

  if (!res.headersSent) {
    res.status(err?.status || err?.statusCode || 500).json({
      ok: false,
      code: err?.code || errorName,
      error: safeMessage,
      timestamp: new Date().toISOString(),
    });
  }
});

// Vite middleware in dev or static files in local production
async function startServer() {
  if (!isProductionRuntime) {
    const vitePackage = 'vite';
    const { createServer } = await import(/* @vite-ignore */ vitePackage);
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.get(['/ai-assistant-for-students', '/ai-assistant-for-students/'], async (req: Request, res: Response, next: NextFunction) => {
      try {
        const htmlPath = path.resolve(safeDirname, 'ai-assistant-for-students.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
    app.get(['/about', '/about/'], async (req: Request, res: Response, next: NextFunction) => {
      try {
        const htmlPath = path.resolve(safeDirname, 'about.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
    app.get(['/seo-preview', '/seo-preview/'], async (req: Request, res: Response, next: NextFunction) => {
      try {
        const htmlPath = path.resolve(safeDirname, 'seo-preview.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'X-Robots-Tag': 'noindex, nofollow',
        }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(safeDirname, 'dist');
    app.get(['/healthz', '/_ah/health'], (_req: Request, res: Response) => {
      res.status(200).json({ ok: true, status: 'ok' });
    });
    app.get('/ai-assistant-for-students/', (_req: Request, res: Response) => {
      res.redirect(301, '/ai-assistant-for-students');
    });
    app.get('/ai-assistant-for-students', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.resolve(distDir, 'ai-assistant-for-students.html'));
    });
    app.get('/about/', (_req: Request, res: Response) => {
      res.redirect(301, '/about');
    });
    app.get('/about', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.resolve(distDir, 'about.html'));
    });
    app.get('/seo-preview/', (_req: Request, res: Response) => {
      res.redirect(301, '/seo-preview');
    });
    app.get('/seo-preview', (_req: Request, res: Response) => {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.resolve(distDir, 'seo-preview.html'));
    });
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          const fileName = path.basename(normalized);
          if (
            fileName === 'index.html' ||
            fileName === 'about.html' ||
            fileName === 'ai-assistant-for-students.html' ||
            fileName === 'seo-preview.html' ||
            fileName === 'manifest.json' ||
            fileName === 'sw.js'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            return;
          }
          if (fileName === 'robots.txt' || fileName === 'sitemap.xml' || fileName === 'sitemap.txt' || fileName === 'sitemap.xsl') {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
            return;
          }
          if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            return;
          }
          if (fileName === 'favicon.ico') {
            res.setHeader('Content-Type', 'image/x-icon');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return;
          }
          if (fileName.endsWith('.svg')) {
            res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return;
          }
          if (
            /\.(?:png|jpe?g|webp|ico)$/i.test(fileName)
          ) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexFile);
      } else {
        res.status(503).send('Application bundle missing. Run npm run build first.');
      }
    });
  }

  const httpServer = app.listen(PORT, HOST, () => {
    const candidates = getCandidateModels();
    console.log(`Aadesh AI server active on http://${HOST}:${PORT} (primary model: ${candidates[0]})`);
  });

  httpServer.on('error', (err) => {
    console.error('Failed to bind HTTP server:', err);
    process.exit(1);
  });
}

// Only start HTTP listener locally; on Vercel or test imports, /api/index.ts or tests use exported helpers directly
if (!process.env.VERCEL && !process.env.VERCEL_ENV && !process.env.AADESH_SKIP_SERVER_LISTEN) {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}

export { app };
export default app;
