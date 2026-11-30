import type { ChatMessage, ChatSession } from '../types';
import type { AIProviderId } from './aiProviders';
import { sanitizeProviderSecretText } from './aiProviders';

export type ChatLifecycleStatus =
  | 'pending'
  | 'generating'
  | 'streaming'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'cancelled'
  | 'stopped'
  | 'save_failed';

export interface PersistenceWriteOutcome {
  ok: boolean;
  error?: string;
}

export function createChatRequestId(nowMs: number = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `req_${nowMs}_${rand}`;
}

export function classifyFailureLifecycleStatus(
  err: unknown,
  opts?: { isOffline?: boolean; wasInterruptedMidStream?: boolean }
): 'interrupted' | 'failed' {
  if (opts?.wasInterruptedMidStream || opts?.isOffline) {
    return 'interrupted';
  }
  const msg = String((err as any)?.message || err || '');
  const status = Number((err as any)?.status || 0);
  if (
    status === 408 ||
    status === 504 ||
    /timed out|timeout|networkerror|failed to fetch|load failed|network request failed|connection reset|econnreset|err_network|offline|disconnected/i.test(
      msg
    )
  ) {
    return 'interrupted';
  }
  return 'failed';
}

export function createPromptAndPendingResponsePair(params: {
  requestId?: string;
  userId?: string;
  userName?: string;
  userAvatarUrl?: string;
  content: string;
  imageUrl?: string;
  attachmentName?: string;
  location?: ChatMessage['location'];
  isVoice?: boolean;
  provider?: AIProviderId;
  modelUsed?: string;
  isStreaming?: boolean;
  nowMs?: number;
}): {
  requestId: string;
  userMessage: ChatMessage;
  aiPlaceholder: ChatMessage;
} {
  const now = params.nowMs ?? Date.now();
  const requestId = params.requestId || createChatRequestId(now);
  const randSuffix = Math.random().toString(36).slice(2, 6);

  const userMessage: ChatMessage = {
    id: `usr-${now}-${randSuffix}`,
    requestId,
    role: 'user',
    senderId: params.userId,
    senderName: params.userName,
    senderAvatarUrl: params.userAvatarUrl || undefined,
    content: params.content,
    timestamp: now,
    imageUrl: params.imageUrl,
    attachmentName: params.attachmentName,
    location: params.location,
    isVoiceInput: params.isVoice,
    syncStatus: 'pending',
    ...(params.isVoice ? { voiceStatus: 'transcribed' as const } : {}),
  };

  const aiPlaceholder: ChatMessage = {
    id: `mod-${now}-${randSuffix}`,
    requestId,
    role: 'model',
    senderName: 'Aadesh AI',
    content: '',
    timestamp: now + 1,
    provider: params.provider,
    modelUsed: params.modelUsed,
    status: 'pending',
    persistenceStatus: 'pending',
    partialRecovered: false,
    isStreaming: Boolean(params.isStreaming),
    ...(params.isVoice ? { isVoiceInput: true, voiceStatus: 'processing' as const } : {}),
  };

  return { requestId, userMessage, aiPlaceholder };
}

export function applyUserSyncOutcome(
  userMessage: ChatMessage,
  outcome: PersistenceWriteOutcome
): ChatMessage {
  return {
    ...userMessage,
    syncStatus: outcome.ok ? 'synced' : 'failed',
    ...(outcome.ok
      ? { persistenceStatus: 'persisted' as const }
      : {
          persistenceStatus: 'save_failed' as const,
          persistenceError: sanitizeProviderSecretText(outcome.error || 'Failed to sync prompt to Firestore').slice(0, 480),
        }),
  };
}

