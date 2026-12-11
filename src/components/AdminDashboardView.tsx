import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Users,
  MessageSquare,
  Activity,
  UserCheck,
  Ban,
  Search,
  RefreshCw,
  AlertCircle,
  Eye,
  Lock,
  Calendar,
  Cpu,
  Megaphone,
  Check,
  Server,
  HardDriveDownload,
  Zap,
  Edit3,
  Flame,
  History,
  FileText,
  Mic,
  Sparkles,
  CreditCard,
  LifeBuoy,
  Flag,
  Globe,
} from 'lucide-react';
import {
  AdminConversationSummary,
  AdminUserRecord,
  ChatMessage,
  UserProfile,
} from '../types';
import type { FailoverEventRecord } from '../utils/aiProviders';
import {
  isAdminSdkFallbackCondition,
  isValidSafePhotoUrl,
  type OwnerAuditLogRecord,
  type OwnerManagedUser,
} from '../utils/ownerAdmin';
import {
  fetchAdminAnalyticsEvents,
  fetchAdminConversationsForUser,
  fetchAdminUsersFromFirestore,
  fetchOwnerAuditLogsFromFirestore,
  fetchOwnerManagedUsersFromFirestore,
  getCurrentIdToken,
  inspectOwnerConversationMessagesInFirestore,
  isVerifiedSoleOwnerCurrentUser,
  updateAdminSettingsInFirestore,
  updateAdminUserStatusInFirestore,
} from '../utils/firebase';
import { OWNER_ADMIN_EMAIL } from '../utils/storage';
import { buildApiUrl } from '../utils/apiConfig';
import { AdminAnalyticsChart } from './AdminAnalyticsChart';
import { FailoverActivityTab } from './FailoverActivityTab';
import { OwnerControlPanel, OwnerControlSection } from './OwnerControlPanel';
import { OwnerOperationsTabs, OwnerOpsTabKind } from './OwnerOperationsTabs';
import { SecureBackupCenter } from './SecureBackupCenter';
import { SecureRestoreCenter } from './SecureRestoreCenter';
import { GoogleSearchSimulator } from './GoogleSearchSimulator';
import { BrandHealthSeoMonitor } from './BrandHealthSeoMonitor';

interface AdminDashboardViewProps {
  currentUser: UserProfile;
  onOpenAuth: () => void;
}

interface ServerErrorRecord {
  timestamp: string;
  route: string;
  message: string;
}

interface ServerStatusPayload {
  aiConfigured: boolean;
  primaryModel: string;
  fallbackModels: string[];
  supportedLanguagesCount: number;
  uptimeSeconds: number;
  nodeEnv?: string;
  totalApiRequests?: number;
  failedApiRequests?: number;
  recentErrors?: ServerErrorRecord[];
}

interface CloudflareOwnerDiagResult {
  ok: boolean;
  provider: 'cloudflare';
  configured?: {
    accountIdConfigured: boolean;
    apiTokenConfigured: boolean;
    enabled: boolean;
    allowPaid: boolean;
  };
  authVerified: boolean;
  catalogVerified: boolean;
  capabilityVerified: boolean;
  generationVerified: boolean;
  modelUsed: string;
  compatibleModelsCount: number;
  totalCatalogCount: number;
  dailyUsage?: {
    dateUtc: string;
    used: number;
    limit: number;
    remaining: number;
  };
  latencyMs: number;
  latencyBreakdown?: {
    catalogDiscoveryMs: number;
    catalogCacheHit: boolean;
    inferenceMs: number;
    totalMs: number;
    lastMeasuredAt: string;
  };
  replyPreview?: string;
  checks?: Array<{ step: string; ok: boolean; detail: string }>;
  code?: string;
  error?: string;
  message?: string;
}

type AdminTabId =
  | 'overview'
  | 'directory'
  | 'editor'
  | 'streaks'
  | 'messages'
  | 'timeline'
  | 'audit'
  | 'voiceHistory'
  | 'imageLogs'
  | 'usageBilling'
  | 'support'
  | 'flagsBroadcast'
  | 'failover'
  | 'brandSeo'
  | 'backup';

