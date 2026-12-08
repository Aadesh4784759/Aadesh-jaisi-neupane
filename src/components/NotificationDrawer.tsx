import React, { useMemo, useState } from 'react';
import {
  Bell,
  CheckCheck,
  Trash2,
  X,
  AlertTriangle,
  ShieldAlert,
  Sparkles,
  CheckCircle2,
  Info,
  RefreshCw,
  ArrowUpRight,
} from 'lucide-react';
import { NotificationCategory, NotificationItem } from '../types';

interface NotificationDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: NotificationItem[];
  loading?: boolean;
  onRefresh: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDelete: (id: string) => void;
  onNavigateTab?: (tab: string) => void;
}

const CATEGORY_LABELS: Array<{ id: 'all' | 'unread' | NotificationCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'quota_warning', label: 'Quota Alerts' },
  { id: 'security_login', label: 'Security' },
  { id: 'subscription_update', label: 'Plan & Billing' },
  { id: 'support_reply', label: 'Support' },
  { id: 'system_announcement', label: 'Announcements' },
];

export const NotificationDrawer: React.FC<NotificationDrawerProps> = ({
  isOpen,
  onClose,
  notifications,
  loading = false,
  onRefresh,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onNavigateTab,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread' | NotificationCategory>('all');

  const filtered = useMemo(() => {
    return notifications.filter((item) => {
      if (filter === 'all') return true;
      if (filter === 'unread') return !item.read;
      if (filter === 'quota_warning') {
        return item.category === 'quota_warning' || item.category === 'quota_exceeded';
      }
      if (filter === 'security_login') {
        return item.category === 'security_login' || item.category === 'account_status';
      }
      if (filter === 'subscription_update') {
        return item.category === 'subscription_update' || item.category === 'billing_receipt';
      }
      return item.category === filter;
    });
  }, [notifications, filter]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  if (!isOpen) return null;

  const getPriorityStyle = (item: NotificationItem) => {
    switch (item.priority) {
      case 'critical':
        return {
          border: 'border-rose-400/45 bg-rose-950/35',
          icon: <ShieldAlert className="w-4 h-4 text-rose-300 shrink-0" />,
        };
      case 'warning':
        return {
          border: 'border-amber-400/45 bg-amber-950/30',
          icon: <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />,
        };
      case 'success':
        return {
          border: 'border-emerald-400/45 bg-emerald-950/30',
          icon: <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />,
        };
      default:
        return {
          border: 'border-purple-400/30 bg-[#150f2b]/90',
          icon: item.category === 'system_announcement'
            ? <Sparkles className="w-4 h-4 text-sky-300 shrink-0" />
            : <Info className="w-4 h-4 text-purple-300 shrink-0" />,
        };
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Notifications Center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md h-full glass-card border-l border-purple-400/35 bg-[#0c081a]/98 flex flex-col shadow-[0_0_60px_rgba(10,4,30,0.95)]">
        {/* Header */}
        <div className="p-4 border-b border-purple-400/20 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-400/35 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4 text-purple-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-white flex items-center gap-2">
                <span>Notifications</span>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-purple-500/30 border border-purple-400/50 text-[10px] font-bold text-purple-100 tabular-nums">
                    {unreadCount} new
                  </span>
                )}
              </h2>
              <p className="text-[11px] text-purple-200/70 truncate">
                Security alerts, quota notices, and owner updates
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh notifications"
              title="Refresh notifications"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-purple-200 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-purple-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Bar + Mark All Read */}
        <div className="px-4 py-2.5 border-b border-white/10 space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scroll-pane">
            {CATEGORY_LABELS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilter(cat.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap border cursor-pointer transition-colors ${
                  filter === cat.id
                    ? 'bg-purple-500/30 border-purple-400/60 text-white'
                    : 'bg-white/5 border-white/10 text-purple-200/75 hover:border-purple-400/35'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="w-full py-1.5 px-3 rounded-xl bg-purple-600/20 hover:bg-purple-600/35 border border-purple-400/30 text-[11px] font-bold text-purple-100 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-300" />
              <span>Mark all as read</span>
            </button>
          )}
        </div>

        {/* Notification List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 scroll-pane">
          {filtered.length === 0 ? (
            <div className="text-center py-14 space-y-2">
              <Bell className="w-8 h-8 text-purple-300/40 mx-auto" />
              <div className="text-xs font-bold text-purple-100">No notifications here</div>
              <p className="text-[11px] text-purple-200/60 max-w-xs mx-auto">
                Quota warnings, device logins, plan updates, and support replies appear here in real time.
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const style = getPriorityStyle(item);
              const dateLabel = item.createdAt
                ? new Date(item.createdAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-3 transition-all space-y-2 ${style.border} ${
                    item.read ? 'opacity-80' : 'ring-1 ring-purple-400/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <div className="mt-0.5">{style.icon}</div>
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-white leading-snug flex items-center gap-1.5">
                          {!item.read && (
                            <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" aria-label="Unread" />
                          )}
                          <span className="break-words">{item.title}</span>
                        </div>
                        <p className="text-[11px] text-purple-100/85 mt-1 leading-relaxed break-words">
                          {item.message}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDelete(item.id)}
                      aria-label="Delete notification"
                      className="p-1 rounded-lg text-purple-200/60 hover:text-rose-300 hover:bg-white/5 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 text-[10px] text-purple-200/65">
                    <span>{dateLabel}</span>
                    <div className="flex items-center gap-2">
                      {!item.read && (
                        <button
                          type="button"
                          onClick={() => onMarkRead(item.id)}
                          className="font-bold text-sky-300 hover:text-sky-200 cursor-pointer"
                        >
                          Mark read
                        </button>
                      )}
                      {item.actionTab && onNavigateTab && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!item.read) onMarkRead(item.id);
                            onNavigateTab(item.actionTab!);
                            onClose();
                          }}
                          className="inline-flex items-center gap-0.5 font-bold text-purple-200 hover:text-white cursor-pointer"
                        >
                          <span>Open</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
