import { Capacitor } from '@capacitor/core';

export type NativeThemeMode = 'dark' | 'light';

export function isCapacitorNative(): boolean {
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isCapacitorAndroid(): boolean {
  try {
    return isCapacitorNative() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function configureNativeSystemBars(theme: NativeThemeMode = 'dark'): Promise<void> {
  if (!isCapacitorNative()) return;
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: false });
    if (theme === 'light') {
      await StatusBar.setStyle({ style: Style.Light });
      await StatusBar.setBackgroundColor({ color: '#f5f3ff' });
    } else {
      await StatusBar.setStyle({ style: Style.Dark });
      await StatusBar.setBackgroundColor({ color: '#070510' });
    }
  } catch {
    // Ignore on web or when StatusBar plugin is unavailable
  }
}

export async function hideNativeSplashScreen(): Promise<void> {
  if (!isCapacitorNative()) return;
  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide({ fadeOutDuration: 220 });
  } catch {
    // Ignore when SplashScreen plugin is unavailable
  }
}

export async function openExternalUrlSafely(url: string): Promise<void> {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return;
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return;
    }
  } catch {
    return;
  }

  if (isCapacitorNative()) {
    try {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url: cleanUrl, toolbarColor: '#070510' });
      return;
    } catch {
      // Fallback below
    }
  }

  if (typeof window !== 'undefined') {
    const a = document.createElement('a');
    a.href = cleanUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  }
}

export function registerAndroidLifecycleAndBackHandler(handlers: {
  onBackButton: () => boolean;
  onResume?: () => void;
  onPause?: () => void;
  onKeyboardVisibilityChange?: (isOpen: boolean, heightPx: number) => void;
}): () => void {
  if (!isCapacitorNative()) {
    return () => {};
  }

  let disposed = false;
  const cleanups: Array<() => void> = [];

  (async () => {
    try {
      const { App } = await import('@capacitor/app');
      if (disposed) return;

      const backHandle = await App.addListener('backButton', ({ canGoBack }) => {
        try {
          const handled = handlers.onBackButton();
          if (handled) return;
          if (canGoBack && typeof window !== 'undefined' && window.history.length > 1) {
            window.history.back();
            return;
          }
          void App.exitApp();
        } catch {
          void App.exitApp();
        }
      });
      cleanups.push(() => {
        void backHandle.remove();
      });

      const stateHandle = await App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          handlers.onResume?.();
        } else {
          handlers.onPause?.();
        }
      });
      cleanups.push(() => {
        void stateHandle.remove();
      });
    } catch {
      // App plugin unavailable
    }

    try {
      const { Keyboard } = await import('@capacitor/keyboard');
      if (disposed) return;

      const handleShow = (info?: { keyboardHeight?: number }) => {
        const height = Number(info?.keyboardHeight || 0);
        if (typeof document !== 'undefined') {
          document.body.classList.add('keyboard-open');
          document.documentElement.style.setProperty('--keyboard-height', `${height}px`);
        }
        handlers.onKeyboardVisibilityChange?.(true, height);
      };

      const handleHide = () => {
        if (typeof document !== 'undefined') {
          document.body.classList.remove('keyboard-open');
          document.documentElement.style.setProperty('--keyboard-height', '0px');
        }
        handlers.onKeyboardVisibilityChange?.(false, 0);
      };

      const willShowHandle = await Keyboard.addListener('keyboardWillShow', handleShow);
      const didShowHandle = await Keyboard.addListener('keyboardDidShow', handleShow);
      const willHideHandle = await Keyboard.addListener('keyboardWillHide', handleHide);
      const didHideHandle = await Keyboard.addListener('keyboardDidHide', handleHide);

      cleanups.push(() => {
        void willShowHandle.remove();
        void didShowHandle.remove();
        void willHideHandle.remove();
        void didHideHandle.remove();
      });
    } catch {
      // Keyboard plugin unavailable
    }
  })();

  return () => {
    disposed = true;
    for (const fn of cleanups) {
      try {
        fn();
      } catch {}
    }
  };
}
