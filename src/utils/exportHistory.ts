import {
  AIMemoryItem,
  ChatMessage,
  ChatSession,
  GeneratedImageItem,
  GeotaggedMedia,
  VoiceHistoryEntry,
} from '../types';
import { sanitizeProviderSecretText } from './aiProviders';
import { loadGeneratedImagesFromDB } from './imageHistoryStorage';
import { containsSecretOrCredential } from './powerMemory';
import {
  getStoredMedia,
  getStoredMemories,
  getStoredSessions,
  getStoredVoiceHistory,
} from './storage';

export type ChatExportScope = 'current' | 'all';
export type ChatExportFormat = 'json' | 'md' | 'txt' | 'pdf';

export interface ChatExportOptions {
  scope: ChatExportScope;
  format: ChatExportFormat;
  currentSession: ChatSession;
  allSessions: ChatSession[];
  userName?: string;
  memories?: AIMemoryItem[];
  mediaItems?: GeotaggedMedia[];
  generatedImages?: GeneratedImageItem[];
  voiceHistory?: VoiceHistoryEntry[];
  includeFullArchiveSections?: boolean;
}

export interface ChatExportResult {
  filename: string;
  content: string;
  mimeType: string;
  sessionCount: number;
  messageCount: number;
  memoryCount?: number;
  mediaCount?: number;
  byteSize: number;
}

export interface ExportedGeotaggedMediaMetadata {
  id: string;
  title: string;
  type: GeotaggedMedia['type'];
  timestamp: string;
  location: GeotaggedMedia['location'];
  caption?: string;
  translatedCaptions?: Record<string, string>;
  tags: string[];
  detectedLandmark?: string;
  detectedText?: string;
  mediaSourceType: 'embedded_data_url' | 'external_url' | 'none';
  mediaUrl?: string;
}

export interface ExportedGeneratedImageMetadata {
  id: string;
  prompt: string;
  negativePrompt?: string;
  revisedPrompt?: string;
  style: string;
  aspectRatio: string;
  resolution?: string;
  provider?: string;
  mode?: 'generate' | 'edit';
  modelName: string;
  mimeType: string;
  storageLocation: string;
  createdAt: string;
  latencyMs?: number;
  hasImageData: boolean;
}

export interface ExportedVoiceMetadata {
  id: string;
  transcript: string;
  targetTranslation?: string;
  language: string;
  durationSeconds?: number;
  requestType?: VoiceHistoryEntry['requestType'];
  status?: VoiceHistoryEntry['status'];
  provider?: string;
  modelUsed?: string;
  timestamp: string;
}

export interface AggregatedUserArchiveData {
  sessions: ChatSession[];
  memories: AIMemoryItem[];
  mediaItems: GeotaggedMedia[];
  generatedImages: GeneratedImageItem[];
  voiceHistory: VoiceHistoryEntry[];
  skippedSecretMemoryCount: number;
}

function getTargetSessions(
  scope: ChatExportScope,
  currentSession: ChatSession,
  allSessions: ChatSession[]
): ChatSession[] {
  if (scope === 'current') {
    return [currentSession];
  }
  return allSessions.length > 0 ? allSessions : [currentSession];
}

function sanitizeFilenameSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'session'
  );
}

function formatTimestamp(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return 'Unknown time';
  return new Date(ts).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function scrubExportText(value: string | undefined): string {
  if (!value) return '';
  return sanitizeProviderSecretText(String(value)).replace(
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]'
  );
}

function shouldIncludeArchiveSections(options: ChatExportOptions): boolean {
  return Boolean(
    options.includeFullArchiveSections ||
      options.memories !== undefined ||
      options.mediaItems !== undefined ||
      options.generatedImages !== undefined ||
      options.voiceHistory !== undefined
  );
}

function sanitizeMemoriesForExport(memories: AIMemoryItem[] = []): AIMemoryItem[] {
  return memories
    .filter((item) => item && typeof item.content === 'string' && item.content.trim().length > 0)
    .filter((item) => !containsSecretOrCredential(item.content))
    .map((item) => ({
      ...item,
      content: scrubExportText(item.content),
      ...(Array.isArray(item.keywords)
        ? { keywords: item.keywords.map((kw) => scrubExportText(kw)).filter(Boolean) }
        : {}),
    }));
}

