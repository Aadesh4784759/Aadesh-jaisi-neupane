import crypto from 'crypto';
import { getAdminDbService } from './firebaseAdmin';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';

export interface SupportTicketItem {
  id: string;
  userId: string;
  userEmail: string;
  userName?: string;
  subject: string;
  category: 'account_appeal' | 'billing' | 'bug_report' | 'feature_request' | 'ai_quality' | 'other';
  message: string;
  diagnosticRef?: string;
  status: 'open' | 'in_review' | 'resolved' | 'closed';
  ownerReply?: string;
  repliedBy?: string;
  repliedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeatureFlagRecord {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
  rolloutTier: 'all' | 'pro' | 'enterprise' | 'owner_only';
  updatedAt: string;
  updatedBy: string;
}

export interface ProviderConfigRecord {
  providerId: 'gemini' | 'groq' | 'openrouter' | 'cloudflare';
  enabled: boolean;
  priorityOrder: number;
  maxRequestsPerMinute: number;
  allowPaidModels: boolean;
  notes?: string;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_FEATURE_FLAGS: FeatureFlagRecord[] = [
  {
    key: 'temporary_chat_mode',
    label: 'Temporary Chat (Incognito)',
    description: 'Allows users to open zero-persistence conversations excluded from memory.',
    enabled: true,
    rolloutTier: 'all',
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
  {
    key: 'projects_workspaces',
    label: 'Projects Workspaces',
    description: 'Organize chats with project-specific instructions and reference knowledge.',
    enabled: true,
    rolloutTier: 'all',
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
  {
    key: 'unified_library',
    label: 'Unified Media & Docs Library',
    description: 'Browse generated images, geotagged media, audio transcripts, and study exports.',
    enabled: true,
    rolloutTier: 'all',
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
  {
    key: 'priority_provider_failover',
    label: 'Multi-Provider Auto Failover',
    description: 'Automatic Gemini → Groq → OpenRouter → Cloudflare failover routing.',
    enabled: true,
    rolloutTier: 'all',
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
];

export const DEFAULT_PROVIDER_CONFIGS: ProviderConfigRecord[] = [
  {
    providerId: 'gemini',
    enabled: true,
    priorityOrder: 1,
    maxRequestsPerMinute: 60,
    allowPaidModels: false,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
  {
    providerId: 'groq',
    enabled: true,
    priorityOrder: 2,
    maxRequestsPerMinute: 40,
    allowPaidModels: false,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
  {
    providerId: 'openrouter',
    enabled: true,
    priorityOrder: 3,
    maxRequestsPerMinute: 35,
    allowPaidModels: false,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
  {
    providerId: 'cloudflare',
    enabled: true,
    priorityOrder: 4,
    maxRequestsPerMinute: 30,
    allowPaidModels: false,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  },
];

export async function createSupportTicket(params: {
  userId: string;
  userEmail: string;
  userName?: string;
  subject: string;
  category: SupportTicketItem['category'];
  message: string;
  diagnosticRef?: string;
}): Promise<SupportTicketItem> {
  const nowIso = new Date().toISOString();
  const ticket: SupportTicketItem = {
    id: `tkt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    userId: params.userId,
    userEmail: params.userEmail,
    ...(params.userName ? { userName: params.userName.slice(0, 80) } : {}),
    subject: sanitizeProviderSecretText(params.subject).slice(0, 160),
    category: params.category,
    message: sanitizeProviderSecretText(params.message).slice(0, 4000),
    ...(params.diagnosticRef ? { diagnosticRef: sanitizeProviderSecretText(params.diagnosticRef).slice(0, 120) } : {}),
    status: 'open',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const db = await getAdminDbService();
  await db.collection('support_tickets').doc(ticket.id).set(ticket);
  return ticket;
}

export async function listUserSupportTickets(uid: string): Promise<SupportTicketItem[]> {
  const db = await getAdminDbService();
  const snap = await db.collection('support_tickets').where('userId', '==', uid).limit(40).get();
  return snap.docs
    .map((d) => d.data() as SupportTicketItem)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function listAllSupportTickets(limit: number = 100): Promise<SupportTicketItem[]> {
  const db = await getAdminDbService();
  const snap = await db.collection('support_tickets').limit(limit).get();
  return snap.docs
    .map((d) => d.data() as SupportTicketItem)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export async function replySupportTicket(params: {
  ticketId: string;
  status: SupportTicketItem['status'];
  ownerReply: string;
  actorEmail: string;
}): Promise<SupportTicketItem | null> {
  const db = await getAdminDbService();
  const ref = db.collection('support_tickets').doc(params.ticketId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const nowIso = new Date().toISOString();
  const patch = {
    status: params.status,
    ownerReply: sanitizeProviderSecretText(params.ownerReply).slice(0, 4000),
    repliedBy: params.actorEmail,
    repliedAt: nowIso,
    updatedAt: nowIso,
  };
  await ref.set(patch, { merge: true });
  return { ...(snap.data() as SupportTicketItem), ...patch };
}

export async function listFeatureFlags(): Promise<FeatureFlagRecord[]> {
  try {
    const db = await getAdminDbService();
    const snap = await db.collection('feature_flags').limit(50).get();
    if (snap.empty) return DEFAULT_FEATURE_FLAGS;
    const byKey = new Map<string, FeatureFlagRecord>();
    for (const def of DEFAULT_FEATURE_FLAGS) byKey.set(def.key, def);
    for (const doc of snap.docs) {
      const row = doc.data() as FeatureFlagRecord;
      if (row.key) byKey.set(row.key, row);
    }
    return Array.from(byKey.values());
  } catch {
    return DEFAULT_FEATURE_FLAGS;
  }
}

export async function upsertFeatureFlag(flag: FeatureFlagRecord): Promise<FeatureFlagRecord> {
  const db = await getAdminDbService();
  await db.collection('feature_flags').doc(flag.key).set(flag, { merge: true });
  return flag;
}

export async function listProviderConfigs(): Promise<ProviderConfigRecord[]> {
  try {
    const db = await getAdminDbService();
    const snap = await db.collection('provider_configs').limit(20).get();
    if (snap.empty) return DEFAULT_PROVIDER_CONFIGS;
    const byId = new Map<string, ProviderConfigRecord>();
    for (const def of DEFAULT_PROVIDER_CONFIGS) byId.set(def.providerId, def);
    for (const doc of snap.docs) {
      const row = doc.data() as ProviderConfigRecord;
      if (row.providerId) byId.set(row.providerId, row);
    }
    return Array.from(byId.values()).sort((a, b) => a.priorityOrder - b.priorityOrder);
  } catch {
    return DEFAULT_PROVIDER_CONFIGS;
  }
}

export async function upsertProviderConfig(cfg: ProviderConfigRecord): Promise<ProviderConfigRecord> {
  const db = await getAdminDbService();
  await db.collection('provider_configs').doc(cfg.providerId).set(cfg, { merge: true });
  return cfg;
}