const OWNER_TABS: Array<{ id: AdminTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'directory', label: 'Registered Users', icon: Users },
  { id: 'editor', label: 'User Profile Editor', icon: Edit3 },
  { id: 'streaks', label: 'Streak Manager', icon: Flame },
  { id: 'messages', label: 'Conversation Inspection', icon: MessageSquare },
  { id: 'timeline', label: 'User Timeline', icon: History },
  { id: 'audit', label: 'Security & Audit Logs', icon: FileText },
  { id: 'voiceHistory', label: 'Voice History', icon: Mic },
  { id: 'imageLogs', label: 'Image Generation Logs', icon: Sparkles },
  { id: 'usageBilling', label: 'Usage & Billing', icon: CreditCard },
  { id: 'support', label: 'Support Appeals', icon: LifeBuoy },
  { id: 'flagsBroadcast', label: 'Flags & Broadcast', icon: Flag },
  { id: 'failover', label: 'Failover Activity', icon: Zap },
  { id: 'brandSeo', label: 'Brand & SEO', icon: Globe },
  { id: 'backup', label: 'Backup & Restore', icon: HardDriveDownload },
];

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  currentUser,
  onOpenAuth,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTabId>('overview');
  const [verifying, setVerifying] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerStatusPayload | null>(null);
  const [failoverEvents, setFailoverEvents] = useState<FailoverEventRecord[]>([]);
  const [refreshingFailover, setRefreshingFailover] = useState(false);

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [ownerUsers, setOwnerUsers] = useState<OwnerManagedUser[]>([]);
  const [ownerAuditLogs, setOwnerAuditLogs] = useState<OwnerAuditLogRecord[]>([]);
  const [ownerSelectedUid, setOwnerSelectedUid] = useState<string | null>(null);
  const [ownerControlLoading, setOwnerControlLoading] = useState(false);
  const [ownerSdkError, setOwnerSdkError] = useState<{ code?: string; message: string } | null>(null);
  const [ownerFallbackNotice, setOwnerFallbackNotice] = useState<string | null>(null);
  const [analyticsEvents, setAnalyticsEvents] = useState<
    Array<{ id: string; userId: string; eventType: string; language?: string; dateKey: string; timestamp: string }>
  >([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedUser, setSelectedUser] = useState<AdminUserRecord | null>(null);
  const [userConversations, setUserConversations] = useState<AdminConversationSummary[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string>('');
  const [selectedConvMessages, setSelectedConvMessages] = useState<ChatMessage[]>([]);
  const [selectedConvTitle, setSelectedConvTitle] = useState<string>('');
  const [auditReason, setAuditReason] = useState<string>('Support assistance review');
  const [auditConsentConfirmed, setAuditConsentConfirmed] = useState<boolean>(false);
  const [convHasMore, setConvHasMore] = useState<boolean>(false);
  const [convNextCursor, setConvNextCursor] = useState<string | null>(null);
  const [convTotalCount, setConvTotalCount] = useState<number>(0);
  const [convInspectError, setConvInspectError] = useState<string | null>(null);
  const [loadingMoreConv, setLoadingMoreConv] = useState<boolean>(false);
  const [loadingSubData, setLoadingSubData] = useState(false);

  const [announcement, setAnnouncement] = useState('');
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);

  const [cfDiagModelInput, setCfDiagModelInput] = useState('');
  const [cfDiagLoading, setCfDiagLoading] = useState(false);
  const [cfDiagResult, setCfDiagResult] = useState<CloudflareOwnerDiagResult | null>(null);

  const loadOwnerFromClientFallback = async () => {
    const [loadedUsers, loadedLogs] = await Promise.all([
      fetchOwnerManagedUsersFromFirestore(),
      fetchOwnerAuditLogsFromFirestore({ limitCount: 100 }),
    ]);
    setOwnerUsers(loadedUsers);
    if (loadedUsers.length > 0) {
      setOwnerSelectedUid((prev) =>
        prev && loadedUsers.some((u) => u.uid === prev) ? prev : loadedUsers[0].uid
      );
    }
    setOwnerAuditLogs(loadedLogs);
    setOwnerSdkError(null);
    setOwnerFallbackNotice(
      'Operating via Verified Owner Firestore SDK mode (server-side Firebase Admin IAM roles are not granted on this project, so Firebase Auth-only lastLoginAt timestamps are omitted while all Firestore profiles, edits, streaks, conversations, images, voice history, timeline, and audit logs remain live).'
    );
  };

  const loadOwnerAdminSdkData = async (idTokenOverride?: string) => {
    setOwnerControlLoading(true);
    setOwnerSdkError(null);
    setOwnerFallbackNotice(null);
    try {
      const idToken = idTokenOverride || (await getCurrentIdToken());
      if (!idToken) return;

      const [usersRes, logsRes] = await Promise.all([
        fetch(buildApiUrl('/api/admin/owner/users'), {
          headers: { Authorization: `Bearer ${idToken}` },
        }),
        fetch(buildApiUrl('/api/admin/owner/audit-logs'), {
          headers: { Authorization: `Bearer ${idToken}` },
        }),
      ]);

      const usersData = await usersRes.json().catch(() => ({}));
      if (!usersRes.ok || !usersData.ok) {
        if (
          isAdminSdkFallbackCondition(usersRes.status, usersData.code, usersData.error) &&
          isVerifiedSoleOwnerCurrentUser()
        ) {
          await loadOwnerFromClientFallback();
          return;
        }
        setOwnerSdkError({
          code: usersData.code,
          message: usersData.error || 'Failed to load Firebase Admin directory.',
        });
        return;
      }

      const loadedUsers: OwnerManagedUser[] = Array.isArray(usersData.users) ? usersData.users : [];
      setOwnerUsers(loadedUsers);
      if (loadedUsers.length > 0) {
        setOwnerSelectedUid((prev) =>
          prev && loadedUsers.some((u) => u.uid === prev) ? prev : loadedUsers[0].uid
        );
      }

      if (logsRes.ok) {
        const logsData = await logsRes.json();
        if (Array.isArray(logsData.logs)) {
          setOwnerAuditLogs(logsData.logs);
        }
      }
    } catch (err: any) {
      if (isVerifiedSoleOwnerCurrentUser()) {
        try {
          await loadOwnerFromClientFallback();
          return;
        } catch (fallbackErr: any) {
          setOwnerSdkError({
            message: fallbackErr?.message || err?.message || 'Unable to load Owner directory.',
          });
          return;
        }
      }
      setOwnerSdkError({
        message: err?.message || 'Unable to reach Firebase Admin Owner API.',
      });
    } finally {
      setOwnerControlLoading(false);
    }
  };

  const loadOwnerDashboard = async () => {
    setVerifying(true);
    setAuthError(null);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) {
        setAuthorized(false);
        setAuthError('Sign in with your verified owner Google account to access the Admin Dashboard.');
        setVerifying(false);
        return;
      }

      const res = await fetch(buildApiUrl('/api/admin/overview'), {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();

      if (!res.ok || !data.authorized) {
        setAuthorized(false);
        setAuthError(data.error || 'Access denied: Owner privileges required.');
        setVerifying(false);
        return;
      }

      setAuthorized(true);
      setServerStatus(data.serverStatus || null);
      setFailoverEvents(Array.isArray(data.failoverEvents) ? data.failoverEvents : []);

      const [userList, events] = await Promise.all([
        fetchAdminUsersFromFirestore(),
        fetchAdminAnalyticsEvents(),
      ]);
      setUsers(userList);
      setAnalyticsEvents(events);
      void loadOwnerAdminSdkData(idToken);
    } catch (err: any) {
      setAuthorized(false);
      setAuthError(err?.message || 'Failed to verify owner authorization.');
    } finally {
      setVerifying(false);
    }
  };

  const refreshFailoverEvents = async () => {
    setRefreshingFailover(true);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) return;
      const res = await fetch(buildApiUrl('/api/admin/failover-events'), {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.events)) {
          setFailoverEvents(data.events);
        }
      }
    } catch {
      // keep existing state cleanly
    } finally {
      setRefreshingFailover(false);
    }
  };

  const handleRunCloudflareDiagnostic = async () => {
    setCfDiagLoading(true);
    try {
      const idToken = await getCurrentIdToken();
      if (!idToken) {
        setCfDiagResult({
          ok: false,
          provider: 'cloudflare',
          authVerified: false,
          catalogVerified: false,
          capabilityVerified: false,
          generationVerified: false,
          modelUsed: '',
          compatibleModelsCount: 0,
          totalCatalogCount: 0,
          latencyMs: 0,
          error: 'Owner authentication token required.',
        });
        return;
      }

      const res = await fetch(buildApiUrl('/api/admin/owner/cloudflare/test'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...(cfDiagModelInput.trim() ? { model: cfDiagModelInput.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      setCfDiagResult({
        ok: Boolean(res.ok && data?.ok),
        provider: 'cloudflare',
        configured: data?.configured,
        authVerified: Boolean(data?.authVerified),
        catalogVerified: Boolean(data?.catalogVerified),
        capabilityVerified: Boolean(data?.capabilityVerified),
        generationVerified: Boolean(data?.generationVerified),
        modelUsed: String(data?.modelUsed || ''),
        compatibleModelsCount: Number(data?.compatibleModelsCount || 0),
        totalCatalogCount: Number(data?.totalCatalogCount || 0),
        dailyUsage: data?.dailyUsage,
        latencyMs: Number(data?.latencyMs || 0),
        latencyBreakdown: data?.latencyBreakdown,
        replyPreview: typeof data?.replyPreview === 'string' ? data.replyPreview : undefined,
        checks: Array.isArray(data?.checks) ? data.checks : undefined,
        code: data?.code,
        error: data?.error,
        message: data?.message,
      });
    } catch (err: any) {
      setCfDiagResult({
        ok: false,
        provider: 'cloudflare',
        authVerified: false,
        catalogVerified: false,
        capabilityVerified: false,
        generationVerified: false,
        modelUsed: '',
        compatibleModelsCount: 0,
        totalCatalogCount: 0,
        latencyMs: 0,
        error: err?.message || 'Unable to run Cloudflare diagnostic.',
      });
    } finally {
      setCfDiagLoading(false);
    }
  };

  useEffect(() => {
    loadOwnerDashboard();
  }, [currentUser.id, currentUser.email, currentUser.isLoggedIn]);

  const handleSelectUserForAudit = async (userRecord: AdminUserRecord) => {
    setSelectedUser(userRecord);
    setSelectedConvId('');
    setSelectedConvMessages([]);
    setSelectedConvTitle('');
    setConvHasMore(false);
    setConvNextCursor(null);
    setConvTotalCount(0);
    setConvInspectError(null);
    setLoadingSubData(true);
    try {
      const convs = await fetchAdminConversationsForUser(
        userRecord.userId,
        userRecord.displayName,
        userRecord.email
      );
      setUserConversations(convs);
    } catch (err: any) {
      setAuthError(err?.message || 'Could not load user conversations.');
    } finally {
      setLoadingSubData(false);
    }
  };

  const handleInspectConversation = async (conv: AdminConversationSummary, cursor?: string) => {
    if (!auditConsentConfirmed || auditReason.trim().length < 3) {
      setConvInspectError('Confirm user support inspection and provide an audit reason (min 3 characters).');
      return;
    }

    setSelectedConvId(conv.id);
    setSelectedConvTitle(conv.title);
    setConvInspectError(null);
    if (cursor) {
      setLoadingMoreConv(true);
    } else {
      setLoadingSubData(true);
    }

    try {
      const token = await getCurrentIdToken();
      if (!token) {
        throw new Error('Owner authentication token unavailable.');
      }

      const params = new URLSearchParams({
        reason: auditReason.trim(),
        consentConfirmed: 'true',
        limit: '100',
      });
      if (cursor) {
        params.set('cursor', cursor);
      }

      const res = await fetch(
        buildApiUrl(
          `/api/admin/owner/users/${encodeURIComponent(conv.userId)}/conversations/${encodeURIComponent(
            conv.id
          )}/messages?${params.toString()}`
        ),
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      let data: any = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        if (
          isAdminSdkFallbackCondition(res.status, data.code, data.error) &&
          isVerifiedSoleOwnerCurrentUser()
        ) {
          data = await inspectOwnerConversationMessagesInFirestore({
            targetUid: conv.userId,
            conversationId: conv.id,
            reason: auditReason.trim(),
            consentConfirmed: true,
            limitCount: 100,
            cursorTimestamp: cursor,
          });
        } else {
          throw new Error(data.error || 'Could not load audited conversation messages.');
        }
      }

      const mapped: ChatMessage[] = Array.isArray(data.messages)
        ? data.messages.map((d: any) => ({
            id: String(d.id || ''),
            requestId: typeof d.requestId === 'string' ? d.requestId : undefined,
            role: d.role === 'user' ? 'user' : d.role === 'participant' ? 'participant' : 'model',
            content: typeof d.content === 'string' ? d.content : '',
            provider: d.provider,
            modelUsed: d.modelUsed,
            imageUrl: d.imageUrl,
            videoUrl: d.videoUrl,
            attachmentName: d.attachmentName,
            isVoiceInput: Boolean(d.isVoice),
            voiceStatus: d.voiceStatus,
            isError: Boolean(d.isError || d.status === 'failed' || d.status === 'interrupted'),
            errorMessage: typeof d.errorMessage === 'string' ? d.errorMessage : undefined,
            failureReason: typeof d.failureReason === 'string' ? d.failureReason : undefined,
            status: d.status,
            syncStatus: d.syncStatus,
            persistenceStatus: d.persistenceStatus,
            persistenceError: typeof d.persistenceError === 'string' ? d.persistenceError : undefined,
            partialRecovered: typeof d.partialRecovered === 'boolean' ? d.partialRecovered : undefined,
            latencyMs: typeof d.latencyMs === 'number' ? d.latencyMs : undefined,
            failoverOccurred: Boolean(d.failoverOccurred),
            fallbackFromProvider: d.fallbackFromProvider,
            fallbackFromModel: typeof d.fallbackFromModel === 'string' ? d.fallbackFromModel : undefined,
            isGeneratedImage: Boolean(d.isGeneratedImage),
            imagePrompt: typeof d.imagePrompt === 'string' ? d.imagePrompt : undefined,
            imageAspectRatio: typeof d.imageAspectRatio === 'string' ? d.imageAspectRatio : undefined,
            imageStyle: typeof d.imageStyle === 'string' ? d.imageStyle : undefined,
            timestamp: d.timestamp ? new Date(d.timestamp).getTime() : 0,
          }))
        : [];

      setSelectedConvMessages((prev) => {
        if (!cursor) return mapped;
        const merged = new Map<string, ChatMessage>();
        for (const m of prev) merged.set(m.id, m);
        for (const m of mapped) merged.set(m.id, m);
        return Array.from(merged.values()).sort((a, b) => a.timestamp - b.timestamp);
      });
      setConvHasMore(Boolean(data.hasMore));
      setConvNextCursor(typeof data.nextCursor === 'string' ? data.nextCursor : null);
      setConvTotalCount(
        typeof data.totalCount === 'number' ? data.totalCount : mapped.length
      );
      if (data.auditLog) {
        setOwnerAuditLogs((prev) => [data.auditLog, ...prev].slice(0, 100));
      }
    } catch (err: any) {
      setConvInspectError(err?.message || 'Could not load audited messages.');
    } finally {
      setLoadingSubData(false);
      setLoadingMoreConv(false);
    }
  };

  const handleToggleUserStatus = async (userRecord: AdminUserRecord) => {
    const nextStatus = userRecord.status === 'suspended' ? 'active' : 'suspended';
    try {
      await updateAdminUserStatusInFirestore(userRecord.userId, nextStatus);
      setUsers((prev) =>
        prev.map((u) => (u.userId === userRecord.userId ? { ...u, status: nextStatus } : u))
      );
      if (selectedUser?.userId === userRecord.userId) {
        setSelectedUser({ ...userRecord, status: nextStatus });
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Failed to update account status.');
    }
  };

  const handleSaveGlobalBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAnnouncement(true);
    try {
      await updateAdminSettingsInFirestore({
        platformName: 'Aadesh AI Global Hub',
        maintenanceMode,
        announcement: announcement.trim(),
      });
      setSaveToast('Platform announcement updated across live sessions.');
      setTimeout(() => setSaveToast(null), 3000);
    } catch (err: any) {
      setAuthError(err?.message || 'Failed to save platform settings.');
    } finally {
      setSavingAnnouncement(false);
    }
  };

  if (verifying) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center space-y-3">
        <RefreshCw className="w-8 h-8 text-sky-400 animate-spin mx-auto" />
        <p className="text-sm text-gray-300 font-semibold">
          Verifying server-side owner credentials...
        </p>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 pb-32">
        <div className="v2-neu-card rounded-3xl p-6 sm:p-8 border border-rose-500/40 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-rose-950/60 border border-rose-500/40 flex items-center justify-center mx-auto text-rose-400">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-white">Owner-Only Admin Dashboard</h2>
          <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
            {authError || `Restricted exclusively to verified platform owner (${OWNER_ADMIN_EMAIL}).`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              onClick={onOpenAuth}
              className="electric-purple-btn px-5 py-2.5 rounded-xl text-xs font-bold text-white cursor-pointer"
            >
              Sign In as Owner
            </button>
            <button
              onClick={loadOwnerDashboard}
              className="px-4 py-2.5 rounded-xl v2-neu-inset border border-white/10 text-xs font-semibold text-gray-300 hover:text-white cursor-pointer"
            >
              Re-verify Session
            </button>
          </div>
        </div>
      </div>
    );
  }

  const totalUsers = users.length;
  const activeUsers = users.filter((u) => u.status !== 'suspended').length;
  const totalConversations = users.reduce((sum, u) => sum + (u.conversationCount || 0), 0);
  const totalMessages = users.reduce((sum, u) => sum + (u.messageCount || 0), 0) + analyticsEvents.length;

  const dailyMap: Record<string, number> = {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    dailyMap[d.toISOString().slice(0, 10)] = 0;
  }
  users.forEach((u) => {
    const key = String(u.createdAt || '').slice(0, 10);
    if (dailyMap[key] !== undefined) {
      dailyMap[key] += 1;
    }
  });
  const dailyRegEntries = Object.entries(dailyMap);
  const maxDailyReg = Math.max(1, ...dailyRegEntries.map(([, v]) => v));

  const filteredUsers = users.filter(
    (u) =>
      u.displayName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (u.email && u.email.toLowerCase().includes(searchTerm.toLowerCase())) ||
      u.userId.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const uptimeMins = serverStatus?.uptimeSeconds
    ? `${Math.floor(serverStatus.uptimeSeconds / 60)}m ${serverStatus.uptimeSeconds % 60}s`
    : '0m';

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 py-4 space-y-6 pb-32 md:pb-12 w-full">
      {/* Header Banner */}
      <div className="v2-neu-card rounded-3xl p-4 sm:p-6 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-950/70 border border-amber-500/40 text-amber-300 text-xs font-bold mb-1">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
            <span>Verified Owner Admin Control · {OWNER_ADMIN_EMAIL}</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-white">Platform Admin &amp; Telemetry Console</h2>
          <p className="text-xs text-purple-200/75">
            Real-time Firestore accounts, daily registrations, usage metrics, and live Express API telemetry.
          </p>
        </div>

        <button
          onClick={loadOwnerDashboard}
          className="electric-purple-btn px-4 py-2.5 rounded-xl text-white text-xs font-bold flex items-center gap-2 cursor-pointer self-start sm:self-center"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Live Data</span>
        </button>
      </div>

      {authError && (
        <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{authError}</span>
        </div>
      )}

      {saveToast && (
        <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{saveToast}</span>
        </div>
      )}

      {/* Admin Dashboard Tabs */}
      <div
        role="tablist"
        aria-label="Admin Dashboard Sections"
        className="flex items-center gap-2 overflow-x-auto pb-1"
      >
        {OWNER_TABS.map((tab) => {
          const Icon = tab.icon;
          const badgeCount =
            tab.id === 'directory'
              ? ownerUsers.length || users.length
              : tab.id === 'audit'
              ? ownerAuditLogs.length
              : tab.id === 'failover'
              ? failoverEvents.length
              : null;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'electric-purple-btn text-white border-purple-400/50'
                  : 'v2-neu-inset border-white/10 text-gray-300 hover:text-white hover:border-purple-400/35'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {badgeCount !== null && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/30 tabular-nums">
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {(activeTab === 'directory' ||
        activeTab === 'editor' ||
        activeTab === 'streaks' ||
        activeTab === 'messages' ||
        activeTab === 'timeline' ||
        activeTab === 'audit' ||
        activeTab === 'voiceHistory' ||
        activeTab === 'imageLogs') && (
        <OwnerControlPanel
          section={activeTab as OwnerControlSection}
          users={ownerUsers}
          auditLogs={ownerAuditLogs}
          loading={ownerControlLoading}
          adminSdkError={ownerSdkError}
          clientFallbackNotice={ownerFallbackNotice}
          selectedUid={ownerSelectedUid}
          ownerTimezone={currentUser.timezone}
          onSelectUid={(uid) => setOwnerSelectedUid(uid)}
          onSwitchSection={(nextSec, uid) => {
            if (uid) setOwnerSelectedUid(uid);
            setActiveTab(nextSec);
          }}
          onRefreshAll={() => loadOwnerAdminSdkData()}
          onUserUpdated={(updatedUser, newLog) => {
            setOwnerUsers((prev) =>
              prev.map((u) => (u.uid === updatedUser.uid ? updatedUser : u))
            );
            setUsers((prev) =>
              prev.map((u) =>
                u.userId === updatedUser.uid
                  ? {
                      ...u,
                      displayName: updatedUser.displayName,
                      username: updatedUser.username,
                      photoURL: updatedUser.photoURL,
                      status: updatedUser.status,
                    }
                  : u
              )
            );
            if (newLog) {
              setOwnerAuditLogs((prev) => [newLog, ...prev]);
            }
          }}
          onAuditLogAdded={(newLog) => {
            setOwnerAuditLogs((prev) => [newLog, ...prev]);
          }}
        />
      )}

      {(activeTab === 'usageBilling' ||
        activeTab === 'support' ||
        activeTab === 'flagsBroadcast') && (
        <OwnerOperationsTabs
          tab={activeTab as OwnerOpsTabKind}
          users={ownerUsers}
          onActionCompleted={(msg) => {
            setSaveToast(msg);
            void loadOwnerAdminSdkData();
          }}
        />
      )}

      {activeTab === 'failover' && (
        <FailoverActivityTab
          events={failoverEvents}
          userTimezone={currentUser.timezone}
          onRefresh={refreshFailoverEvents}
          isRefreshing={refreshingFailover}
        />
      )}

      {activeTab === 'brandSeo' && (
        <div className="space-y-6">
          <BrandHealthSeoMonitor currentUser={currentUser} isOwnerAdmin={true} />
          <div className="v2-neu-card rounded-3xl p-4 sm:p-6 border border-purple-500/30">
            <GoogleSearchSimulator />
          </div>
        </div>
      )}

      {activeTab === 'backup' && (
        <div className="space-y-6">
          <SecureBackupCenter userEmail={currentUser.email || OWNER_ADMIN_EMAIL} />
          <SecureRestoreCenter userEmail={currentUser.email || OWNER_ADMIN_EMAIL} />
        </div>
      )}

      {activeTab === 'overview' && (
        <>
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
        <div className="v2-neu-card rounded-2xl p-4 sm:p-5 border border-purple-500/30 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-purple-200/75">
            <span>Total Registered Users</span>
            <Users className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-white tabular-nums">{totalUsers}</div>
          <div className="text-[11px] text-purple-300">Firestore authenticated profiles</div>
        </div>

        <div className="v2-neu-card rounded-2xl p-4 sm:p-5 border border-emerald-500/30 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-purple-200/75">
            <span>Active Users</span>
            <UserCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-white tabular-nums">{activeUsers}</div>
          <div className="text-[11px] text-emerald-300 tabular-nums">
            {totalUsers > 0 ? `${Math.round((activeUsers / totalUsers) * 100)}% active standing` : 'Ready'}
          </div>
        </div>

        <div className="v2-neu-card rounded-2xl p-4 sm:p-5 border border-sky-500/30 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-purple-200/75">
            <span>Conversations Tracked</span>
            <MessageSquare className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-white tabular-nums">{totalConversations}</div>
          <div className="text-[11px] text-sky-300 tabular-nums">{totalMessages} total messages &amp; events</div>
        </div>

        <div className="v2-neu-card rounded-2xl p-4 sm:p-5 border border-amber-500/30 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-purple-200/75">
            <span>Gemini Engine Status</span>
            <Cpu className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-lg sm:text-xl font-black text-white truncate">
            {serverStatus?.primaryModel || 'gemini-4-hydrogen'}
          </div>
          <div className="text-[11px] text-amber-300">
            {serverStatus?.aiConfigured ? 'API Ready' : 'Key Missing'} · {serverStatus?.supportedLanguagesCount || 19} languages
          </div>
        </div>
      </div>

      {/* Server Telemetry & Error Monitor */}
      <div className="v2-neu-card rounded-3xl p-5 border border-sky-400/30 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Server className="w-4 h-4 text-sky-400" />
            <span>Runtime Server Telemetry &amp; Error Monitor</span>
          </h3>
          <span className="text-[11px] text-sky-300 font-semibold tabular-nums">
            Env: {serverStatus?.nodeEnv || 'development'} · Uptime: {uptimeMins}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl v2-neu-inset border border-white/10 space-y-1">
            <div className="text-purple-300/75">Total API Requests</div>
            <div className="text-xl font-black text-white tabular-nums">
              {serverStatus?.totalApiRequests ?? 0}
            </div>
          </div>
          <div className="p-3.5 rounded-2xl v2-neu-inset border border-white/10 space-y-1">
            <div className="text-purple-300/75">Failed API Responses</div>
            <div
              className={`text-xl font-black tabular-nums ${
                (serverStatus?.failedApiRequests ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {serverStatus?.failedApiRequests ?? 0}
            </div>
          </div>
          <div className="p-3.5 rounded-2xl v2-neu-inset border border-white/10 space-y-1">
            <div className="text-purple-300/75">Fallback Models</div>
            <div className="text-xs font-bold text-white truncate">
              {serverStatus?.fallbackModels?.join(', ') || 'gemini-2.5-flash'}
            </div>
          </div>
        </div>

        {serverStatus?.recentErrors && serverStatus.recentErrors.length > 0 ? (
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {serverStatus.recentErrors.map((errItem, idx) => (
              <div
                key={`${errItem.timestamp}-${idx}`}
                className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <span className="font-mono font-bold text-rose-300 mr-2">{errItem.route}</span>
                  <span className="text-rose-100 break-words">{errItem.message}</span>
                </div>
                <span className="text-[10px] text-rose-300/75 shrink-0 tabular-nums">
                  {new Date(errItem.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-3 rounded-xl v2-neu-inset text-xs text-emerald-300 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>Zero server errors logged during current uptime.</span>
          </div>
        )}
      </div>

      {/* Owner-Only Cloudflare Workers AI Diagnostic Card */}
      <div className="v2-neu-card rounded-3xl p-5 border border-orange-500/35 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-orange-400" />
              <span>Owner-Only Cloudflare Workers AI Diagnostic</span>
            </h3>
            <p className="text-[11px] text-purple-200/75 mt-0.5">
              Verifies server credentials, live catalog authentication, model capability checks, daily ceiling, and lightweight text generation without exposing any secrets.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={cfDiagModelInput}
              onChange={(e) => setCfDiagModelInput(e.target.value)}
              placeholder="Optional @cf/... model ID"
              aria-label="Optional Cloudflare model ID"
              className="v2-neu-inset border border-white/10 focus:border-orange-400 rounded-xl px-3 py-1.5 text-xs font-mono text-white outline-none w-full sm:w-56"
            />
            <button
              type="button"
              onClick={() => void handleRunCloudflareDiagnostic()}
              disabled={cfDiagLoading}
              className="electric-purple-btn px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${cfDiagLoading ? 'animate-spin' : ''}`} />
              <span>{cfDiagLoading ? 'Testing Cloudflare...' : 'Test Cloudflare Connection'}</span>
            </button>
          </div>
        </div>

        {cfDiagResult && (
          <div className="space-y-3 text-xs">
            <div
              className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                cfDiagResult.ok
                  ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
              }`}
            >
              <span className="font-bold">
                {cfDiagResult.message || cfDiagResult.error || (cfDiagResult.ok ? 'Cloudflare verified.' : 'Cloudflare diagnostic failed.')}
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                {cfDiagResult.latencyBreakdown
                  ? `Inference ${cfDiagResult.latencyBreakdown.inferenceMs} ms · Catalog ${cfDiagResult.latencyBreakdown.catalogDiscoveryMs} ms (${cfDiagResult.latencyBreakdown.catalogCacheHit ? 'cached' : 'fresh'}) · Total ${cfDiagResult.latencyBreakdown.totalMs} ms`
                  : cfDiagResult.latencyMs > 0
                  ? `${cfDiagResult.latencyMs} ms`
                  : '—'}
                {cfDiagResult.dailyUsage
                  ? ` · Daily usage: ${cfDiagResult.dailyUsage.used}/${cfDiagResult.dailyUsage.limit}`
                  : ''}
                {cfDiagResult.latencyBreakdown?.lastMeasuredAt
                  ? ` · Tested ${new Date(cfDiagResult.latencyBreakdown.lastMeasuredAt).toLocaleTimeString()}`
                  : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-xl v2-neu-inset border border-white/10">
                <div className="text-[10px] text-purple-200/70">Credentials</div>
                <div className={`font-bold ${cfDiagResult.configured?.accountIdConfigured && cfDiagResult.configured?.apiTokenConfigured ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {cfDiagResult.configured?.accountIdConfigured && cfDiagResult.configured?.apiTokenConfigured ? 'Configured' : 'Missing'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl v2-neu-inset border border-white/10">
                <div className="text-[10px] text-purple-200/70">Auth &amp; Catalog</div>
                <div className={`font-bold ${cfDiagResult.authVerified && cfDiagResult.catalogVerified ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {cfDiagResult.authVerified ? `Verified (${cfDiagResult.compatibleModelsCount})` : 'Failed'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl v2-neu-inset border border-white/10">
                <div className="text-[10px] text-purple-200/70">Capability Check</div>
                <div className={`font-bold ${cfDiagResult.capabilityVerified ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {cfDiagResult.capabilityVerified ? 'Compatible' : 'Not Verified'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl v2-neu-inset border border-white/10">
                <div className="text-[10px] text-purple-200/70">Text Generation</div>
                <div className={`font-bold ${cfDiagResult.generationVerified ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {cfDiagResult.generationVerified ? (cfDiagResult.modelUsed || 'Verified') : 'Failed'}
                </div>
              </div>
            </div>

            {cfDiagResult.checks && cfDiagResult.checks.length > 0 && (
              <ul className="space-y-1.5">
                {cfDiagResult.checks.map((chk, i) => (
                  <li
                    key={`${chk.step}-${i}`}
                    className="p-2 rounded-xl v2-neu-inset border border-white/10 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-mono text-purple-200">{chk.step}</span>
                    <span className="flex-1 text-gray-200 truncate">{chk.detail}</span>
                    <span className={`font-bold shrink-0 ${chk.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {chk.ok ? 'PASS' : 'FAIL'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* 30-Day DAU & AI Request Volume Recharts Component */}
      <AdminAnalyticsChart
        users={users}
        analyticsEvents={analyticsEvents}
        totalApiRequests={serverStatus?.totalApiRequests || 0}
      />

      {/* Daily Registrations + Owner Broadcast Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-purple-400" />
              <span>Daily User Registrations (7 Days)</span>
            </h3>
            <span className="text-xs text-purple-200/70">Firestore Timeline</span>
          </div>

          <div className="h-36 flex items-end justify-between gap-1 sm:gap-2 pt-4">
            {dailyRegEntries.map(([dateKey, count]) => {
              const pct = Math.max(10, Math.round((count / maxDailyReg) * 100));
              return (
                <div key={dateKey} className="flex-1 min-w-0 flex flex-col items-center gap-1.5 h-full justify-end">
                  <span className="text-[10px] font-bold text-sky-300 tabular-nums">{count}</span>
                  <div
                    style={{ height: `${pct}%` }}
                    className="w-full max-w-[36px] rounded-t-lg bg-gradient-to-t from-sky-500 to-purple-500"
                  />
                  <span className="text-[10px] text-purple-200/70 tabular-nums">{dateKey.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </div>

        <form
          onSubmit={handleSaveGlobalBanner}
          className="v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-amber-400" />
              <span>Global Announcement &amp; Controls</span>
            </h3>
            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={maintenanceMode}
                onChange={(e) => setMaintenanceMode(e.target.checked)}
                className="accent-sky-400"
              />
              <span>Maintenance Notice</span>
            </label>
          </div>

          <textarea
            rows={3}
            value={announcement}
            onChange={(e) => setAnnouncement(e.target.value)}
            placeholder="Optional notice banner shown to active platform visitors..."
            className="w-full v2-neu-inset border border-white/10 focus:border-sky-400 rounded-xl p-3 text-xs text-white outline-none resize-none"
          />

          <button
            type="submit"
            disabled={savingAnnouncement}
            className="electric-purple-btn px-4 py-2.5 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50"
          >
            {savingAnnouncement ? 'Publishing...' : 'Publish Platform Notice'}
          </button>
        </form>
      </div>

      {/* User Management & Authorized Conversation Audit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-400" />
              <span>Registered Accounts ({filteredUsers.length})</span>
            </h3>

            <div className="relative w-full sm:w-60">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search name, email, UID..."
                className="w-full v2-neu-inset border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>
          </div>

          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="text-purple-200/75 border-b border-white/10">
                <tr>
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 pr-3">Registered</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredUsers.map((u) => (
                  <tr
                    key={u.userId}
                    className={`hover:bg-white/5 ${
                      selectedUser?.userId === u.userId ? 'bg-sky-500/10' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2.5">
                        {u.photoURL && isValidSafePhotoUrl(u.photoURL) ? (
                          <img src={u.photoURL} alt={u.displayName} className="w-7 h-7 rounded-full object-cover" />
                        ) : (
                          <div className="w-7 h-7 rounded-full bg-purple-900/70 flex items-center justify-center text-white font-bold">
                            {u.displayName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-white truncate max-w-[140px]">{u.displayName}</div>
                          <div className="text-[10px] text-gray-400 truncate max-w-[160px]">
                            {u.email || u.userId}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-gray-400 whitespace-nowrap tabular-nums">
                      {new Date(u.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          u.status === 'suspended'
                            ? 'bg-rose-950/70 text-rose-300 border border-rose-500/40'
                            : 'bg-emerald-950/70 text-emerald-300 border border-emerald-500/40'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => handleSelectUserForAudit(u)}
                        className="px-2 py-1 rounded-lg v2-neu-inset hover:border-sky-400/40 border border-white/10 text-sky-200 cursor-pointer"
                        title="Inspect user conversations"
                      >
                        <Eye className="w-3.5 h-3.5 inline" />
                      </button>
                      {u.email?.toLowerCase() !== OWNER_ADMIN_EMAIL && (
                        <button
                          onClick={() => handleToggleUserStatus(u)}
                          className={`px-2 py-1 rounded-lg border cursor-pointer ${
                            u.status === 'suspended'
                              ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                              : 'bg-rose-950/50 border-rose-500/40 text-rose-300'
                          }`}
                          title={u.status === 'suspended' ? 'Restore user' : 'Suspend user'}
                        >
                          <Ban className="w-3.5 h-3.5 inline" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-gray-400">
                      No matching registered users found in Firestore yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 v2-neu-card rounded-3xl p-5 border border-purple-500/30 space-y-4">
          <div className="border-b border-white/10 pb-2.5">
            <h3 className="text-sm font-bold text-white">Authorized Conversation Audit</h3>
            <p className="text-[11px] text-purple-200/70">
              {selectedUser
                ? `Inspecting ${selectedUser.displayName} (${selectedUser.email || selectedUser.userId})`
                : 'Select a user from the table to inspect conversation logs.'}
            </p>
          </div>

          {selectedUser && (
            <div className="p-3 rounded-2xl v2-neu-inset border border-amber-500/30 space-y-2 text-xs">
              <input
                type="text"
                value={auditReason}
                onChange={(e) => setAuditReason(e.target.value)}
                placeholder="Audit reason (min 3 characters)..."
                aria-label="Conversation inspection audit reason"
                className="w-full v2-neu-inset border border-white/10 rounded-xl px-3 py-1.5 text-white outline-none focus:border-amber-400"
              />
              <label className="flex items-center gap-2 text-[11px] text-amber-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={auditConsentConfirmed}
                  onChange={(e) => setAuditConsentConfirmed(e.target.checked)}
                  className="accent-amber-400"
                />
                <span>Confirm user support inspection consent &amp; immutable audit log</span>
              </label>
            </div>
          )}

          {convInspectError && (
            <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200">
              {convInspectError}
            </div>
          )}

          {loadingSubData && (
            <div className="py-6 text-center text-xs text-sky-300 flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Loading encrypted records...</span>
            </div>
          )}

          {selectedUser && !loadingSubData && (
            <div className="space-y-3">
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {userConversations.length === 0 ? (
                  <p className="text-xs text-gray-500 italic">No synced conversations for this user.</p>
                ) : (
                  userConversations.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => handleInspectConversation(c)}
                      disabled={!auditConsentConfirmed || auditReason.trim().length < 3}
                      className={`w-full text-left p-2.5 rounded-xl border text-xs flex items-center justify-between cursor-pointer disabled:opacity-45 ${
                        selectedConvId === c.id
                          ? 'bg-sky-500/15 border-sky-400 text-white'
                          : 'v2-neu-inset border-white/10 text-gray-300 hover:border-sky-400/40'
                      }`}
                    >
                      <span className="truncate font-semibold">{c.title}</span>
                      <span className="text-[10px] text-sky-300 shrink-0 ml-2">
                        {c.language?.toUpperCase()}
                      </span>
                    </button>
                  ))
                )}
              </div>

              {selectedConvMessages.length > 0 && (
                <div className="border-t border-white/10 pt-3 space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  <div className="flex items-center justify-between text-[11px] font-bold text-sky-300">
                    <span>Messages: {selectedConvTitle}</span>
                    <span className="text-gray-400 font-normal">
                      Showing {selectedConvMessages.length} of {convTotalCount || selectedConvMessages.length}
                    </span>
                  </div>
                  {selectedConvMessages.some((m) => m.role === 'user') &&
                    !selectedConvMessages.some(
                      (m) => m.role === 'model' && m.status === 'completed' && m.content.trim().length > 0
                    ) && (
                      <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-[11px] text-amber-200">
                        User prompt(s) synced, but no confirmed completed AI response was persisted.
                      </div>
                    )}
                  {selectedConvMessages.map((m) => {
                    const isAi = m.role === 'model';
                    const isFailed = Boolean(
                      m.isError ||
                        (m.status &&
                          ['failed', 'interrupted', 'cancelled', 'stopped', 'save_failed'].includes(m.status))
                    );
                    const persistenceLabel =
                      m.persistenceStatus === 'persisted' || (m.status === 'completed' && !m.persistenceError)
                        ? 'Persisted'
                        : m.persistenceStatus === 'save_failed' || m.status === 'save_failed'
                        ? 'Save Failed'
                        : m.persistenceStatus === 'checkpointed' || m.persistenceStatus === 'pending' || isFailed
                        ? 'Incomplete'
                        : 'Not recorded';
                    return (
                      <div
                        key={m.id}
                        className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                          isFailed
                            ? 'bg-rose-950/25 border-rose-500/40 text-rose-100'
                            : isAi
                            ? 'bg-purple-950/20 border-purple-500/30 text-purple-100'
                            : 'bg-sky-950/20 border-sky-500/30 text-sky-100'
                        }`}
                      >
                        <div className="flex justify-between items-center gap-2 text-[10px] font-bold">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9px] uppercase tracking-wider font-extrabold border ${
                                isFailed
                                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                  : isAi
                                  ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                                  : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                              }`}
                            >
                              {isAi ? `AI Response (${m.provider || 'Not recorded'})` : 'User Prompt'}
                            </span>
                            {!isAi && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-200 border border-sky-400/30 text-[9px]">
                                Sync: {m.syncStatus || 'Not recorded'}
                              </span>
                            )}
                            {isAi && (
                              <>
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 uppercase text-[9px]">
                                  {m.status || 'Not recorded'}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-200 border border-purple-400/30 text-[9px]">
                                  Persistence: {persistenceLabel}
                                </span>
                                {m.partialRecovered && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/40 text-[9px]">
                                    Partial Recovered
                                  </span>
                                )}
                              </>
                            )}
                            {typeof m.latencyMs === 'number' && m.latencyMs > 0 && (
                              <span className="text-emerald-300 font-mono">{m.latencyMs}ms</span>
                            )}
                          </div>
                          <span className="text-gray-400 tabular-nums shrink-0">
                            {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                          </span>
                        </div>
                        <p className="text-gray-200 whitespace-pre-wrap leading-relaxed">
                          {m.content && m.content.trim().length > 0
                            ? m.content
                            : isAi
                            ? 'No response received'
                            : 'Not recorded'}
                        </p>
                        {(m.failureReason || m.errorMessage) && (
                          <div className="text-[10px] text-rose-300">
                            Reason: {m.failureReason || m.errorMessage}
                          </div>
                        )}
                        {m.persistenceError && (
                          <div className="text-[10px] text-orange-300">
                            Persistence Error: {m.persistenceError}
                          </div>
                        )}
                        {isAi && (
                          <div className="text-[10px] text-purple-300/80 pt-0.5">
                            Provider: <span className="font-semibold text-purple-200">{m.provider || 'Not recorded'}</span>
                            {' · '}Model: <span className="font-mono text-purple-200">{m.modelUsed || 'Not recorded'}</span>
                            {m.failoverOccurred && m.fallbackFromProvider
                              ? ` · Fallback from ${m.fallbackFromProvider}${m.fallbackFromModel ? ` (${m.fallbackFromModel})` : ''}`
                              : ''}
                          </div>
                        )}
                        {m.imageUrl && (
                          <div className="pt-1">
                            <img
                              src={m.imageUrl}
                              alt={m.imagePrompt || 'Attachment preview'}
                              className="max-h-36 rounded-lg border border-white/15 object-cover"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {convHasMore && convNextCursor && (
                    <button
                      type="button"
                      disabled={loadingMoreConv}
                      onClick={() => {
                        const activeConv = userConversations.find((c) => c.id === selectedConvId);
                        if (activeConv) {
                          void handleInspectConversation(activeConv, convNextCursor);
                        }
                      }}
                      className="w-full py-2 rounded-xl v2-neu-inset border border-sky-500/30 text-sky-200 text-xs font-semibold hover:border-sky-400 cursor-pointer disabled:opacity-50"
                    >
                      {loadingMoreConv ? 'Loading more messages...' : 'Load More Messages'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
};