function toGeotaggedMediaMetadata(
  mediaItems: GeotaggedMedia[] = []
): ExportedGeotaggedMediaMetadata[] {
  return mediaItems.map((media) => {
    const rawUrl = typeof media.mediaUrl === 'string' ? media.mediaUrl.trim() : '';
    const isDataUrl = rawUrl.startsWith('data:');
    const mediaSourceType: ExportedGeotaggedMediaMetadata['mediaSourceType'] = !rawUrl
      ? 'none'
      : isDataUrl
      ? 'embedded_data_url'
      : 'external_url';

    return {
      id: media.id,
      title: scrubExportText(media.title),
      type: media.type,
      timestamp: Number.isFinite(media.timestamp)
        ? new Date(media.timestamp).toISOString()
        : new Date().toISOString(),
      location: media.location,
      ...(media.caption ? { caption: scrubExportText(media.caption) } : {}),
      ...(media.translatedCaptions && Object.keys(media.translatedCaptions).length > 0
        ? { translatedCaptions: media.translatedCaptions }
        : {}),
      tags: Array.isArray(media.tags) ? media.tags : [],
      ...(media.detectedLandmark
        ? { detectedLandmark: scrubExportText(media.detectedLandmark) }
        : {}),
      ...(media.detectedText ? { detectedText: scrubExportText(media.detectedText) } : {}),
      mediaSourceType,
      ...(rawUrl && !isDataUrl ? { mediaUrl: scrubExportText(rawUrl) } : {}),
    };
  });
}

function toGeneratedImageMetadata(
  images: GeneratedImageItem[] = []
): ExportedGeneratedImageMetadata[] {
  return images.map((img) => ({
    id: img.id,
    prompt: scrubExportText(img.prompt),
    ...(img.negativePrompt ? { negativePrompt: scrubExportText(img.negativePrompt) } : {}),
    ...(img.revisedPrompt ? { revisedPrompt: scrubExportText(img.revisedPrompt) } : {}),
    style: img.style,
    aspectRatio: img.aspectRatio,
    ...(img.resolution ? { resolution: img.resolution } : {}),
    ...(img.provider ? { provider: img.provider } : {}),
    ...(img.mode ? { mode: img.mode } : {}),
    modelName: img.modelName,
    mimeType: img.mimeType,
    storageLocation: img.storageLocation,
    createdAt: Number.isFinite(img.createdAt)
      ? new Date(img.createdAt).toISOString()
      : new Date().toISOString(),
    ...(img.latencyMs !== undefined ? { latencyMs: img.latencyMs } : {}),
    hasImageData: Boolean(img.imageDataUrl),
  }));
}

function toVoiceMetadata(entries: VoiceHistoryEntry[] = []): ExportedVoiceMetadata[] {
  return entries.map((entry) => ({
    id: entry.id,
    transcript: scrubExportText(entry.transcript),
    ...(entry.targetTranslation
      ? { targetTranslation: scrubExportText(entry.targetTranslation) }
      : {}),
    language: entry.language,
    ...(entry.durationSeconds !== undefined ? { durationSeconds: entry.durationSeconds } : {}),
    ...(entry.requestType ? { requestType: entry.requestType } : {}),
    ...(entry.status ? { status: entry.status } : {}),
    ...(entry.provider ? { provider: entry.provider } : {}),
    ...(entry.modelUsed ? { modelUsed: entry.modelUsed } : {}),
    timestamp: Number.isFinite(entry.timestamp)
      ? new Date(entry.timestamp).toISOString()
      : new Date().toISOString(),
  }));
}

