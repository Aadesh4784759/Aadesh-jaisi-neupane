export const PRODUCTION_VERCEL_API_ORIGIN = 'https://aadesh-jaisi-neupane.vercel.app';

export const FIREBASE_HOSTING_HOSTNAMES = new Set<string>([
  'aadesh-ai-global.web.app',
  'aadesh-ai-global.firebaseapp.com',
]);

export function normalizeApiBaseUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isFirebaseHostingHostname(hostname?: string | null): boolean {
  const cleanHost = String(hostname || '').trim().toLowerCase();
  if (!cleanHost) return false;
  if (FIREBASE_HOSTING_HOSTNAMES.has(cleanHost)) return true;
  if (/^aadesh-ai-global(?:--[a-z0-9-]+)?\.(?:web\.app|firebaseapp\.com)$/.test(cleanHost)) {
    return true;
  }
  return false;
}

export function isCapacitorNativeOrigin(options?: {
  isNativePlatform?: boolean;
  windowOrigin?: string | null;
}): boolean {
  if (options && typeof options.isNativePlatform === 'boolean') {
    return options.isNativePlatform;
  }
  if (typeof window !== 'undefined') {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
      return true;
    }
  }
  const origin = String(
    options && 'windowOrigin' in options
      ? options.windowOrigin || ''
      : typeof window !== 'undefined' && window.location
      ? window.location.origin
      : ''
  )
    .trim()
    .toLowerCase();

  return origin.startsWith('capacitor://') || origin.startsWith('ionic://');
}

export function resolveApiBaseUrl(options?: {
  envApiBaseUrl?: string | null;
  windowOrigin?: string | null;
  windowHostname?: string | null;
  isNativePlatform?: boolean;
}): string {
  const envRaw =
    options && 'envApiBaseUrl' in options
      ? options.envApiBaseUrl
      : typeof import.meta !== 'undefined' && (import.meta as any).env
      ? (import.meta as any).env.VITE_API_BASE_URL
      : undefined;

  const currentOrigin =
    options && 'windowOrigin' in options
      ? String(options.windowOrigin || '').trim()
      : typeof window !== 'undefined' && window.location
      ? window.location.origin
      : '';

  const currentHostname =
    options && 'windowHostname' in options
      ? String(options.windowHostname || '').trim().toLowerCase()
      : typeof window !== 'undefined' && window.location
      ? window.location.hostname.toLowerCase()
      : '';

  const normalizedEnv = normalizeApiBaseUrl(envRaw);
  if (normalizedEnv) {
    try {
      const envHost = new URL(normalizedEnv).hostname.toLowerCase();
      if (!isFirebaseHostingHostname(envHost)) {
        if (currentOrigin && normalizedEnv === currentOrigin.replace(/\/+$/, '')) {
          return '';
        }
        return normalizedEnv;
      }
    } catch {
      // Ignore malformed env URL
    }
  }

  if (
    isFirebaseHostingHostname(currentHostname) ||
    isCapacitorNativeOrigin({ isNativePlatform: options?.isNativePlatform, windowOrigin: currentOrigin })
  ) {
    return PRODUCTION_VERCEL_API_ORIGIN;
  }

  return '';
}

export function buildApiUrl(
  path: string,
  options?: {
    envApiBaseUrl?: string | null;
    windowOrigin?: string | null;
    windowHostname?: string | null;
    isNativePlatform?: boolean;
  }
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = resolveApiBaseUrl(options);
  return base ? `${base}${normalizedPath}` : normalizedPath;
}
