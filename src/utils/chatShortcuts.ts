export interface ComposerKeyDownLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

/**
 * Determines whether a keydown event in the chat composer textarea should submit the message.
 * - Ctrl+Enter or Cmd/Meta+Enter submits immediately (even if Shift is also held).
 * - Plain Enter (without Shift or Alt) submits.
 * - Shift+Enter inserts a newline instead of submitting.
 * - IME composition events are ignored so multilingual character confirmation does not auto-send.
 */
export function shouldSubmitChatComposerKeyDown(event: ComposerKeyDownLike): boolean {
  if (!event || event.key !== 'Enter') return false;

  const composing = Boolean(
    event.isComposing ||
      event.nativeEvent?.isComposing ||
      event.keyCode === 229 ||
      event.nativeEvent?.keyCode === 229
  );
  if (composing) return false;

  if (event.ctrlKey || event.metaKey) {
    return true;
  }

  return !event.shiftKey && !event.altKey;
}
