import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateVirtualKeyboardState,
  isEditableElement,
  type ViewportBaselineState,
} from '../src/utils/mobileViewport';

const readWorkspaceFile = (relPath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('MOB1: evaluateVirtualKeyboardState detects iOS (resizes-visual) and Android Chrome/WebView (resizes-content / adjustResize) keyboards accurately', () => {
  // Initial baseline on 390x844 mobile viewport (no input focused)
  let baseline: ViewportBaselineState = { width: 390, maxHeight: 844 };
  const initialClosed = evaluateVirtualKeyboardState(
    {
      viewportWidth: 390,
      windowInnerHeight: 844,
      visualViewportHeight: 844,
      baselineMaxHeight: baseline.maxHeight,
      isEditableFocused: false,
      nativeKeyboardOpen: false,
    },
    baseline
  );
  assert.equal(initialClosed.isKeyboardOpen, false);
  assert.equal(initialClosed.effectiveHeight, 844);
  baseline = initialClosed.nextBaseline;

  // Case A: iOS Safari / resizes-visual (windowInnerHeight stays 844, visualViewportHeight drops to 520)
  const iosOpen = evaluateVirtualKeyboardState(
    {
      viewportWidth: 390,
      windowInnerHeight: 844,
      visualViewportHeight: 520,
      baselineMaxHeight: baseline.maxHeight,
      isEditableFocused: true,
      nativeKeyboardOpen: false,
    },
    baseline
  );
  assert.equal(iosOpen.isKeyboardOpen, true);
  assert.equal(iosOpen.effectiveHeight, 520);

  // Case B: Android Chrome interactive-widget=resizes-content OR Android WebView adjustResize
  // Here window.innerHeight shrinks in lockstep with visualViewport.height (both ~490, ratio = 1.0)
  const androidChromeOpen = evaluateVirtualKeyboardState(
    {
      viewportWidth: 360,
      windowInnerHeight: 740,
      visualViewportHeight: 740,
      baselineMaxHeight: 740,
      isEditableFocused: false,
      nativeKeyboardOpen: false,
    },
    { width: 360, maxHeight: 740 }
  );
  assert.equal(androidChromeOpen.isKeyboardOpen, false);

  const androidAfterFocus = evaluateVirtualKeyboardState(
    {
      viewportWidth: 360,
      windowInnerHeight: 460,
      visualViewportHeight: 460,
      baselineMaxHeight: androidChromeOpen.nextBaseline.maxHeight,
      isEditableFocused: true,
      nativeKeyboardOpen: false,
    },
    androidChromeOpen.nextBaseline
  );
  assert.equal(androidAfterFocus.isKeyboardOpen, true);
  assert.equal(androidAfterFocus.effectiveHeight, 460);
  // Baseline stays preserved while editable element is focused so keyboard stays detected
  assert.equal(androidAfterFocus.nextBaseline.maxHeight, 740);

  // Case C: Non-editable focus must not falsely lock UI into keyboard mode
  const unfocusedShrink = evaluateVirtualKeyboardState(
    {
      viewportWidth: 360,
      windowInnerHeight: 460,
      visualViewportHeight: 460,
      baselineMaxHeight: 740,
      isEditableFocused: false,
      nativeKeyboardOpen: false,
    },
    { width: 360, maxHeight: 740 }
  );
  assert.equal(unfocusedShrink.isKeyboardOpen, false);

  // Case D: Native Capacitor Keyboard plugin signal overrides cleanly on mobile/tablet
  const nativeSignal = evaluateVirtualKeyboardState(
    {
      viewportWidth: 320,
      windowInnerHeight: 568,
      visualViewportHeight: 568,
      baselineMaxHeight: 568,
      isEditableFocused: true,
      nativeKeyboardOpen: true,
    },
    { width: 320, maxHeight: 568 }
  );
  assert.equal(nativeSignal.isKeyboardOpen, true);

  // Case E: Orientation change (width jumps > 40px) resets baseline height cleanly
  const rotatedClosed = evaluateVirtualKeyboardState(
    {
      viewportWidth: 844,
      windowInnerHeight: 390,
      visualViewportHeight: 390,
      baselineMaxHeight: 844,
      isEditableFocused: false,
      nativeKeyboardOpen: false,
    },
    { width: 390, maxHeight: 844 }
  );
  assert.equal(rotatedClosed.isKeyboardOpen, false);
  assert.equal(rotatedClosed.nextBaseline.maxHeight, 390);
  assert.equal(rotatedClosed.nextBaseline.width, 844);

  // Case F: Desktop (>= 1024px non-coarse pointer) never triggers virtual keyboard collapse
  const desktop = evaluateVirtualKeyboardState(
    {
      viewportWidth: 1280,
      windowInnerHeight: 600,
      visualViewportHeight: 420,
      baselineMaxHeight: 900,
      isEditableFocused: true,
      nativeKeyboardOpen: false,
      isCoarsePointer: false,
    },
    { width: 1280, maxHeight: 900 }
  );
  assert.equal(desktop.isKeyboardOpen, false);
});

test('MOB2: isEditableElement identifies text inputs, textareas, and contenteditable nodes accurately', () => {
  assert.equal(isEditableElement(null), false);
  assert.equal(isEditableElement(undefined), false);
  assert.equal(isEditableElement({ tagName: 'TEXTAREA' } as unknown as Element), true);
  assert.equal(isEditableElement({ tagName: 'INPUT', type: 'text' } as unknown as Element), true);
  assert.equal(isEditableElement({ tagName: 'INPUT', type: 'search' } as unknown as Element), true);
  assert.equal(isEditableElement({ tagName: 'INPUT', type: 'button' } as unknown as Element), false);
  assert.equal(isEditableElement({ tagName: 'INPUT', type: 'file' } as unknown as Element), false);
  assert.equal(isEditableElement({ tagName: 'DIV', isContentEditable: true } as unknown as Element), true);
  assert.equal(isEditableElement({ tagName: 'BUTTON', isContentEditable: false } as unknown as Element), false);
});

test('MOB3: Header preserves BrandLogo, Aadesh AI title, Live AI selector, compact Streak badge, non-clipped profile chevron, and viewport-bounded Live AI dialog', () => {
  const headerSrc = readWorkspaceFile('src/components/Header.tsx');

  // Official BrandLogo and Aadesh AI title preserved
  assert.match(headerSrc, /<BrandLogo[\s\S]*size="md"/);
  assert.match(headerSrc, /Aadesh AI/);

  // Header container & left block never let logo/title squeeze out, right block shrinks cleanly
  assert.match(headerSrc, /<header[^>]*max-w-full shrink-0/);
  assert.match(headerSrc, /flex items-center gap-(?:0\.5|1) xs:gap-1\.5 sm:gap-2\.5 min-w-0 shrink-0/);
  assert.match(headerSrc, /flex items-center justify-end gap-(?:0\.5|1) xs:gap-(?:0\.5|1) sm:gap-2 min-w-0 flex-1/);

  // Compact mobile Day Streak badge (hides secondary label cleanly on narrow mobile, shows Streak on md+, Day Streak on lg+)
  assert.match(headerSrc, /<span className="hidden lg:inline">Day <\/span>\s*<span>Streak<\/span>/);

  // Profile panel & chevron protection: flex-1 min-w-0 + max-w-full + shrink-0 chevron
  assert.match(headerSrc, /min-w-0 max-w-full sm:max-w-\[360px\]/);
  assert.match(headerSrc, /aria-label=\{`Open account menu for \$\{displayName\}`\}[\s\S]*min-w-0 flex-1/);
  assert.match(headerSrc, /<ChevronDown[\s\S]*w-2\.5 h-2\.5 sm:w-3\.5 sm:h-3\.5[\s\S]*shrink-0 ml-auto/);

  // Live AI Monitor dialog is bounded to mobile viewport instead of overflowing off-screen
  assert.match(headerSrc, /aria-label="Live AI Real-Time Monitoring Dashboard"[\s\S]*fixed inset-x-2\.5[\s\S]*max-h-\[calc\(100dvh-5rem\)\] overflow-y-auto/);
});

test('MOB4: ChatView @ mention menu anchors to composerAreaRef with responsive landscape-safe height, scroll pane, and readable descriptions, and composer prevents cutoff down to 320px', () => {
  const chatSrc = readWorkspaceFile('src/components/ChatView.tsx');

  // Mention dialog lives inside composerAreaRef (full width up to sm:max-w-md, bounded height, flex-col + scrollable list)
  assert.match(
    chatSrc,
    /aria-label="Mention Assistant or Tool"[\s\S]*left-0 w-full sm:max-w-md z-50[\s\S]*overflow-hidden[\s\S]*max-h-\[min\(10\.5rem,36dvh\)\] sm:max-h-\[min\(15rem,44dvh\)\][\s\S]*max-h-\[min\(13rem,36dvh\)\] sm:max-h-\[min\(17rem,46dvh\)\]/
  );
  assert.match(chatSrc, /flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-pane/);
  // Tool descriptions must stay readable (line-clamp-2 sm:line-clamp-none, not single-line truncate hiding context)
  assert.match(chatSrc, /leading-snug line-clamp-2 sm:line-clamp-none/);

  // Composer wrapper stacks cleanly above NavigationDock when closed and collapses padding when keyboard is open
  assert.match(chatSrc, /isKeyboardOpen\s*\?\s*'pb-\[max\(0\.5rem,env\(safe-area-inset-bottom\)\)\]'\s*:\s*'pb-\[calc\(5\.5rem\+env\(safe-area-inset-bottom\)\)\] sm:pb-\[calc\(5\.75rem\+env\(safe-area-inset-bottom\)\)\]'/);

  // Mobile composer buttons use compact 36px (w-9 h-9) targets while keeping sm:+ desktop layout unchanged; @ mention button is removed
  assert.equal(/data-testid="chat-mention-button"/.test(chatSrc), false);
  assert.match(chatSrc, /w-9 h-9 sm:w-auto sm:h-auto sm:min-w-\[42px\] sm:min-h-\[42px\][\s\S]*aria-label="Voice Assistant Microphone"/);
  assert.match(chatSrc, /aria-label="Send message"[\s\S]{0,300}w-9 h-9 sm:w-auto sm:h-auto sm:min-w-\[44px\] sm:min-h-\[42px\]/);
});

test('MOB6: Final Dashboard alignment keeps Live AI beside brand, hides FREE badge, enforces conditional Pro/Owner/Credits, cleans Chat toolbar, shows 2 welcome cards, moves Export/Language to Settings, and renames Analyze nav tab', () => {
  const headerSrc = readWorkspaceFile('src/components/Header.tsx');
  const chatSrc = readWorkspaceFile('src/components/ChatView.tsx');
  const settingsSrc = readWorkspaceFile('src/components/SettingsView.tsx');
  const dockSrc = readWorkspaceFile('src/components/NavigationDock.tsx');

  // Header: Live AI beside brand + tagline, no Settings button or Free badge, conditional Pro badge + Owner + daily credits
  assert.match(headerSrc, /Global AI Hub/);
  assert.match(headerSrc, /Live AI/);
  assert.match(headerSrc, /aria-label="Select Live AI Provider"/);
  assert.match(headerSrc, /aria-label="Select Live AI Model"/);
  assert.match(headerSrc, /data-testid="header-daily-credits"/);
  assert.match(headerSrc, /isPremiumSubscriber &&/);
  assert.match(headerSrc, /data-testid="header-pro-badge"/);
  assert.match(headerSrc, /data-testid="header-owner-badge"/);
  assert.equal(/\bFREE\b/.test(headerSrc), false);
  assert.equal(/aria-label="Open App Settings"/.test(headerSrc), false);

  // Chat toolbar keeps Conversation Log + Chatbot + Agent, without Search bar, Export dropdown, or Quick Language Switcher
  assert.match(chatSrc, /Toggle Conversation Log/);
  assert.match(chatSrc, /<span>Chatbot<\/span>/);
  assert.match(chatSrc, /<span>Agent<\/span>/);
  assert.equal(/aria-label="Quick Language Switcher"/.test(chatSrc), false);
  assert.equal(/title="Export Conversation History & Local Backup"/.test(chatSrc), false);
  assert.equal(/aria-label="Filter existing sessions by title or content keywords"/.test(chatSrc), false);

  // Welcome dashboard has only 2 core feature cards: Write A Program & Transfer
  assert.match(chatSrc, /data-testid="dashboard-feature-cards"/);
  assert.match(chatSrc, /Write A Program/);
  assert.match(chatSrc, /Code with me\./);
  assert.match(chatSrc, /Transfer/);
  assert.match(chatSrc, /Send files\./);
  assert.equal(/>Help Me</.test(chatSrc), false);
  assert.equal(/Learn something\./.test(chatSrc), false);

  // Settings hosts migrated Active Chat Language and Export Current Conversation
  assert.match(settingsSrc, /data-testid="settings-active-chat-language"/);
  assert.match(settingsSrc, /data-testid="settings-export-current-chat"/);
  assert.match(settingsSrc, /Export \.txt/);
  assert.match(settingsSrc, /Export \.json/);
  assert.match(settingsSrc, /Export \.md/);

  // NavigationDock uses "Analyze" label for the analysis tab
  assert.match(dockSrc, /id:\s*'analysis',\s*label:\s*'Analyze'/);
});

test('MOB5: App shell, CSS visual viewport height, Capacitor Android keyboard events, NavigationDock, and AgentModePanel handle narrow mobile screens and keyboards', () => {
  const indexCss = readWorkspaceFile('src/index.css');
  const appSrc = readWorkspaceFile('src/App.tsx');
  const capSrc = readWorkspaceFile('src/utils/capacitorRuntime.ts');
  const dockSrc = readWorkspaceFile('src/components/NavigationDock.tsx');
  const agentSrc = readWorkspaceFile('src/components/AgentModePanel.tsx');

  // CSS overflow-x: clip preserved and visual viewport variable height wired
  assert.match(indexCss, /overflow-x:\s*clip;/);
  assert.match(indexCss, /height:\s*var\(--vv-height,\s*100dvh\);/);

  // App wires evaluateVirtualKeyboardState + --vv-height + orientation/focus listeners
  assert.match(appSrc, /evaluateVirtualKeyboardState/);
  assert.match(appSrc, /setProperty\('--vv-height'/);
  assert.match(appSrc, /addEventListener\('orientationchange'/);
  assert.match(appSrc, /addEventListener\('focusin'/);

  // Capacitor registers both WillShow/DidShow and WillHide/DidHide for Android WebView compatibility
  assert.match(capSrc, /keyboardDidShow/);
  assert.match(capSrc, /keyboardDidHide/);
  assert.match(capSrc, /keyboardWillShow/);
  assert.match(capSrc, /keyboardWillHide/);

  // NavigationDock truncates safely in both 6-col and 7-col owner mode on 320px viewports
  assert.match(dockSrc, /isOwnerAdmin \? 'grid-cols-7' : 'grid-cols-6'/);
  assert.match(dockSrc, /min-w-0[\s\S]*overflow-hidden/);
  assert.match(dockSrc, /max-w-full truncate/);

  // AgentModePanel reserves bottom clearance above NavigationDock
  assert.match(agentSrc, /pb-\[calc\(6rem\+env\(safe-area-inset-bottom\)\)\]/);
});