export function applyAiGeneratingCheckpoint(
  aiMessage: ChatMessage,
  patch: {
    content?: string;
    provider?: AIProviderId;
    modelUsed?: string;
    failoverOccurred?: boolean;
    fallbackFromProvider?: AIProviderId;
    fallbackFromModel?: string;
    isStreaming?: boolean;
    checkpointedIso?: string;
  }
): ChatMessage {
  return {
    ...aiMessage,
    ...(typeof patch.content === 'string' ? { content: patch.content } : {}),
    ...(patch.provider ? { provider: patch.provider } : {}),
    ...(patch.modelUsed ? { modelUsed: patch.modelUsed } : {}),
    ...(patch.failoverOccurred
      ? {
          failoverOccurred: true,
          ...(patch.fallbackFromProvider ? { fallbackFromProvider: patch.fallbackFromProvider } : {}),
        }
      : {}),
    ...(patch.fallbackFromModel ? { fallbackFromModel: patch.fallbackFromModel } : {}),
    status: 'generating',
    persistenceStatus: patch.content ? 'checkpointed' : aiMessage.persistenceStatus || 'pending',
    checkpointedAt: patch.checkpointedIso || new Date().toISOString(),
    isStreaming: typeof patch.isStreaming === 'boolean' ? patch.isStreaming : aiMessage.isStreaming,
  };
}

export function applyConfirmedAiCompletion(
  candidateMessage: ChatMessage,
  outcome: PersistenceWriteOutcome,
  completedIso: string = new Date().toISOString()
): ChatMessage {
  if (outcome.ok) {
    return {
      ...candidateMessage,
      status: 'completed',
      persistenceStatus: 'persisted',
      persistenceError: undefined,
      isError: false,
      isStreaming: false,
      completedAt: completedIso,
      ...(candidateMessage.isVoiceInput ? { voiceStatus: 'completed' as const } : {}),
    };
  }

  return {
    ...candidateMessage,
    status: 'save_failed',
    persistenceStatus: 'save_failed',
    persistenceError: sanitizeProviderSecretText(
      outcome.error || 'Generated response could not be confirmed in Firestore.'
    ).slice(0, 480),
    failureReason: 'Database persistence failed after generation completed.',
    isStreaming: false,
  };
}

export function buildCancelledAiResponse(
  baseMessage: ChatMessage,
  params: {
    partialContent: string;
    provider?: AIProviderId;
    modelUsed?: string;
    failoverOccurred?: boolean;
    fallbackFromProvider?: AIProviderId;
    fallbackFromModel?: string;
    latencyMs?: number;
    nowMs?: number;
  }
): ChatMessage {
  const cleanPartial = params.partialContent.trim();
  const hasPartial = cleanPartial.length > 0;
  return {
    ...baseMessage,
    content: hasPartial ? cleanPartial : '',
    provider: params.provider || baseMessage.provider,
    modelUsed: params.modelUsed || baseMessage.modelUsed,
    ...(params.failoverOccurred
      ? { failoverOccurred: true, fallbackFromProvider: params.fallbackFromProvider }
      : {}),
    ...(params.fallbackFromModel ? { fallbackFromModel: params.fallbackFromModel } : {}),
    status: 'cancelled',
    isStreaming: false,
    isError: false,
    partialRecovered: hasPartial,
    failureReason: hasPartial
      ? 'Generation cancelled by user; partial response preserved.'
      : 'Generation cancelled by user before receiving AI output.',
    latencyMs: params.latencyMs,
    timestamp: params.nowMs ?? baseMessage.timestamp,
  };
}

