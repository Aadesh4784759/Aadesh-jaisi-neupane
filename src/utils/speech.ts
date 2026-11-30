// Speech Recognition & Synthesis utility for hands-free AI voice interaction
import { buildApiUrl } from './apiConfig';
import { getAuthHeaders } from './firebase';

export const DISCRETE_VOICE_SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0] as const;
export type DiscreteVoiceSpeed = (typeof DISCRETE_VOICE_SPEEDS)[number];

export interface SpeechRecognitionHandlers {
  onStart?: () => void;
  onResult: (transcript: string, isFinal: boolean) => void;
  onError?: (error: string) => void;
  onEnd?: () => void;
}

export interface VoicePlaybackState {
  isSpeaking: boolean;
  isLoading: boolean;
  isPaused: boolean;
  isMuted: boolean;
  currentText: string;
  currentLang: string;
  rate: number;
  volume: number;
  intensity: number; // 0.0 to 1.0 real-time audio envelope
  lastError: string | null;
  sourceEngine: 'gemini' | 'browser' | null;
  modelUsed?: string;
  fallbackNotice?: string | null;
}

export interface SpeakOptions {
  rate?: number;
  pitch?: number;
  volume?: number;
  voiceURI?: string;
  fallbackNotice?: string | null;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: any) => void;
}

export interface SmartSpeakOptions extends SpeakOptions {
  text: string;
  langCode?: string;
  voiceProvider?: 'auto' | 'gemini' | 'browser';
  voiceName?: string;
  style?: string;
  languageName?: string;
}

export interface NepaliVoiceSupportStatus {
  supported: boolean;
  matchingVoices: string[];
  message: string;
}

function mapRecognitionError(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was denied. Please allow microphone permissions in your browser and try again.';
    case 'no-speech':
      return 'No speech detected. Please speak closer to your microphone and try again.';
    case 'audio-capture':
      return 'No working microphone was detected on this device.';
    case 'network':
      return 'Speech recognition network error. Check your internet connection and retry.';
    case 'language-not-supported':
      return 'Selected speech recognition language is not supported by this browser. Try English (en-US).';
    default:
      return errorCode || 'Voice recognition encountered an issue.';
  }
}

