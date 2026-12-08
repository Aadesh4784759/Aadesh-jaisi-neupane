import crypto from 'crypto';
import { getAdminDbService } from './firebaseAdmin';
import { sanitizeProviderSecretText } from '../src/utils/aiProviders';

export type NotificationCategory =
  | 'quota_warning'
  | 'quota_exceeded'
  | 'security_login'
  | 'security_alert'
  | 'provider_failover'
  | 'provider_error'
  | 'image_ready'
  | 'voice_ready'
  | 'subscription_update'
  | 'billing_receipt'
  | 'study_milestone'
  | 'support_reply'
  | 'owner_announcement';

export type NotificationPriority = 'info' | 'warning' | 'critical' | 'success';

export interface NotificationItem {
  id: string;
  userId: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  message: string;
  actionTab?: string;
  dedupeKey?: string;
  read: boolean;
  createdAt: string;
  readAt?: string;
  expiresAt?: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface NotificationDeliveryReceipt {
  id: string;
  notificationId: string;
  userId: string;
  channel: 'in_app' | 'browser_push';
  status: 'delivered' | 'read' | 'dismissed';
  timestamp: string;
}

export interface NotificationStoreAdapter {
  create(item: NotificationItem): Promise<{ created: boolean; item: NotificationItem }>;
  list(uid: string, limit: number): Promise<NotificationItem[]>;
  markRead(uid: string, notificationId: string): Promise<boolean>;
  markAllRead(uid: string): Promise<number>;
  remove(uid: string, notificationId: string): Promise<boolean>;
  recordDelivery(receipt: NotificationDeliveryReceipt): Promise<void>;
}

const firestoreNotificationStore: NotificationStoreAdapter = {
  async create(item) {
    const db = await getAdminDbService();
    if (item.dedupeKey) {
      const existing = await db
        .collection('notifications')
        .where('userId', '==', item.userId)
        .where('dedupeKey', '==', item.dedupeKey)
        .limit(1)
        .get();
      if (!existing.empty) {
        return { created: false, item: existing.docs[0].data() as NotificationItem };
      }
    }
    await db.collection('notifications').doc(item.id).set(item);
    return { created: true, item };
  },

  async list(uid, limit) {
    const db = await getAdminDbService();
    const snap = await db
      .collection('notifications')
      .where('userId', '==', uid)
      .limit(Math.min(100, Math.max(1, limit)))
      .get();
    return snap.docs
      .map((d) => d.data() as NotificationItem)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  },

  async markRead(uid, notificationId) {
    const db = await getAdminDbService();
    const ref = db.collection('notifications').doc(notificationId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    const data = snap.data() as NotificationItem;
    if (data.userId !== uid) return false;
    await ref.set({ read: true, readAt: new Date().toISOString() }, { merge: true });
    return true;
  },

  async markAllRead(uid) {
    const db = await getAdminDbService();
    const snap = await db
      .collection('notifications')
      .where('userId', '==', uid)
      .where('read', '==', false)
      .limit(100)
      .get();
    if (snap.empty) return 0;
    const nowIso = new Date().toISOString();
    const batch = db.batch();
    snap.docs.forEach((d) => batch.set(d.ref, { read: true, readAt: nowIso }, { merge: true }));
    await batch.commit();
    return snap.size;
  },

  async remove(uid, notificationId) {
    const db = await getAdminDbService();
    const ref = db.collection('notifications').doc(notificationId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    const data = snap.data() as NotificationItem;
    if (data.userId !== uid) return false;
    await ref.delete();
    return true;
  },

  async recordDelivery(receipt) {
    const db = await getAdminDbService();
    await db.collection('notification_delivery').doc(receipt.id).set(receipt);
  },
};

export function createInMemoryNotificationStore(): NotificationStoreAdapter {
  const rows = new Map<string, NotificationItem>();
  const deliveries: NotificationDeliveryReceipt[] = [];
  return {
    async create(item) {
      if (item.dedupeKey) {
        for (const existing of rows.values()) {
          if (existing.userId === item.userId && existing.dedupeKey === item.dedupeKey) {
            return { created: false, item: existing };
          }
        }
      }
      rows.set(item.id, { ...item });
      return { created: true, item };
    },
    async list(uid, limit) {
      return Array.from(rows.values())
        .filter((n) => n.userId === uid)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, limit);
    },
    async markRead(uid, notificationId) {
      const n = rows.get(notificationId);
      if (!n || n.userId !== uid) return false;
      rows.set(notificationId, { ...n, read: true, readAt: new Date().toISOString() });
      return true;
    },
    async markAllRead(uid) {
      let count = 0;
      const nowIso = new Date().toISOString();
      for (const [id, n] of rows.entries()) {
        if (n.userId === uid && !n.read) {
          rows.set(id, { ...n, read: true, readAt: nowIso });
          count += 1;
        }
      }
      return count;
    },
    async remove(uid, notificationId) {
      const n = rows.get(notificationId);
      if (!n || n.userId !== uid) return false;
      rows.delete(notificationId);
      return true;
    },
    async recordDelivery(receipt) {
      deliveries.push(receipt);
    },
  };
}

let testNotificationStoreOverride: NotificationStoreAdapter | null = null;
export function setNotificationStoreForTests(store: NotificationStoreAdapter | null): void {
  testNotificationStoreOverride = store;
}
export function resolveNotificationStore(): NotificationStoreAdapter {
  return testNotificationStoreOverride || firestoreNotificationStore;
}

export async function emitNotification(params: {
  userId: string;
  category: NotificationCategory;
  priority?: NotificationPriority;
  title: string;
  message: string;
  actionTab?: string;
  dedupeKey?: string;
  metadata?: Record<string, string | number | boolean>;
}): Promise<{ created: boolean; item?: NotificationItem }> {
  const store = resolveNotificationStore();
  const id = `notif_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const item: NotificationItem = {
    id,
    userId: params.userId,
    category: params.category,
    priority: params.priority || 'info',
    title: sanitizeProviderSecretText(params.title).slice(0, 140),
    message: sanitizeProviderSecretText(params.message).slice(0, 600),
    ...(params.actionTab ? { actionTab: params.actionTab } : {}),
    ...(params.dedupeKey ? { dedupeKey: params.dedupeKey } : {}),
    ...(params.metadata ? { metadata: params.metadata } : {}),
    read: false,
    createdAt: new Date().toISOString(),
  };

  try {
    const res = await store.create(item);
    if (res.created) {
      await store
        .recordDelivery({
          id: `del_${id}`,
          notificationId: id,
          userId: params.userId,
          channel: 'in_app',
          status: 'delivered',
          timestamp: item.createdAt,
        })
        .catch(() => {});
    }
    return res;
  } catch {
    return { created: false };
  }
}

export async function broadcastNotificationToUsers(params: {
  userIds: string[];
  title: string;
  message: string;
  priority?: NotificationPriority;
  category?: NotificationCategory;
}): Promise<{ sentCount: number }> {
  let sentCount = 0;
  const uniqueUids = Array.from(new Set(params.userIds.map((u) => u.trim()).filter(Boolean))).slice(0, 500);
  for (const uid of uniqueUids) {
    const res = await emitNotification({
      userId: uid,
      category: params.category || 'owner_announcement',
      priority: params.priority || 'info',
      title: params.title,
      message: params.message,
      actionTab: 'chat',
    });
    if (res.created) sentCount += 1;
  }
  return { sentCount };
}
