import crypto from 'crypto';
import type { PlanTier } from './accountSecurityService';
import { getAdminDbService } from './firebaseAdmin';
import { invalidateAccountSecurityCache } from './accountSecurityService';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';

export interface PlanQuotaLimits {
  tier: PlanTier;
  name: string;
  priceMonthlyUsd: number;
  priceYearlyUsd: number;
  tagline: string;
  dailyAiMessages: number;
  monthlyAiMessages: number;
  dailyImageGen: number;
  dailyImageEdit: number;
  dailyImageAnalyze: number;
  dailyVoiceTts: number;
  dailyVoiceStt: number;
  dailyResearch: number;
  dailyFileAnalyze: number;
  maxProjects: number;
  maxUploadMb: number;
  priorityFailover: boolean;
  features: string[];
}

export const SUBSCRIPTION_PLANS: Record<PlanTier, PlanQuotaLimits> = {
  free: {
    tier: 'free',
    name: 'Free Starter',
    priceMonthlyUsd: 0,
    priceYearlyUsd: 0,
    tagline: 'Core multilingual AI chat, Study Mode, and starter creative tools',
    dailyAiMessages: Math.max(10, Number(process.env.FREE_DAILY_CHAT_LIMIT || 60)),
    monthlyAiMessages: 1500,
    dailyImageGen: 3,
    dailyImageEdit: 3,
    dailyImageAnalyze: 15,
    dailyVoiceTts: Math.max(5, Number(process.env.FREE_DAILY_VOICE_LIMIT || 15)),
    dailyVoiceStt: 20,
    dailyResearch: 10,
    dailyFileAnalyze: 10,
    maxProjects: 3,
    maxUploadMb: 4,
    priorityFailover: false,
    features: [
      'Multilingual AI Chat (100+ languages)',
      'Study Mode Tutor & Focus Timer',
      '3 daily image generations + 3 photo edits',
      'Up to 3 AI Projects & unified Library',
    ],
  },
  pro: {
    tier: 'pro',
    name: 'Aadesh Pro',
    priceMonthlyUsd: 12,
    priceYearlyUsd: 120,
    tagline: 'High-volume research, document analysis, voice & Image Studio workspace',
    dailyAiMessages: 500,
    monthlyAiMessages: 10000,
    dailyImageGen: 30,
    dailyImageEdit: 20,
    dailyImageAnalyze: 150,
    dailyVoiceTts: 150,
    dailyVoiceStt: 200,
    dailyResearch: 100,
    dailyFileAnalyze: 100,
    maxProjects: 50,
    maxUploadMb: 25,
    priorityFailover: true,
    features: [
      '500 daily & 10,000 monthly AI conversations',
      '30 daily HD Image generations & 20 edits',
      '150 daily neural TTS & 200 voice transcriptions',
      'Up to 50 AI Projects + priority multi-provider failover',
    ],
  },
  enterprise: {
    tier: 'enterprise',
    name: 'Aadesh Enterprise',
    priceMonthlyUsd: 49,
    priceYearlyUsd: 490,
    tagline: 'Maximum platform limits, team readiness, and full priority compute',
    dailyAiMessages: 5000,
    monthlyAiMessages: 100000,
    dailyImageGen: 200,
    dailyImageEdit: 100,
    dailyImageAnalyze: 1000,
    dailyVoiceTts: 1000,
    dailyVoiceStt: 1000,
    dailyResearch: 500,
    dailyFileAnalyze: 500,
    maxProjects: 500,
    maxUploadMb: 50,
    priorityFailover: true,
    features: [
      '5,000 daily AI chats & priority model routing',
      '200 daily image generations & 100 edits',
      '1,000 daily voice TTS/STT operations',
      'Up to 500 AI Projects & dedicated SLA controls',
    ],
  },
};