export function buildFailedOrInterruptedAiResponse(
  baseMessage: ChatMessage,
  params: {
    partialContent?: string;
    error: unknown;
    isOffline?: boolean;
    provider?: AIProviderId;
    modelUsed?: string;
    failoverOccurred?: boolean;
    fallbackFromProvider?: AIProviderId;
    fallbackFromModel?: string;
    latencyMs?: number;
    nowMs?: number;
  }
): ChatMessage {
  const cleanPartial = String(params.partialContent || '').trim();
  const hasPartial = cleanPartial.length > 0;
  const safeReason = sanitizeProviderSecretText(
    (params.error as any)?.message || params.error || 'AI generation failed before completion.'
  ).slice(0, 950);
  const status = classifyFailureLifecycleStatus(params.error, {
    isOffline: params.isOffline,
    wasInterruptedMidStream: hasPartial,
  });

  return {
    ...baseMessage,
    content: hasPartial ? cleanPartial : '',
    provider: params.provider || baseMessage.provider,
    modelUsed: params.modelUsed || baseMessage.modelUsed,
    ...(params.failoverOccurred
      ? { failoverOccurred: true, fallbackFromProvider: params.fallbackFromProvider }
      : {}),
    ...(params.fallbackFromModel ? { fallbackFromModel: params.fallbackFromModel } : {}),
    status,
    isError: true,
    isStreaming: false,
    partialRecovered: hasPartial,
    errorMessage: safeReason,
    failureReason: safeReason,
    ...(baseMessage.isVoiceInput ? { voiceStatus: 'failed' as const } : {}),
    latencyMs: params.latencyMs,
    timestamp: params.nowMs ?? baseMessage.timestamp,
  };
}

export function applyTerminalPersistenceResult(
  terminalMessage: ChatMessage,
  outcome: PersistenceWriteOutcome
): ChatMessage {
  if (outcome.ok) {
    return {
      ...terminalMessage,
      persistenceStatus: 'persisted',
      persistenceError: undefined,
    };
  }
  return {
    ...terminalMessage,
    persistenceStatus: 'save_failed',
    persistenceError: sanitizeProviderSecretText(
      outcome.error || 'Failed to persist response state to Firestore.'
    ).slice(0, 480),
  };
}

const UNFINISHED_STATUSES = new Set<string>(['pending', 'generating', 'streaming']);

export function reconcileUnfinishedSessions(
  sessions: ChatSession[],
  options?: {
    activeRequestIds?: ReadonlySet<string>;
    reason?: string;
  }
): {
  sessions: ChatSession[];
  reconciledSessions: ChatSession[];
  reconciledCount: number;
} {
  const activeIds = options?.activeRequestIds || new Set<string>();
  const reconciledSessions: ChatSession[] = [];
  let reconciledCount = 0;

  const nextSessions = sessions.map((session) => {
    let sessionChanged = false;
    const nextMessages = session.messages.map((msg) => {
      if (msg.role !== 'model') return msg;
      if (msg.requestId && activeIds.has(msg.requestId)) return msg;

      const isUnfinishedStatus = Boolean(msg.status && UNFINISHED_STATUSES.has(msg.status));
      const isDanglingStream = Boolean(
        msg.isStreaming &&
          !['completed', 'failed', 'interrupted', 'cancelled', 'stopped', 'save_failed'].includes(
            msg.status || ''
          )
      );

      if (!isUnfinishedStatus && !isDanglingStream) {
        return msg;
      }

      sessionChanged = true;
      reconciledCount += 1;
      const hasPartial = Boolean(msg.content && msg.content.trim().length > 0);
      const safeReason =
        options?.reason ||
        (hasPartial
          ? 'Session interrupted before completion (partial response recovered).'
          : 'Session interrupted before an AI response was received.');

      return {
        ...msg,
        status: 'interrupted' as const,
        isStreaming: false,
        isError: true,
        partialRecovered: hasPartial,
        failureReason: msg.failureReason || safeReason,
        errorMessage: msg.errorMessage || safeReason,
        persistenceStatus:
          msg.persistenceStatus === 'save_failed'
            ? ('save_failed' as const)
            : hasPartial
            ? ('checkpointed' as const)
            : ('pending' as const),
      };
    });

    if (!sessionChanged) return session;
    const updatedSession: ChatSession = {
      ...session,
      messages: nextMessages,
    };
    reconciledSessions.push(updatedSession);
    return updatedSession;
  });

  return {
    sessions: nextSessions,
    reconciledSessions,
    reconciledCount,
  };
}