function mergeById<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const item of [...primary, ...secondary]) {
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

export async function aggregateUserArchiveData(params: {
  userId?: string;
  sessions?: ChatSession[];
  memories?: AIMemoryItem[];
  mediaItems?: GeotaggedMedia[];
}): Promise<AggregatedUserArchiveData> {
  const fallbackSessions = Array.isArray(params.sessions) ? params.sessions : [];
  const fallbackMemories = Array.isArray(params.memories) ? params.memories : [];
  const fallbackMedia = Array.isArray(params.mediaItems) ? params.mediaItems : [];

  let storedSessions: ChatSession[] = [];
  try {
    storedSessions = getStoredSessions(params.userId);
    if (fallbackSessions.length > 0) {
      storedSessions = storedSessions.filter(
        (s) => !(s.id.startsWith('session-welcome-') && (!s.messages || s.messages.length === 0))
      );
    }
  } catch {
    storedSessions = [];
  }

  let storedMemories: AIMemoryItem[] = [];
  try {
    storedMemories = getStoredMemories(params.userId);
  } catch {
    storedMemories = [];
  }

  let storedMedia: GeotaggedMedia[] = [];
  try {
    storedMedia = getStoredMedia();
  } catch {
    storedMedia = [];
  }

  let voiceHistory: VoiceHistoryEntry[] = [];
  try {
    voiceHistory = getStoredVoiceHistory(params.userId);
  } catch {
    voiceHistory = [];
  }

  let generatedImages: GeneratedImageItem[] = [];
  try {
    generatedImages = await loadGeneratedImagesFromDB(params.userId || 'guest');
  } catch {
    generatedImages = [];
  }

  const sessions = mergeById(fallbackSessions, storedSessions);
  const rawMemories = mergeById(fallbackMemories, storedMemories);
  const safeMemories = sanitizeMemoriesForExport(rawMemories);
  const skippedSecretMemoryCount = Math.max(0, rawMemories.length - safeMemories.length);
  const mediaItems = mergeById(fallbackMedia, storedMedia);

  return {
    sessions,
    memories: safeMemories,
    mediaItems,
    generatedImages: Array.isArray(generatedImages) ? generatedImages : [],
    voiceHistory: Array.isArray(voiceHistory) ? voiceHistory : [],
    skippedSecretMemoryCount,
  };
}

export function formatChatHistoryAsJson(options: ChatExportOptions): string {
  const sessions = getTargetSessions(options.scope, options.currentSession, options.allSessions);
  const totalMessages = sessions.reduce((sum, s) => sum + s.messages.length, 0);
  const includeArchive = shouldIncludeArchiveSections(options);

  const safeMemories = includeArchive ? sanitizeMemoriesForExport(options.memories) : [];
  const geotaggedMedia = includeArchive ? toGeotaggedMediaMetadata(options.mediaItems) : [];
  const generatedImages = includeArchive ? toGeneratedImageMetadata(options.generatedImages) : [];
  const voiceHistory = includeArchive ? toVoiceMetadata(options.voiceHistory) : [];
  const totalMediaItems = geotaggedMedia.length + generatedImages.length + voiceHistory.length;

  const payload = {
    platform: 'Aadesh AI Global Hub',
    creator: 'Aadesh Jaisi',
    exportedAt: new Date().toISOString(),
    exportedBy: options.userName || 'Guest Explorer',
    scope: options.scope,
    sessionCount: sessions.length,
    totalMessages,
    ...(includeArchive
      ? {
          memoryCount: safeMemories.length,
          mediaCount: totalMediaItems,
        }
      : {}),
    sessions: sessions.map((session) => ({
      id: session.id,
      title: session.title,
      targetLanguage: session.targetLanguage,
      createdAt: new Date(session.createdAt).toISOString(),
      updatedAt: new Date(session.updatedAt).toISOString(),
      messageCount: session.messages.length,
      messages: session.messages.map((msg: ChatMessage) => ({
        id: msg.id,
        role: msg.role,
        ...(msg.senderName ? { senderName: msg.senderName } : {}),
        timestamp: new Date(msg.timestamp).toISOString(),
        content: scrubExportText(msg.content),
        ...(msg.translation ? { translation: scrubExportText(msg.translation) } : {}),
        ...(msg.translationLanguage ? { translationLanguage: msg.translationLanguage } : {}),
        ...(msg.detectedLanguage ? { detectedLanguage: msg.detectedLanguage } : {}),
        ...(msg.sentiment ? { sentiment: msg.sentiment } : {}),
        ...(msg.attachmentName ? { attachmentName: msg.attachmentName } : {}),
        ...(msg.location ? { location: msg.location } : {}),
        ...(msg.geotagInsights ? { geotagInsights: scrubExportText(msg.geotagInsights) } : {}),
        ...(msg.feedback ? { feedback: msg.feedback } : {}),
        ...(msg.reactions && Object.keys(msg.reactions).length > 0 ? { reactions: msg.reactions } : {}),
        ...(msg.isPinned ? { isPinned: true } : {}),
        ...(msg.isVoiceInput ? { isVoiceInput: true } : {}),
        ...(msg.isOffline ? { isOffline: true } : {}),
        ...(msg.imageUrl ? { hasImageAttachment: true } : {}),
      })),
    })),
    ...(includeArchive
      ? {
          memories: safeMemories.map((mem) => ({
            id: mem.id,
            category: mem.category,
            content: mem.content,
            approved: mem.approved,
            ...(mem.source ? { source: mem.source } : {}),
            ...(mem.isSensitive ? { isSensitive: true } : {}),
            ...(mem.keywords && mem.keywords.length > 0 ? { keywords: mem.keywords } : {}),
            createdAt: Number.isFinite(mem.createdAt)
              ? new Date(mem.createdAt).toISOString()
              : undefined,
            updatedAt: Number.isFinite(mem.updatedAt)
              ? new Date(mem.updatedAt).toISOString()
              : undefined,
          })),
          mediaMetadata: {
            totalGeotaggedMedia: geotaggedMedia.length,
            totalGeneratedImages: generatedImages.length,
            totalVoiceHistory: voiceHistory.length,
            geotaggedMedia,
            generatedImages,
            voiceHistory,
          },
        }
      : {}),
  };

  return JSON.stringify(payload, null, 2);
}

export function formatChatHistoryAsText(options: ChatExportOptions): string {
  const sessions = getTargetSessions(options.scope, options.currentSession, options.allSessions);
  const totalMessages = sessions.reduce((sum, s) => sum + s.messages.length, 0);
  const divider = '='.repeat(68);
  const subDivider = '-'.repeat(68);

  const lines: string[] = [
    divider,
    'AADESH AI GLOBAL HUB — CHAT HISTORY BACKUP',
    'Created by Aadesh Jaisi',
    divider,
    `Exported At   : ${new Date().toISOString()}`,
    `Account       : ${options.userName || 'Guest Explorer'}`,
    `Backup Scope  : ${options.scope === 'current' ? 'Current Session' : 'All Conversations'}`,
    `Sessions      : ${sessions.length}`,
    `Total Messages: ${totalMessages}`,
    '',
  ];

  sessions.forEach((session, sIdx) => {
    lines.push(divider);
    lines.push(`SESSION ${sIdx + 1}: ${session.title || 'Untitled Conversation'}`);
    lines.push(`Session ID     : ${session.id}`);
    lines.push(`Target Language: ${session.targetLanguage || 'ne'}`);
    lines.push(`Created        : ${formatTimestamp(session.createdAt)}`);
    lines.push(`Last Updated   : ${formatTimestamp(session.updatedAt)}`);
    lines.push(`Messages       : ${session.messages.length}`);
    lines.push(subDivider);

    if (session.messages.length === 0) {
      lines.push('(No messages in this conversation yet.)');
      lines.push('');
      return;
    }

    session.messages.forEach((msg, mIdx) => {
      const speaker =
        msg.role === 'user'
          ? (msg.senderName || 'USER').toUpperCase()
          : msg.role === 'participant'
          ? (msg.senderName || 'PARTICIPANT').toUpperCase()
          : 'AADESH AI';
      const tags: string[] = [];
      if (msg.isPinned) tags.push('Pinned');
      if (msg.isVoiceInput) tags.push('Voice');
      if (msg.attachmentName) tags.push(`File: ${msg.attachmentName}`);
      if (msg.imageUrl) tags.push('Image Attached');
      if (msg.location?.name) tags.push(`Location: ${msg.location.name}`);
      if (msg.detectedLanguage) tags.push(`Lang: ${msg.detectedLanguage}`);
      if (msg.feedback) tags.push(`Feedback: ${msg.feedback === 'up' ? 'Helpful' : 'Not Helpful'}`);
      if (msg.reactions && Object.keys(msg.reactions).length > 0) {
        const reactionSummary = Object.entries(msg.reactions)
          .filter(([, count]) => count > 0)
          .map(([emoji, count]) => `${emoji}${count}`)
          .join(' ');
        if (reactionSummary) tags.push(`Reactions: ${reactionSummary}`);
      }
      if (msg.isOffline) tags.push('Offline');

      lines.push(
        `[${mIdx + 1}] ${speaker} • ${formatTimestamp(msg.timestamp)}${
          tags.length > 0 ? ` (${tags.join(' | ')})` : ''
        }`
      );
      lines.push(scrubExportText(msg.content) || '');

      if (msg.translation) {
        lines.push('');
        lines.push(`  [Translation (${msg.translationLanguage || session.targetLanguage || 'target'})]:`);
        lines.push(`  ${scrubExportText(msg.translation).replace(/\n/g, '\n  ')}`);
      }

      if (msg.geotagInsights) {
        lines.push(`  [Geotag Insights]: ${scrubExportText(msg.geotagInsights)}`);
      }

      lines.push('');
    });
  });

  lines.push(divider);
  lines.push('End of Aadesh AI Global Hub Backup');
  lines.push(divider);

  return lines.join('\n');
}

export function formatChatHistoryAsMarkdown(options: ChatExportOptions): string {
  const sessions = getTargetSessions(options.scope, options.currentSession, options.allSessions);
  const totalMessages = sessions.reduce((sum, s) => sum + s.messages.length, 0);
  const includeArchive = shouldIncludeArchiveSections(options);
  const safeMemories = includeArchive ? sanitizeMemoriesForExport(options.memories) : [];
  const geotaggedMedia = includeArchive ? toGeotaggedMediaMetadata(options.mediaItems) : [];
  const generatedImages = includeArchive ? toGeneratedImageMetadata(options.generatedImages) : [];
  const voiceHistory = includeArchive ? toVoiceMetadata(options.voiceHistory) : [];
  const totalMediaItems = geotaggedMedia.length + generatedImages.length + voiceHistory.length;

  const lines: string[] = [
    '# Aadesh AI Global Hub — Chat Sessions Backup',
    '',
    `> **Account:** ${options.userName || 'Guest Explorer'}  `,
    `> **Backup Scope:** ${options.scope === 'current' ? 'Current Session' : 'All Chat Sessions'}  `,
    `> **Exported At:** ${new Date().toISOString()}  `,
    `> **Total Sessions:** ${sessions.length}  `,
    `> **Total Messages:** ${totalMessages}${includeArchive ? '  ' : ''}`,
    ...(includeArchive
      ? [
          `> **Stored Memories:** ${safeMemories.length}  `,
          `> **Media Metadata Items:** ${totalMediaItems} (${geotaggedMedia.length} geotagged, ${generatedImages.length} generated images, ${voiceHistory.length} voice logs)`,
        ]
      : []),
    '',
    '---',
    '',
  ];

  sessions.forEach((session, sIdx) => {
    const safeTitle = (session.title || 'Untitled Conversation').replace(/\r?\n/g, ' ');
    lines.push(`## ${sIdx + 1}. ${safeTitle}`);
    lines.push('');
    lines.push(`- **Session ID:** \`${session.id}\``);
    lines.push(`- **Target Language:** \`${session.targetLanguage || 'ne'}\``);
    lines.push(`- **Created:** ${formatTimestamp(session.createdAt)}`);
    lines.push(`- **Last Updated:** ${formatTimestamp(session.updatedAt)}`);
    lines.push(`- **Messages:** ${session.messages.length}`);
    lines.push('');

    if (session.messages.length === 0) {
      lines.push('*No messages recorded in this session yet.*');
      lines.push('');
      lines.push('---');
      lines.push('');
      return;
    }

    session.messages.forEach((msg, mIdx) => {
      const speaker =
        msg.role === 'user'
          ? msg.senderName || options.userName || 'You'
          : msg.role === 'participant'
          ? msg.senderName || 'Participant'
          : 'Aadesh AI';

      const metaTags: string[] = [];
      if (msg.isPinned) metaTags.push('Pinned');
      if (msg.isVoiceInput) metaTags.push('Voice');
      if (msg.attachmentName) metaTags.push(`Attachment: ${msg.attachmentName}`);
      if (msg.imageUrl) metaTags.push('Image Attached');
      if (msg.location?.name) metaTags.push(`Location: ${msg.location.name}`);
      if (msg.feedback) metaTags.push(`Feedback: ${msg.feedback === 'up' ? 'Helpful' : 'Not Helpful'}`);
      if (msg.isOffline) metaTags.push('Offline');

      lines.push(`### #${mIdx + 1} ${speaker} · ${formatTimestamp(msg.timestamp)}`);
      if (metaTags.length > 0) {
        lines.push(`*${metaTags.join(' | ')}*`);
      }
      lines.push('');
      lines.push(scrubExportText(msg.content) || '*(Empty message)*');
      lines.push('');

      if (msg.translation) {
        lines.push(
          `**Translation (${msg.translationLanguage || session.targetLanguage || 'target'}):**`
        );
        lines.push('');
        lines.push(`> ${scrubExportText(msg.translation).replace(/\n/g, '\n> ')}`);
        lines.push('');
      }

      if (msg.geotagInsights) {
        lines.push(`*Regional Context: ${scrubExportText(msg.geotagInsights)}*`);
        lines.push('');
      }
    });

    lines.push('---');
    lines.push('');
  });

  if (includeArchive) {
    lines.push('## Stored Memories');
    lines.push('');
    if (safeMemories.length === 0) {
      lines.push('*No stored memories found.*');
      lines.push('');
    } else {
      safeMemories.forEach((mem, idx) => {
        lines.push(`### Memory #${idx + 1} · ${mem.category}`);
        lines.push('');
        lines.push(`- **ID:** \`${mem.id}\``);
        lines.push(`- **Status:** ${mem.approved ? 'Approved' : 'Pending Review'}`);
        if (mem.source) lines.push(`- **Source:** ${mem.source}`);
        lines.push(`- **Updated:** ${formatTimestamp(mem.updatedAt || mem.createdAt)}`);
        if (mem.keywords && mem.keywords.length > 0) {
          lines.push(`- **Keywords:** ${mem.keywords.join(', ')}`);
        }
        lines.push('');
        lines.push(`> ${mem.content.replace(/\r?\n/g, '\n> ')}`);
        lines.push('');
      });
    }

    lines.push('---');
    lines.push('');
    lines.push('## Media Metadata');
    lines.push('');
    if (totalMediaItems === 0) {
      lines.push('*No media metadata recorded.*');
      lines.push('');
    } else {
      if (geotaggedMedia.length > 0) {
        lines.push(`### Geotagged Media (${geotaggedMedia.length})`);
        lines.push('');
        geotaggedMedia.forEach((media, idx) => {
          const locLabel = media.location?.name
            ? `${media.location.name}${media.location.country ? `, ${media.location.country}` : ''}`
            : `${media.location?.lat ?? 0}, ${media.location?.lng ?? 0}`;
          lines.push(`- **${idx + 1}. ${media.title || 'Untitled Media'}** (\`${media.type}\`) — ${media.timestamp}`);
          lines.push(`  - **ID:** \`${media.id}\``);
          lines.push(`  - **Location:** ${locLabel}`);
          if (media.caption) lines.push(`  - **Caption:** ${media.caption}`);
          if (media.detectedLandmark) lines.push(`  - **Detected Landmark:** ${media.detectedLandmark}`);
          if (media.detectedText) lines.push(`  - **Detected Text:** ${media.detectedText}`);
          if (media.tags.length > 0) lines.push(`  - **Tags:** ${media.tags.join(', ')}`);
          lines.push(`  - **Source:** ${media.mediaSourceType}${media.mediaUrl ? ` (${media.mediaUrl})` : ''}`);
        });
        lines.push('');
      }

      if (generatedImages.length > 0) {
        lines.push(`### Generated Images Metadata (${generatedImages.length})`);
        lines.push('');
        generatedImages.forEach((img, idx) => {
          lines.push(`- **${idx + 1}. ${img.style} (${img.aspectRatio})** — ${img.createdAt}`);
          lines.push(`  - **ID:** \`${img.id}\``);
          lines.push(`  - **Prompt:** ${img.prompt}`);
          if (img.revisedPrompt) lines.push(`  - **Revised Prompt:** ${img.revisedPrompt}`);
          lines.push(`  - **Model:** ${img.modelName}${img.provider ? ` (${img.provider})` : ''}`);
          lines.push(`  - **Storage:** ${img.storageLocation}${img.resolution ? ` · ${img.resolution}` : ''}`);
        });
        lines.push('');
      }

      if (voiceHistory.length > 0) {
        lines.push(`### Voice History Metadata (${voiceHistory.length})`);
        lines.push('');
        voiceHistory.forEach((entry, idx) => {
          lines.push(`- **${idx + 1}. ${entry.requestType || 'voice'} (${entry.language})** — ${entry.timestamp}`);
          lines.push(`  - **Transcript:** ${entry.transcript || '*(Empty)*'}`);
          if (entry.targetTranslation) lines.push(`  - **Translation:** ${entry.targetTranslation}`);
        });
        lines.push('');
      }
    }
  }

  return lines.join('\n');
}

export function buildChatExport(options: ChatExportOptions): ChatExportResult {
  const sessions = getTargetSessions(options.scope, options.currentSession, options.allSessions);
  const messageCount = sessions.reduce((sum, s) => sum + s.messages.length, 0);
  const includeArchive = shouldIncludeArchiveSections(options);
  const memoryCount = includeArchive ? sanitizeMemoriesForExport(options.memories).length : 0;
  const mediaCount = includeArchive
    ? (options.mediaItems?.length || 0) +
      (options.generatedImages?.length || 0) +
      (options.voiceHistory?.length || 0)
    : 0;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const scopeSlug =
    options.scope === 'current'
      ? `session-${sanitizeFilenameSlug(options.currentSession.title)}`
      : 'all-conversations';

  const ext = options.format === 'json' ? 'json' : options.format === 'md' ? 'md' : 'txt';
  const filename = `aadesh-ai-${scopeSlug}-${dateStamp}.${ext}`;

  const content =
    options.format === 'json'
      ? formatChatHistoryAsJson(options)
      : options.format === 'md'
      ? formatChatHistoryAsMarkdown(options)
      : formatChatHistoryAsText(options);

  const mimeType =
    options.format === 'json'
      ? 'application/json;charset=utf-8'
      : options.format === 'md'
      ? 'text/markdown;charset=utf-8'
      : 'text/plain;charset=utf-8';

  const byteSize = new Blob([content], { type: mimeType }).size;

  return {
    filename,
    content,
    mimeType,
    sessionCount: sessions.length,
    messageCount,
    memoryCount,
    mediaCount,
    byteSize,
  };
}

export function downloadChatHistoryFile(options: ChatExportOptions): ChatExportResult {
  const result = buildChatExport(options);
  const blob = new Blob([result.content], { type: result.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return result;
}

export async function downloadChatHistoryFileAsync(
  options: ChatExportOptions
): Promise<ChatExportResult> {
  if (options.format === 'pdf') {
    const { downloadChatHistoryPdf } = await import('./exportPdf');
    return downloadChatHistoryPdf(options);
  }
  return downloadChatHistoryFile(options);
}

export async function buildFullHistoryExportFromStorage(params: {
  format: 'json' | 'md';
  userId?: string;
  userName?: string;
  targetLanguage?: string;
  sessions?: ChatSession[];
  memories?: AIMemoryItem[];
  mediaItems?: GeotaggedMedia[];
}): Promise<ChatExportResult> {
  const aggregated = await aggregateUserArchiveData({
    userId: params.userId,
    sessions: params.sessions,
    memories: params.memories,
    mediaItems: params.mediaItems,
  });

  const fallbackSession: ChatSession = aggregated.sessions[0] || {
    id: 'empty-backup-session',
    title: 'Empty Conversation',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    targetLanguage: params.targetLanguage || 'en',
    messages: [],
  };

  return buildChatExport({
    scope: 'all',
    format: params.format,
    currentSession: fallbackSession,
    allSessions: aggregated.sessions,
    userName: params.userName,
    memories: aggregated.memories,
    mediaItems: aggregated.mediaItems,
    generatedImages: aggregated.generatedImages,
    voiceHistory: aggregated.voiceHistory,
    includeFullArchiveSections: true,
  });
}

export async function downloadFullChatArchiveFromStorage(params: {
  format: 'json' | 'md';
  userId?: string;
  userName?: string;
  targetLanguage?: string;
  sessions?: ChatSession[];
  memories?: AIMemoryItem[];
  mediaItems?: GeotaggedMedia[];
}): Promise<ChatExportResult> {
  const result = await buildFullHistoryExportFromStorage(params);
  const blob = new Blob([result.content], { type: result.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return result;
}

export type BulkExportFormat = 'json' | 'csv';

export interface BulkExportOptions {
  format: BulkExportFormat;
  sessions: ChatSession[];
  mediaItems: GeotaggedMedia[];
  userName?: string;
}

export interface BulkExportResult {
  filename: string;
  content: string;
  mimeType: string;
  sessionCount: number;
  messageCount: number;
  mediaCount: number;
  byteSize: number;
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatBulkExportAsJson(options: BulkExportOptions): string {
  const totalMessages = options.sessions.reduce((sum, s) => sum + s.messages.length, 0);

  const payload = {
    platform: 'Aadesh AI Global Hub',
    creator: 'Aadesh Jaisi',
    exportType: 'full_bulk_backup',
    exportedAt: new Date().toISOString(),
    exportedBy: options.userName || 'Guest Explorer',
    summary: {
      totalSessions: options.sessions.length,
      totalMessages,
      totalMediaItems: options.mediaItems.length,
    },
    chatHistory: options.sessions.map((session) => ({
      id: session.id,
      title: session.title,
      targetLanguage: session.targetLanguage,
      createdAt: new Date(session.createdAt).toISOString(),
      updatedAt: new Date(session.updatedAt).toISOString(),
      messageCount: session.messages.length,
      messages: session.messages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        ...(msg.senderName ? { senderName: msg.senderName } : {}),
        timestamp: new Date(msg.timestamp).toISOString(),
        content: msg.content,
        ...(msg.translation ? { translation: msg.translation } : {}),
        ...(msg.translationLanguage ? { translationLanguage: msg.translationLanguage } : {}),
        ...(msg.detectedLanguage ? { detectedLanguage: msg.detectedLanguage } : {}),
        ...(msg.sentiment ? { sentiment: msg.sentiment } : {}),
        ...(msg.attachmentName ? { attachmentName: msg.attachmentName } : {}),
        ...(msg.location ? { location: msg.location } : {}),
        ...(msg.geotagInsights ? { geotagInsights: msg.geotagInsights } : {}),
        ...(msg.feedback ? { feedback: msg.feedback } : {}),
        ...(msg.reactions && Object.keys(msg.reactions).length > 0 ? { reactions: msg.reactions } : {}),
        ...(msg.isPinned ? { isPinned: true } : {}),
        ...(msg.isVoiceInput ? { isVoiceInput: true } : {}),
        ...(msg.isOffline ? { isOffline: true } : {}),
        ...(msg.imageUrl ? { hasImageAttachment: true } : {}),
      })),
    })),
    mediaMetadata: options.mediaItems.map((media) => ({
      id: media.id,
      title: media.title,
      type: media.type,
      timestamp: new Date(media.timestamp).toISOString(),
      location: media.location,
      ...(media.caption ? { caption: media.caption } : {}),
      ...(media.translatedCaptions ? { translatedCaptions: media.translatedCaptions } : {}),
      tags: media.tags || [],
      ...(media.detectedLandmark ? { detectedLandmark: media.detectedLandmark } : {}),
      ...(media.detectedText ? { detectedText: media.detectedText } : {}),
      mediaSourceType: media.mediaUrl?.startsWith('data:') ? 'embedded_data_url' : 'external_url',
      ...(media.mediaUrl && !media.mediaUrl.startsWith('data:') ? { mediaUrl: media.mediaUrl } : {}),
    })),
  };

  return JSON.stringify(payload, null, 2);
}

export function formatBulkExportAsCsv(options: BulkExportOptions): string {
  const headers = [
    'recordType',
    'recordId',
    'sessionId',
    'sessionTitle',
    'timestamp',
    'speakerOrMediaType',
    'languageOrCountry',
    'locationOrAttachment',
    'contentOrCaption',
    'translationOrTags',
    'extraMetadata',
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  options.sessions.forEach((session) => {
    if (session.messages.length === 0) {
      rows.push(
        [
          'chat_session',
          session.id,
          session.id,
          session.title,
          new Date(session.createdAt).toISOString(),
          'session',
          session.targetLanguage || 'ne',
          '',
          '(Empty conversation)',
          '',
          `updatedAt=${new Date(session.updatedAt).toISOString()}`,
        ]
          .map(escapeCsvCell)
          .join(',')
      );
      return;
    }

    session.messages.forEach((msg) => {
      const extras: string[] = [];
      if (msg.isPinned) extras.push('pinned=true');
      if (msg.isVoiceInput) extras.push('voice=true');
      if (msg.feedback) extras.push(`feedback=${msg.feedback}`);
      if (msg.sentiment) extras.push(`sentiment=${msg.sentiment}`);
      if (msg.reactions && Object.keys(msg.reactions).length > 0) {
        extras.push(`reactions=${JSON.stringify(msg.reactions)}`);
      }
      if (msg.geotagInsights) extras.push(`insights=${msg.geotagInsights}`);

      const speaker =
        msg.role === 'model'
          ? 'Aadesh AI'
          : msg.senderName || (msg.role === 'participant' ? 'Participant' : 'User');

      rows.push(
        [
          'chat_message',
          msg.id,
          session.id,
          session.title,
          new Date(msg.timestamp).toISOString(),
          speaker,
          msg.detectedLanguage || session.targetLanguage || '',
          msg.location?.name || msg.attachmentName || '',
          msg.content,
          msg.translation || '',
          extras.join(' | '),
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    });
  });

  options.mediaItems.forEach((media) => {
    const extras: string[] = [];
    if (media.detectedLandmark) extras.push(`landmark=${media.detectedLandmark}`);
    if (media.detectedText) extras.push(`text=${media.detectedText}`);
    if (media.location) {
      extras.push(`coords=${media.location.lat},${media.location.lng}`);
    }

    rows.push(
      [
        'media_metadata',
        media.id,
        '',
        media.title,
        new Date(media.timestamp).toISOString(),
        media.type,
        media.location?.country || '',
        media.location?.name || '',
        media.caption || '',
        (media.tags || []).join('; '),
        extras.join(' | '),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  return '\uFEFF' + rows.join('\r\n');
}

export function downloadBulkBackupFile(options: BulkExportOptions): BulkExportResult {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const messageCount = options.sessions.reduce((sum, s) => sum + s.messages.length, 0);
  const ext = options.format === 'csv' ? 'csv' : 'json';
  const filename = `aadesh-ai-bulk-backup-${dateStamp}.${ext}`;
  const content =
    options.format === 'csv'
      ? formatBulkExportAsCsv(options)
      : formatBulkExportAsJson(options);
  const mimeType =
    options.format === 'csv'
      ? 'text/csv;charset=utf-8'
      : 'application/json;charset=utf-8';

  const blob = new Blob([content], { type: mimeType });
  const byteSize = blob.size;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return {
    filename,
    content,
    mimeType,
    sessionCount: options.sessions.length,
    messageCount,
    mediaCount: options.mediaItems.length,
    byteSize,
  };
}