export function cleanTextForSpeech(text: string): string {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*#_~>\[\]]/g, '')
    .replace(/[•\-\+]\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeDiscreteVoiceSpeed(rate?: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return 1.0;
  let closest: number = 1.0;
  let minDiff = Number.POSITIVE_INFINITY;
  for (const preset of DISCRETE_VOICE_SPEEDS) {
    const diff = Math.abs(rate - preset);
    if (diff < minDiff) {
      minDiff = diff;
      closest = preset;
    }
  }
  return minDiff <= 0.12 ? closest : Math.max(0.5, Math.min(2.0, Number(rate.toFixed(2))));
}

export function splitIntoSpeechChunks(text: string, maxLength: number = 175): string[] {
  if (text.length <= maxLength) return [text];

  const sentences = text.match(/[^.!?।\n]+[.!?।\n]*/g) || [text];
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;

    if ((current + ' ' + trimmed).trim().length <= maxLength) {
      current = (current + ' ' + trimmed).trim();
    } else {
      if (current) chunks.push(current);
      if (trimmed.length <= maxLength) {
        current = trimmed;
      } else {
        const words = trimmed.split(' ');
        let sub = '';
        for (const word of words) {
          if ((sub + ' ' + word).trim().length <= maxLength) {
            sub = (sub + ' ' + word).trim();
          } else {
            if (sub) chunks.push(sub);
            sub = word;
          }
        }
        current = sub;
      }
    }
  }

  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

export function resolveSpeechCodeForText(text: string, preferredLangCode?: string): string {
  const clean = String(text || '').trim();
  if (preferredLangCode) {
    const code = preferredLangCode.toLowerCase();
    if (code === 'ne' || code === 'nep' || code === 'ne-np') return 'ne-NP';
    if (code === 'hi' || code === 'hin' || code === 'hi-in') return 'hi-IN';
    if (code === 'ar' || code === 'ar-sa') return 'ar-SA';
    if (code === 'zh' || code === 'zh-cn') return 'zh-CN';
    if (code === 'ja' || code === 'ja-jp') return 'ja-JP';
    if (code === 'ko' || code === 'ko-kr') return 'ko-KR';
    if (code === 'es' || code === 'es-es') return 'es-ES';
    if (code === 'fr' || code === 'fr-fr') return 'fr-FR';
    if (code === 'de' || code === 'de-de') return 'de-DE';
    if (code.includes('-')) return preferredLangCode;
  }
  if (/[\u0900-\u097F]/.test(clean)) {
    return 'ne-NP';
  }
  if (/[\u0600-\u06FF]/.test(clean)) return 'ar-SA';
  if (/[\u4E00-\u9FFF]/.test(clean)) return 'zh-CN';
  if (/[\u3040-\u30FF]/.test(clean)) return 'ja-JP';
  if (/[\uAC00-\uD7AF]/.test(clean)) return 'ko-KR';
  return 'en-US';
}

export function isNepaliLanguageCode(langCode?: string): boolean {
  const normalized = String(langCode || '').trim().toLowerCase();
  return normalized === 'ne' || normalized === 'nep' || normalized === 'ne-np' || normalized.startsWith('ne-');
}

export function inspectBrowserNepaliVoices(voices?: SpeechSynthesisVoice[]): NepaliVoiceSupportStatus {
  const list =
    voices ??
    (typeof window !== 'undefined' && 'speechSynthesis' in window
      ? window.speechSynthesis.getVoices() || []
      : []);
  const matching = list
    .filter((v) => {
      const l = String(v.lang || '').toLowerCase();
      const n = String(v.name || '').toLowerCase();
      return l === 'ne' || l === 'ne-np' || l.startsWith('ne-') || n.includes('nepali');
    })
    .map((v) => `${v.name} (${v.lang})`);

  if (matching.length > 0) {
    return {
      supported: true,
      matchingVoices: matching,
      message: `Genuine Nepali voice available (${matching[0]}).`,
    };
  }
  return {
    supported: false,
    matchingVoices: [],
    message:
      'No native Nepali (ne-NP) browser TTS voice is installed on this device. Select Auto / Gemini AI Voice for Nepali audio, or use Browser TTS for supported languages.',
  };
}

interface ClientTtsCacheEntry {
  url: string;
  modelUsed: string;
  voiceName: string;
  mimeType: string;
}

const MAX_CLIENT_TTS_CACHE = 25;

export class VoiceAssistant {
  private recognition: any = null;
  private isListening: boolean = false;
  private manualStopRequested: boolean = false;
  private currentLanguage: string = 'en-US';
  private cachedVoices: SpeechSynthesisVoice[] = [];
  private speechToken: number = 0;
  private intensityTimer: ReturnType<typeof setInterval> | null = null;
  private boundaryBoostUntil: number = 0;
  private activeChunks: string[] = [];
  private activeChunkIndex: number = 0;
  private activeOptions: SpeakOptions | undefined;
  private activeLangCode: string = 'en-US';
  private defaultRate: number = 1.0;
  private defaultPitch: number = 1.0;
  private defaultVolume: number = 1.0;

  private activeAudioElement: HTMLAudioElement | null = null;
  private activeFetchAbort: AbortController | null = null;
  private clientAudioCache = new Map<string, ClientTtsCacheEntry>();

  private playbackState: VoicePlaybackState = {
    isSpeaking: false,
    isLoading: false,
    isPaused: false,
    isMuted: false,
    currentText: '',
    currentLang: 'en-US',
    rate: 1.0,
    volume: 1.0,
    intensity: 0,
    lastError: null,
    sourceEngine: null,
    modelUsed: undefined,
    fallbackNotice: null,
  };

  private listeners = new Set<(state: VoicePlaybackState) => void>();

  constructor() {
    this.initRecognition();
    this.initVoices();
  }

  private initVoices(): void {
    if (!this.isSpeechSynthesisSupported()) return;
    try {
      this.cachedVoices = window.speechSynthesis.getVoices() || [];
      window.speechSynthesis.onvoiceschanged = () => {
        this.cachedVoices = window.speechSynthesis.getVoices() || [];
      };
    } catch {}
  }

  private initRecognition(): boolean {
    if (typeof window === 'undefined') return false;

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      return false;
    }

    try {
      this.recognition = new SpeechRecognition();
      this.recognition.continuous = false;
      this.recognition.interimResults = true;
      this.recognition.maxAlternatives = 1;
      return true;
    } catch (e) {
      console.error('Error creating SpeechRecognition:', e);
      return false;
    }
  }

  public isSupported(): boolean {
    if (typeof window === 'undefined') return false;
    return Boolean(
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    );
  }

  public isSpeechSynthesisSupported(): boolean {
    if (typeof window === 'undefined') return false;
    return 'speechSynthesis' in window;
  }

  public getAvailableVoices(langCode?: string): SpeechSynthesisVoice[] {
    if (!this.isSpeechSynthesisSupported()) return [];
    const voices = window.speechSynthesis.getVoices() || this.cachedVoices;
    if (voices.length > 0) this.cachedVoices = voices;
    if (!langCode) return voices;
    const prefix = langCode.slice(0, 2).toLowerCase();
    return voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  }

  public inspectNepaliVoiceSupport(): NepaliVoiceSupportStatus {
    const voices = this.isSpeechSynthesisSupported()
      ? window.speechSynthesis.getVoices() || this.cachedVoices
      : [];
    return inspectBrowserNepaliVoices(voices);
  }

  public getPlaybackState(): VoicePlaybackState {
    return { ...this.playbackState };
  }

  public subscribePlayback(listener: (state: VoicePlaybackState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getPlaybackState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateState(patch: Partial<VoicePlaybackState>): void {
    this.playbackState = { ...this.playbackState, ...patch };
    const snapshot = this.getPlaybackState();
    this.listeners.forEach((fn) => fn(snapshot));
  }

  private synthKeepaliveTimer: ReturnType<typeof setInterval> | null = null;

  private startIntensityLoop(): void {
    this.stopIntensityLoop();
    let tick = 0;
    this.intensityTimer = setInterval(() => {
      tick += 1;
      if (!this.playbackState.isSpeaking || this.playbackState.isPaused || this.playbackState.isMuted) {
        this.updateState({ intensity: 0 });
        return;
      }

      const now = Date.now();
      const baseWave = 0.42 + 0.25 * Math.sin(tick * 0.75) + 0.15 * Math.cos(tick * 1.45);
      const boost = now < this.boundaryBoostUntil ? 0.28 : 0;
      const vol = Math.max(0.1, this.playbackState.volume);
      const nextIntensity = Math.min(1, Math.max(0.12, (baseWave + boost) * vol));
      this.updateState({ intensity: nextIntensity });
    }, 95);

    if (this.synthKeepaliveTimer) clearInterval(this.synthKeepaliveTimer);
    this.synthKeepaliveTimer = setInterval(() => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        if (window.speechSynthesis.paused && this.playbackState.isSpeaking) {
          window.speechSynthesis.resume();
        }
      }
    }, 8000);
  }

  private stopIntensityLoop(): void {
    if (this.intensityTimer) {
      clearInterval(this.intensityTimer);
      this.intensityTimer = null;
    }
    if (this.synthKeepaliveTimer) {
      clearInterval(this.synthKeepaliveTimer);
      this.synthKeepaliveTimer = null;
    }
  }

  private cleanupActiveAudioElement(): void {
    if (this.activeAudioElement) {
      try {
        this.activeAudioElement.onended = null;
        this.activeAudioElement.onerror = null;
        this.activeAudioElement.pause();
        this.activeAudioElement.src = '';
      } catch {}
      this.activeAudioElement = null;
    }
  }

  public startListening(
    langCode: string,
    handlers: SpeechRecognitionHandlers
  ): boolean {
    if (!this.recognition && !this.initRecognition()) {
      const msg = 'Voice recognition is not supported in this browser. Try Chrome on desktop or Android, or type your message.';
      this.updateState({ lastError: msg });
      handlers.onError?.(msg);
      return false;
    }

    if (this.playbackState.isSpeaking || this.playbackState.isLoading) {
      this.stopSpeaking();
    }

    if (this.isListening) {
      try {
        this.manualStopRequested = true;
        this.recognition.stop();
      } catch {}
    }

    this.manualStopRequested = false;
    this.updateState({ lastError: null });
    this.currentLanguage = langCode || 'en-US';
    this.recognition.lang = this.currentLanguage;

    this.recognition.onstart = () => {
      this.isListening = true;
      handlers.onStart?.();
    };

    this.recognition.onresult = (event: any) => {
      let interim = '';
      let final = '';

      for (let i = event.resultIndex; i < event.results.length; ++i) {
        const transcript = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          final += transcript;
        } else {
          interim += transcript;
        }
      }

      handlers.onResult(final || interim, Boolean(final));
    };

    this.recognition.onerror = (event: any) => {
      this.isListening = false;
      const errCode = event?.error || '';
      if (errCode === 'aborted' && this.manualStopRequested) {
        return;
      }
      const friendlyMsg = mapRecognitionError(errCode);
      this.updateState({ lastError: friendlyMsg });
      handlers.onError?.(friendlyMsg);
    };

    this.recognition.onend = () => {
      this.isListening = false;
      handlers.onEnd?.();
    };

    try {
      this.recognition.start();
      return true;
    } catch (err: any) {
      const friendlyMsg = err?.message || 'Could not start microphone.';
      this.updateState({ lastError: friendlyMsg });
      handlers.onError?.(friendlyMsg);
      return false;
    }
  }

  public stopListening(): void {
    this.manualStopRequested = true;
    if (this.recognition && this.isListening) {
      try {
        this.recognition.stop();
      } catch {}
      this.isListening = false;
    }
  }

  public getIsListening(): boolean {
    return this.isListening;
  }

  /**
   * Resolves a genuine browser voice matching the exact language.
   * NEVER silently substitutes Hindi (`hi`) or English (`en`) as a Nepali (`ne`) voice.
   */
  public resolveVoice(langCode: string, voiceURI?: string): SpeechSynthesisVoice | undefined {
    if (!this.isSpeechSynthesisSupported()) return undefined;
    const voices = window.speechSynthesis.getVoices() || this.cachedVoices;
    if (voices.length > 0) this.cachedVoices = voices;
    if (!voices.length) return undefined;

    if (voiceURI) {
      const explicit = voices.find((v) => v.voiceURI === voiceURI);
      if (explicit) {
        if (isNepaliLanguageCode(langCode) && !isNepaliLanguageCode(explicit.lang)) {
          return undefined;
        }
        return explicit;
      }
    }

    const lowerLang = (langCode || 'en-US').toLowerCase();
    const prefix = lowerLang.slice(0, 2);

    const exact = voices.find((v) => v.lang.toLowerCase() === lowerLang);
    if (exact) return exact;

    const prefixMatch = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (prefixMatch) return prefixMatch;

    return undefined;
  }

  private speakChunkAtIndex(index: number, token: number): void {
    if (token !== this.speechToken) return;
    if (index >= this.activeChunks.length) {
      this.stopIntensityLoop();
      this.updateState({
        isSpeaking: false,
        isLoading: false,
        isPaused: false,
        intensity: 0,
      });
      this.activeOptions?.onEnd?.();
      return;
    }

    this.activeChunkIndex = index;
    const chunkText = this.activeChunks[index];
    const utterance = new SpeechSynthesisUtterance(chunkText);
    utterance.lang = this.activeLangCode;
    utterance.rate = Math.max(0.5, Math.min(2.0, this.activeOptions?.rate ?? this.defaultRate));
    utterance.pitch = Math.max(0.5, Math.min(2.0, this.activeOptions?.pitch ?? this.defaultPitch));

    const targetVolume = Math.max(
      0,
      Math.min(1, this.activeOptions?.volume ?? this.defaultVolume ?? this.playbackState.volume)
    );
    utterance.volume = this.playbackState.isMuted ? 0 : targetVolume;

    const matchedVoice = this.resolveVoice(this.activeLangCode, this.activeOptions?.voiceURI);
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

    utterance.onboundary = () => {
      if (token !== this.speechToken) return;
      this.boundaryBoostUntil = Date.now() + 260;
    };

    utterance.onend = () => {
      if (token !== this.speechToken) return;
      this.speakChunkAtIndex(index + 1, token);
    };

    utterance.onerror = (e: any) => {
      if (token !== this.speechToken) return;
      const errType = e?.error || '';
      if (errType === 'canceled' || errType === 'interrupted') {
        return;
      }
      this.stopIntensityLoop();
      const friendlyErr = 'Voice synthesis playback was interrupted by the browser.';
      this.updateState({
        isSpeaking: false,
        isLoading: false,
        isPaused: false,
        intensity: 0,
        lastError: friendlyErr,
      });
      this.activeOptions?.onError?.(e);
    };

    window.speechSynthesis.speak(utterance);
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
  }

  // Browser Text-to-Speech (chunked for desktop & Android Chrome reliability)
  public speak(
    text: string,
    langCode: string = 'en-US',
    options?: SpeakOptions
  ): void {
    const cleanText = cleanTextForSpeech(text);
    const effectiveLang = langCode || 'en-US';

    if (!this.isSpeechSynthesisSupported()) {
      const msg = 'Browser text-to-speech is not supported in this browser.';
      this.updateState({ isSpeaking: false, isLoading: false, lastError: msg });
      options?.onError?.(new Error(msg));
      options?.onEnd?.();
      return;
    }

    if (isNepaliLanguageCode(effectiveLang)) {
      const nepaliSupport = this.inspectNepaliVoiceSupport();
      if (!nepaliSupport.supported) {
        const msg =
          options?.fallbackNotice ||
          nepaliSupport.message;
        this.updateState({
          isSpeaking: false,
          isLoading: false,
          isPaused: false,
          intensity: 0,
          sourceEngine: null,
          fallbackNotice: msg,
          lastError: msg,
        });
        options?.onError?.(new Error(msg));
        options?.onEnd?.();
        return;
      }
    }

    try {
      this.cleanupActiveAudioElement();
      if (this.activeFetchAbort) {
        this.activeFetchAbort.abort();
        this.activeFetchAbort = null;
      }

      this.speechToken += 1;
      const token = this.speechToken;
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending || window.speechSynthesis.paused) {
        window.speechSynthesis.cancel();
      }
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }

      if (!cleanText) {
        this.stopIntensityLoop();
        this.updateState({ isSpeaking: false, isLoading: false, isPaused: false, intensity: 0 });
        options?.onEnd?.();
        return;
      }

      const effectiveRate = Math.max(0.5, Math.min(2.0, options?.rate ?? this.defaultRate));
      const effectiveVolume = Math.max(
        0,
        Math.min(1, options?.volume ?? this.defaultVolume ?? this.playbackState.volume ?? 1.0)
      );
      this.activeChunks = splitIntoSpeechChunks(cleanText, 175);
      this.activeChunkIndex = 0;
      this.activeOptions = options;
      this.activeLangCode = effectiveLang;

      this.updateState({
        isSpeaking: true,
        isLoading: false,
        isPaused: false,
        currentText: cleanText,
        currentLang: this.activeLangCode,
        rate: effectiveRate,
        volume: effectiveVolume,
        intensity: this.playbackState.isMuted ? 0 : 0.45 * effectiveVolume,
        lastError: null,
        sourceEngine: 'browser',
        modelUsed: 'browser-speech-synthesis',
        fallbackNotice: options?.fallbackNotice ?? null,
      });

      options?.onStart?.();
      this.startIntensityLoop();
      this.speakChunkAtIndex(0, token);
    } catch (err) {
      console.error('Speech synthesis failure:', err);
      this.stopIntensityLoop();
      this.updateState({ isSpeaking: false, isLoading: false, isPaused: false, intensity: 0 });
      options?.onEnd?.();
    }
  }

  private playCachedOrDecodedAudio(
    entry: ClientTtsCacheEntry,
    cleanText: string,
    effectiveLang: string,
    effectiveRate: number,
    effectiveVolume: number,
    token: number,
    options?: SmartSpeakOptions
  ): void {
    if (token !== this.speechToken) return;

    this.cleanupActiveAudioElement();
    const audio = new Audio(entry.url);
    audio.playbackRate = effectiveRate;
    audio.volume = this.playbackState.isMuted ? 0 : effectiveVolume;
    this.activeAudioElement = audio;
    this.activeOptions = options;
    this.activeLangCode = effectiveLang;

    audio.onended = () => {
      if (token !== this.speechToken) return;
      this.cleanupActiveAudioElement();
      this.stopIntensityLoop();
      this.updateState({
        isSpeaking: false,
        isLoading: false,
        isPaused: false,
        intensity: 0,
      });
      options?.onEnd?.();
    };

    audio.onerror = () => {
      if (token !== this.speechToken) return;
      this.cleanupActiveAudioElement();
      this.stopIntensityLoop();
      this.updateState({
        isSpeaking: false,
        isLoading: false,
        isPaused: false,
        intensity: 0,
        lastError: 'Unable to play generated AI audio stream.',
      });
      options?.onError?.(new Error('Audio element playback error'));
    };

    this.updateState({
      isSpeaking: true,
      isLoading: false,
      isPaused: false,
      currentText: cleanText,
      currentLang: effectiveLang,
      rate: effectiveRate,
      volume: effectiveVolume,
      intensity: this.playbackState.isMuted ? 0 : 0.5 * effectiveVolume,
      lastError: null,
      sourceEngine: 'gemini',
      modelUsed: entry.modelUsed,
      fallbackNotice: null,
    });

    options?.onStart?.();
    this.startIntensityLoop();
    audio.play().catch((playErr) => {
      if (token !== this.speechToken) return;
      this.cleanupActiveAudioElement();
      this.stopIntensityLoop();
      this.updateState({
        isSpeaking: false,
        isLoading: false,
        isPaused: false,
        intensity: 0,
        lastError: playErr?.message || 'Browser blocked audio playback. Tap Play again.',
      });
      options?.onError?.(playErr);
    });
  }

  /**
   * Unified non-blocking TTS engine:
   * - Respects client-side LRU cache so repeated audio plays instantaneously
   * - Uses server Gemini TTS (/api/voice/tts) when voiceProvider is 'auto' or 'gemini'
   * - Cleanly falls back to Browser TTS (while never faking Nepali when unsupported)
   */
  public async speakSmart(options: SmartSpeakOptions): Promise<void> {
    const cleanText = cleanTextForSpeech(options.text);
    const effectiveLang = resolveSpeechCodeForText(cleanText, options.langCode);
    const effectiveRate = normalizeDiscreteVoiceSpeed(options.rate ?? this.defaultRate);
    const effectiveVolume = Math.max(
      0,
      Math.min(1, options.volume ?? this.defaultVolume ?? this.playbackState.volume ?? 1.0)
    );
    const providerPref = options.voiceProvider || 'auto';
    const voiceName = options.voiceName || 'Kore';

    if (!cleanText) {
      this.stopSpeaking();
      options.onEnd?.();
      return;
    }

    if (providerPref === 'browser') {
      this.speak(cleanText, effectiveLang, {
        ...options,
        rate: effectiveRate,
        volume: effectiveVolume,
      });
      return;
    }

    this.stopSpeaking();
    this.speechToken += 1;
    const token = this.speechToken;

    const cacheKey = `${voiceName}:${effectiveLang}:${cleanText}`;
    const cached = this.clientAudioCache.get(cacheKey);
    if (cached) {
      this.clientAudioCache.delete(cacheKey);
      this.clientAudioCache.set(cacheKey, cached);
      this.playCachedOrDecodedAudio(
        cached,
        cleanText,
        effectiveLang,
        effectiveRate,
        effectiveVolume,
        token,
        options
      );
      return;
    }

    this.updateState({
      isSpeaking: false,
      isLoading: true,
      isPaused: false,
      currentText: cleanText,
      currentLang: effectiveLang,
      rate: effectiveRate,
      volume: effectiveVolume,
      intensity: 0,
      lastError: null,
      sourceEngine: 'gemini',
      fallbackNotice: null,
    });

    const controller = new AbortController();
    this.activeFetchAbort = controller;

    try {
      const headers = await getAuthHeaders({
        'Content-Type': 'application/json',
      });
      const response = await fetch(buildApiUrl('/api/voice/tts'), {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          text: cleanText,
          voiceName,
          style: options.style,
          languageCode: effectiveLang,
          languageName: options.languageName || (isNepaliLanguageCode(effectiveLang) ? 'Nepali' : undefined),
          speed: effectiveRate,
        }),
      });

      if (token !== this.speechToken) return;

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.audioBase64) {
        throw new Error(data?.error || `Voice service unavailable (${response.status})`);
      }

      const binary = atob(data.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const mimeType = String(data.mimeType || 'audio/wav');
      const blob = new Blob([bytes], { type: mimeType });
      const objectUrl = URL.createObjectURL(blob);

      if (this.clientAudioCache.size >= MAX_CLIENT_TTS_CACHE) {
        const oldestKey = this.clientAudioCache.keys().next().value;
        if (oldestKey) {
          const oldEntry = this.clientAudioCache.get(oldestKey);
          if (oldEntry) {
            try {
              URL.revokeObjectURL(oldEntry.url);
            } catch {}
          }
          this.clientAudioCache.delete(oldestKey);
        }
      }

      const cacheEntry: ClientTtsCacheEntry = {
        url: objectUrl,
        modelUsed: String(data.modelUsed || 'gemini-tts'),
        voiceName: String(data.voiceName || voiceName),
        mimeType,
      };
      this.clientAudioCache.set(cacheKey, cacheEntry);

      this.playCachedOrDecodedAudio(
        cacheEntry,
        cleanText,
        effectiveLang,
        effectiveRate,
        effectiveVolume,
        token,
        options
      );
    } catch (err: any) {
      if (token !== this.speechToken || err?.name === 'AbortError') {
        return;
      }

      const reason = err?.message || 'AI Voice service failed.';
      if (providerPref === 'gemini') {
        this.updateState({
          isSpeaking: false,
          isLoading: false,
          isPaused: false,
          intensity: 0,
          sourceEngine: null,
          lastError: reason,
        });
        options.onError?.(err);
        return;
      }

      // Auto fallback to Browser TTS (never pretending English/Hindi is Nepali)
      const fallbackMsg = isNepaliLanguageCode(effectiveLang)
        ? `Gemini voice unavailable (${reason}). Checking native Nepali browser voice...`
        : `Switched to Browser TTS fallback (${reason})`;

      this.speak(cleanText, effectiveLang, {
        ...options,
        rate: effectiveRate,
        volume: effectiveVolume,
        fallbackNotice: fallbackMsg,
      });
    } finally {
      if (this.activeFetchAbort === controller) {
        this.activeFetchAbort = null;
      }
    }
  }

  public pauseSpeaking(): void {
    if (!this.playbackState.isSpeaking) return;
    if (this.activeAudioElement) {
      try {
        this.activeAudioElement.pause();
        this.updateState({ isPaused: true, intensity: 0 });
      } catch {}
      return;
    }
    if (!this.isSpeechSynthesisSupported()) return;
    try {
      window.speechSynthesis.pause();
      this.updateState({ isPaused: true, intensity: 0 });
    } catch {}
  }

  public resumeSpeaking(): void {
    if (!this.playbackState.isSpeaking) return;
    if (this.activeAudioElement) {
      try {
        void this.activeAudioElement.play();
        this.updateState({ isPaused: false });
      } catch {}
      return;
    }
    if (!this.isSpeechSynthesisSupported()) return;
    try {
      window.speechSynthesis.resume();
      this.updateState({ isPaused: false });
    } catch {}
  }

  public setMuted(muted: boolean): void {
    const wasSpeaking = this.playbackState.isSpeaking;
    const isPaused = this.playbackState.isPaused;
    this.updateState({ isMuted: muted, intensity: muted ? 0 : this.playbackState.intensity });

    if (this.activeAudioElement) {
      this.activeAudioElement.volume = muted ? 0 : this.playbackState.volume;
      return;
    }

    if (wasSpeaking && !isPaused && this.isSpeechSynthesisSupported()) {
      const remaining = this.activeChunks.slice(this.activeChunkIndex).join(' ');
      if (remaining) {
        this.speechToken += 1;
        const token = this.speechToken;
        window.speechSynthesis.cancel();
        this.activeChunks = splitIntoSpeechChunks(remaining, 175);
        this.activeChunkIndex = 0;
        this.speakChunkAtIndex(0, token);
      }
    }
  }

  public configure(config: { rate?: number; pitch?: number; volume?: number }): void {
    let rateChanged = false;
    if (typeof config.rate === 'number' && !Number.isNaN(config.rate)) {
      const clampedRate = Math.max(0.5, Math.min(2.0, Number(config.rate.toFixed(2))));
      if (clampedRate !== this.defaultRate) {
        this.defaultRate = clampedRate;
        rateChanged = true;
      }
    }
    if (typeof config.pitch === 'number' && !Number.isNaN(config.pitch)) {
      this.defaultPitch = Math.max(0.5, Math.min(2.0, Number(config.pitch.toFixed(2))));
    }
    if (typeof config.volume === 'number' && !Number.isNaN(config.volume)) {
      this.defaultVolume = Math.max(0, Math.min(1, Number(config.volume.toFixed(2))));
    }

    this.updateState({
      rate: this.defaultRate,
      volume: this.defaultVolume,
    });

    if (this.activeAudioElement) {
      this.activeAudioElement.playbackRate = this.defaultRate;
      this.activeAudioElement.volume = this.playbackState.isMuted ? 0 : this.defaultVolume;
      return;
    }

    if (rateChanged && this.activeOptions && typeof this.activeOptions.rate === 'number') {
      this.activeOptions = { ...this.activeOptions, rate: this.defaultRate };
    }

    if (
      rateChanged &&
      this.playbackState.isSpeaking &&
      !this.playbackState.isPaused &&
      this.isSpeechSynthesisSupported()
    ) {
      const remaining = this.activeChunks.slice(this.activeChunkIndex).join(' ');
      if (remaining) {
        this.speechToken += 1;
        const token = this.speechToken;
        window.speechSynthesis.cancel();
        this.activeChunks = splitIntoSpeechChunks(remaining, 175);
        this.activeChunkIndex = 0;
        this.speakChunkAtIndex(0, token);
      }
    }
  }

  public setPlaybackSpeed(rate: number): void {
    this.configure({ rate });
  }

  public getDefaultConfig(): { rate: number; pitch: number; volume: number } {
    return {
      rate: this.defaultRate,
      pitch: this.defaultPitch,
      volume: this.defaultVolume,
    };
  }

  public clearError(): void {
    this.updateState({ lastError: null, fallbackNotice: null });
  }

  public stopSpeaking(): void {
    this.speechToken += 1;
    if (this.activeFetchAbort) {
      this.activeFetchAbort.abort();
      this.activeFetchAbort = null;
    }
    this.cleanupActiveAudioElement();
    this.stopIntensityLoop();
    if (this.isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    this.updateState({
      isSpeaking: false,
      isLoading: false,
      isPaused: false,
      intensity: 0,
    });
  }
}

export const voiceAssistant = new VoiceAssistant();