export interface SubscriptionRecord {
  userId: string;
  planTier: PlanTier;
  status: 'active' | 'cancelled' | 'past_due' | 'owner_granted';
  billingCycle: 'monthly' | 'yearly' | 'none';
  currentPeriodStart: string;
  currentPeriodEnd?: string;
  provider?: 'stripe_scaffold' | 'owner_override' | 'none';
  externalCustomerId?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface InvoiceRecord {
  id: string;
  userId: string;
  planTier: PlanTier;
  amountUsd: number;
  currency: 'USD';
  status: 'paid' | 'open' | 'refunded' | 'void';
  description: string;
  createdAt: string;
}

export interface PaymentHistoryRecord {
  id: string;
  userId: string;
  invoiceId?: string;
  webhookEventId?: string;
  planTier: PlanTier;
  amountUsd: number;
  status: 'succeeded' | 'refunded' | 'failed';
  createdAt: string;
}

export interface SubscriptionStoreAdapter {
  getSubscription(uid: string): Promise<SubscriptionRecord | null>;
  saveSubscription(record: SubscriptionRecord): Promise<void>;
  listSubscriptions(limit: number): Promise<SubscriptionRecord[]>;
  saveInvoice(invoice: InvoiceRecord): Promise<void>;
  listInvoices(uid: string): Promise<InvoiceRecord[]>;
  listAllInvoices(limit: number): Promise<InvoiceRecord[]>;
  savePayment(payment: PaymentHistoryRecord): Promise<void>;
  listPayments(uid: string): Promise<PaymentHistoryRecord[]>;
  hasProcessedWebhook(eventId: string): Promise<boolean>;
  markWebhookProcessed(eventId: string): Promise<void>;
}

const firestoreSubscriptionStore: SubscriptionStoreAdapter = {
  async getSubscription(uid) {
    const db = await getAdminDbService();
    const snap = await db.collection('subscriptions').doc(uid).get();
    return snap.exists ? (snap.data() as SubscriptionRecord) : null;
  },
  async saveSubscription(record) {
    const db = await getAdminDbService();
    await db.collection('subscriptions').doc(record.userId).set(record, { merge: true });
    await db
      .collection('users')
      .doc(record.userId)
      .set({ planTier: record.planTier, updatedAt: new Date().toISOString() }, { merge: true });
    invalidateAccountSecurityCache(record.userId);
  },
  async listSubscriptions(limit) {
    const db = await getAdminDbService();
    const snap = await db.collection('subscriptions').limit(limit).get();
    return snap.docs.map((d) => d.data() as SubscriptionRecord);
  },
  async saveInvoice(invoice) {
    const db = await getAdminDbService();
    await db.collection('invoices').doc(invoice.id).set(invoice, { merge: true });
  },
  async listInvoices(uid) {
    const db = await getAdminDbService();
    const snap = await db.collection('invoices').where('userId', '==', uid).limit(50).get();
    return snap.docs
      .map((d) => d.data() as InvoiceRecord)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  },
  async listAllInvoices(limit) {
    const db = await getAdminDbService();
    const snap = await db.collection('invoices').limit(limit).get();
    return snap.docs
      .map((d) => d.data() as InvoiceRecord)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  },
  async savePayment(payment) {
    const db = await getAdminDbService();
    await db.collection('payment_history').doc(payment.id).set(payment, { merge: true });
  },
  async listPayments(uid) {
    const db = await getAdminDbService();
    const snap = await db.collection('payment_history').where('userId', '==', uid).limit(50).get();
    return snap.docs
      .map((d) => d.data() as PaymentHistoryRecord)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  },
  async hasProcessedWebhook(eventId) {
    const db = await getAdminDbService();
    const snap = await db.collection('ai_request_idempotency').doc(`webhook_${eventId}`).get();
    return snap.exists;
  },
  async markWebhookProcessed(eventId) {
    const db = await getAdminDbService();
    await db.collection('ai_request_idempotency').doc(`webhook_${eventId}`).set({
      uid: 'billing_webhook',
      scope: 'billing',
      idempotencyKey: eventId,
      status: 'completed',
      createdAt: new Date().toISOString(),
    });
  },
};

export function createInMemorySubscriptionStore(): SubscriptionStoreAdapter {
  const subs = new Map<string, SubscriptionRecord>();
  const invoices = new Map<string, InvoiceRecord>();
  const payments = new Map<string, PaymentHistoryRecord>();
  const webhooks = new Set<string>();
  return {
    async getSubscription(uid) {
      return subs.get(uid) || null;
    },
    async saveSubscription(record) {
      subs.set(record.userId, { ...record });
      invalidateAccountSecurityCache(record.userId);
    },
    async listSubscriptions(limit) {
      return Array.from(subs.values()).slice(0, limit);
    },
    async saveInvoice(invoice) {
      invoices.set(invoice.id, { ...invoice });
    },
    async listInvoices(uid) {
      return Array.from(invoices.values()).filter((i) => i.userId === uid);
    },
    async listAllInvoices(limit) {
      return Array.from(invoices.values()).slice(0, limit);
    },
    async savePayment(payment) {
      payments.set(payment.id, { ...payment });
    },
    async listPayments(uid) {
      return Array.from(payments.values()).filter((p) => p.userId === uid);
    },
    async hasProcessedWebhook(eventId) {
      return webhooks.has(eventId);
    },
    async markWebhookProcessed(eventId) {
      webhooks.add(eventId);
    },
  };
}

let testSubscriptionStoreOverride: SubscriptionStoreAdapter | null = null;
export function setSubscriptionStoreForTests(store: SubscriptionStoreAdapter | null): void {
  testSubscriptionStoreOverride = store;
}
export function resolveSubscriptionStore(): SubscriptionStoreAdapter {
  return testSubscriptionStoreOverride || firestoreSubscriptionStore;
}

export function isBillingEnabled(): boolean {
  return String(process.env.BILLING_ENABLED || 'false').trim().toLowerCase() === 'true';
}

export function verifyPaymentWebhookSignature(params: {
  rawPayload: string;
  signatureHeader?: string;
  secret?: string;
}): boolean {
  const secret = String(params.secret ?? process.env.PAYMENT_WEBHOOK_SECRET ?? '').trim();
  const sig = String(params.signatureHeader || '').trim();
  if (!secret || !sig) return false;

  const cleanSig = sig.startsWith('sha256=') ? sig.slice(7) : sig;
  const expected = crypto.createHmac('sha256', secret).update(params.rawPayload).digest('hex');

  const sigBuf = Buffer.from(cleanSig, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length === 0 || sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export async function processVerifiedBillingWebhook(params: {
  rawPayload: string;
  signatureHeader?: string;
  secret?: string;
}): Promise<{ ok: boolean; status: number; code?: string; error?: string; applied?: SubscriptionRecord }> {
  if (!isBillingEnabled()) {
    return {
      ok: false,
      status: 503,
      code: 'BILLING_DISABLED',
      error: 'Paid billing is currently disabled on this server (BILLING_ENABLED=false).',
    };
  }

  const valid = verifyPaymentWebhookSignature({
    rawPayload: params.rawPayload,
    signatureHeader: params.signatureHeader,
    secret: params.secret,
  });
  if (!valid) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_WEBHOOK_SIGNATURE',
      error: 'Invalid or missing webhook HMAC signature.',
    };
  }

  let event: any;
  try {
    event = JSON.parse(params.rawPayload);
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Invalid webhook payload JSON.' };
  }

  const eventId = String(event?.id || '').trim();
  const uid = String(event?.userId || event?.data?.userId || '').trim();
  const targetTierRaw = String(event?.planTier || event?.data?.planTier || 'free').trim().toLowerCase();
  const planTier: PlanTier =
    targetTierRaw === 'enterprise' ? 'enterprise' : targetTierRaw === 'pro' ? 'pro' : 'free';

  if (!eventId || !uid) {
    return { ok: false, status: 400, code: 'MISSING_FIELDS', error: 'Webhook missing event id or userId.' };
  }

  const store = resolveSubscriptionStore();
  if (await store.hasProcessedWebhook(eventId)) {
    const existing = await store.getSubscription(uid);
    return { ok: true, status: 200, applied: existing || undefined };
  }

  const nowIso = new Date().toISOString();
  const subRecord: SubscriptionRecord = {
    userId: uid,
    planTier,
    status: event?.type === 'subscription.cancelled' ? 'cancelled' : 'active',
    billingCycle: event?.billingCycle === 'yearly' ? 'yearly' : 'monthly',
    currentPeriodStart: nowIso,
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    provider: 'stripe_scaffold',
    updatedAt: nowIso,
  };
  await store.saveSubscription(subRecord);

  const amountUsd =
    subRecord.billingCycle === 'yearly'
      ? SUBSCRIPTION_PLANS[planTier].priceYearlyUsd
      : SUBSCRIPTION_PLANS[planTier].priceMonthlyUsd;

  if (amountUsd > 0 && event?.type !== 'subscription.cancelled') {
    const invoiceId = `inv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    await store.saveInvoice({
      id: invoiceId,
      userId: uid,
      planTier,
      amountUsd,
      currency: 'USD',
      status: 'paid',
      description: `${SUBSCRIPTION_PLANS[planTier].name} (${subRecord.billingCycle})`,
      createdAt: nowIso,
    });
    await store.savePayment({
      id: `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      userId: uid,
      invoiceId,
      webhookEventId: eventId,
      planTier,
      amountUsd,
      status: 'succeeded',
      createdAt: nowIso,
    });
  }

  await store.markWebhookProcessed(eventId);
  return { ok: true, status: 200, applied: subRecord };
}

export async function ownerGrantUserPlan(params: {
  targetUid: string;
  planTier: PlanTier;
  actorEmail: string;
  reason?: string;
}): Promise<SubscriptionRecord> {
  const store = resolveSubscriptionStore();
  const nowIso = new Date().toISOString();
  const record: SubscriptionRecord = {
    userId: params.targetUid,
    planTier: params.planTier,
    status: 'owner_granted',
    billingCycle: 'none',
    currentPeriodStart: nowIso,
    provider: 'owner_override',
    updatedAt: nowIso,
    updatedBy: sanitizeProviderSecretText(params.actorEmail),
  };
  await store.saveSubscription(record);
  return record;
}
