import React, { useEffect, useState } from 'react';
import { HelpCircle, Send, X, CheckCircle2, AlertCircle, Clock } from 'lucide-react';
import { SupportTicketCategory, SupportTicketItem } from '../types';
import { fetchMySupportTickets, submitSupportTicket } from '../utils/platformApi';

interface SupportCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultCategory?: SupportTicketCategory;
  defaultSubject?: string;
}

export const SupportCenterModal: React.FC<SupportCenterModalProps> = ({
  isOpen,
  onClose,
  defaultCategory = 'other',
  defaultSubject = '',
}) => {
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [subject, setSubject] = useState(defaultSubject);
  const [category, setCategory] = useState<SupportTicketCategory>(defaultCategory);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCategory(defaultCategory);
    if (defaultSubject) setSubject(defaultSubject);
    setFeedback(null);
    setLoading(true);
    void fetchMySupportTickets()
      .then((list) => setTickets(list))
      .finally(() => setLoading(false));
  }, [isOpen, defaultCategory, defaultSubject]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await submitSupportTicket({ subject, category, message });
      if (!res.ok || !res.ticket) {
        setFeedback({ ok: false, text: res.error || 'Could not submit ticket.' });
        return;
      }
      setTickets((prev) => [res.ticket!, ...prev]);
      setSubject('');
      setMessage('');
      setFeedback({ ok: true, text: 'Support ticket submitted to the platform owner.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Help and Support Center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto scroll-pane rounded-3xl glass-card border border-purple-400/40 bg-[#0d081c]/98 p-5 sm:p-6 shadow-[0_24px_80px_rgba(4,2,16,0.95)] space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/35 flex items-center justify-center">
              <HelpCircle className="w-4 h-4 text-sky-300" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-white">Help &amp; Support Center</h2>
              <p className="text-[11px] text-purple-200/70">
                Contact owner Aadesh Jaisi · Submit bug reports, billing questions, or account appeals
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close support center"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-purple-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 rounded-2xl v2-neu-inset border border-white/10 p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-purple-200 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                className="w-full px-3 py-2 rounded-xl bg-[#140e29] border border-purple-400/25 text-xs text-white focus:outline-none focus:border-purple-400"
              >
                <option value="other">General Question</option>
                <option value="bug_report">Bug Report</option>
                <option value="feature_request">Feature Request</option>
                <option value="ai_quality">AI Quality Feedback</option>
                <option value="billing">Subscription &amp; Plan Inquiry</option>
                <option value="account_appeal">Account Status Appeal</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-purple-200 mb-1">Subject</label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required
                minLength={3}
                maxLength={160}
                placeholder="Brief summary..."
                className="w-full px-3 py-2 rounded-xl bg-[#140e29] border border-purple-400/25 text-xs text-white placeholder-purple-300/45 focus:outline-none focus:border-purple-400"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-purple-200 mb-1">Message</label>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              required
              minLength={10}
              maxLength={3000}
              rows={3}
              placeholder="Describe your question or issue in detail (at least 10 characters)..."
              className="w-full px-3 py-2 rounded-xl bg-[#140e29] border border-purple-400/25 text-xs text-white placeholder-purple-300/45 focus:outline-none focus:border-purple-400 resize-none"
            />
          </div>

          {feedback && (
            <div
              role="status"
              className={`px-3 py-2 rounded-xl border text-xs flex items-center gap-2 ${
                feedback.ok
                  ? 'bg-emerald-950/60 border-emerald-400/40 text-emerald-200'
                  : 'bg-rose-950/60 border-rose-400/40 text-rose-200'
              }`}
            >
              {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{feedback.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-xl electric-purple-btn text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{submitting ? 'Sending Ticket...' : 'Submit Support Request'}</span>
          </button>
        </form>

        <div className="space-y-2.5">
          <div className="text-xs font-extrabold text-white">Your Recent Requests</div>
          {loading ? (
            <div className="text-xs text-purple-200/70 py-3">Loading tickets...</div>
          ) : tickets.length === 0 ? (
            <div className="text-xs text-purple-200/65 py-3">No support requests submitted yet.</div>
          ) : (
            tickets.map((t) => (
              <div
                key={t.id}
                className="rounded-2xl bg-white/[0.03] border border-white/10 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white">{t.subject}</div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      t.status === 'resolved' || t.status === 'closed'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {t.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-[11px] text-purple-100/80 whitespace-pre-wrap">{t.message}</p>
                {t.ownerReply && (
                  <div className="rounded-xl bg-purple-950/60 border border-purple-400/30 p-2.5 text-[11px] text-purple-100">
                    <div className="text-[10px] font-bold text-sky-300 mb-0.5">
                      Owner Reply ({t.repliedBy || 'Aadesh Jaisi'}):
                    </div>
                    {t.ownerReply}
                  </div>
                )}
                <div className="text-[10px] text-purple-200/55 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  <span>{new Date(t.createdAt).toLocaleString()}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
