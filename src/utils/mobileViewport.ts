export interface ViewportKeyboardEvaluationInput {
  viewportWidth: number;
  windowInnerHeight: number;
  visualViewportHeight: number;
  baselineMaxHeight: number;
  isEditableFocused: boolean;
  nativeKeyboardOpen?: boolean;
  isCoarsePointer?: boolean;
}

export interface ViewportBaselineState {
  width: number;
  maxHeight: number;
}

export interface ViewportKeyboardEvaluationResult {
  isKeyboardOpen: boolean;
  effectiveHeight: number;
  nextBaseline: ViewportBaselineState;
}

/**
 * Computes whether a mobile/tablet virtual keyboard is open across both:
 * 1) iOS Safari / `resizes-visual` browsers (visualViewport.height shrinks while window.innerHeight stays fixed)
 * 2) Android Chrome (`interactive-widget=resizes-content`) & Android WebView (`adjustResize`)
 *    where window.innerHeight shrinks alongside visualViewport.height, keeping vv/innerHeight ≈ 1.0.
 */
export function evaluateVirtualKeyboardState(
  input: ViewportKeyboardEvaluationInput,
  prevBaseline: ViewportBaselineState
): ViewportKeyboardEvaluationResult {
  const width = Math.max(0, Math.round(input.viewportWidth || 0));
  const innerH = Math.max(0, Math.round(input.windowInnerHeight || 0));
  const vvH = Math.max(0, Math.round(input.visualViewportHeight || innerH));
  const effectiveHeight = innerH > 0 && vvH > 0 ? Math.min(innerH, vvH) : Math.max(innerH, vvH);

  const widthChangedSignificantly = Math.abs(width - prevBaseline.width) > 40;
  let nextMaxHeight = widthChangedSignificantly
    ? effectiveHeight
    : Math.max(prevBaseline.maxHeight, effectiveHeight);

  // Allow baseline to gently settle downward only when no input is focused
  // (for example, mobile browser address bar expanding or user resizing window)
  if (!input.isEditableFocused && !input.nativeKeyboardOpen && !widthChangedSignificantly) {
    nextMaxHeight = effectiveHeight;
  }

  const nextBaseline: ViewportBaselineState = {
    width,
    maxHeight: Math.max(nextMaxHeight, effectiveHeight),
  };

  const isMobileOrTabletViewport =
    width < 1024 || (Boolean(input.isCoarsePointer) && width <= 1280);

  if (!isMobileOrTabletViewport) {
    return {
      isKeyboardOpen: false,
      effectiveHeight,
      nextBaseline,
    };
  }

  if (input.nativeKeyboardOpen) {
    return {
      isKeyboardOpen: true,
      effectiveHeight,
      nextBaseline,
    };
  }

  if (!input.isEditableFocused || effectiveHeight <= 0) {
    return {
      isKeyboardOpen: false,
      effectiveHeight,
      nextBaseline,
    };
  }

  // Case A: visualViewport shrunk relative to window.innerHeight (resizes-visual / iOS Safari)
  const vvToInnerRatio = innerH > 0 ? vvH / innerH : 1;
  const shrunkRelativeToInner = innerH - vvH >= 120 && vvToInnerRatio < 0.84;

  // Case B: both innerHeight and visualViewport shrunk relative to baseline height (Android resizes-content / adjustResize)
  const baselineH = Math.max(nextBaseline.maxHeight, innerH, vvH);
  const effectiveToBaselineRatio = baselineH > 0 ? effectiveHeight / baselineH : 1;
  const shrunkRelativeToBaseline =
    baselineH - effectiveHeight >= 130 && effectiveToBaselineRatio < 0.84;

  return {
    isKeyboardOpen: shrunkRelativeToInner || shrunkRelativeToBaseline,
    effectiveHeight,
    nextBaseline,
  };
}

export function isEditableElement(el: Element | null | undefined): boolean {
  if (!el) return false;
  const tag = (el as HTMLElement).tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return ![
      'button',
      'checkbox',
      'color',
      'file',
      'hidden',
      'image',
      'radio',
      'range',
      'reset',
      'submit',
    ].includes(type);
  }
  return Boolean((el as HTMLElement).isContentEditable);
}
