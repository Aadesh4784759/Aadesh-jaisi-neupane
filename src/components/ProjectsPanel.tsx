import React, { useState } from 'react';
import { FolderKanban, Plus, Trash2, Edit3, MessageSquare, Check, X } from 'lucide-react';
import { ChatSession, ProjectWorkspace } from '../types';

interface ProjectsPanelProps {
  projects: ProjectWorkspace[];
  sessions: ChatSession[];
  activeProjectId?: string | null;
  onSelectProject: (projectId: string | null) => void;
  onCreateProject: (input: { name: string; description?: string; instructions?: string; color?: string }) => Promise<void> | void;
  onUpdateProject: (project: ProjectWorkspace) => Promise<void> | void;
  onDeleteProject: (projectId: string) => Promise<void> | void;
  onOpenNewProjectChat: (projectId: string) => void;
  onSelectSession: (sessionId: string) => void;
}

const PROJECT_COLORS = ['#8b5cf6', '#38bdf8', '#10b981', '#f59e0b', '#ec4899'];

export const ProjectsPanel: React.FC<ProjectsPanelProps> = ({
  projects,
  sessions,
  activeProjectId = null,
  onSelectProject,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onOpenNewProjectChat,
  onSelectSession,
}) => {
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setCreating(false);
    setEditingId(null);
    setName('');
    setDescription('');
    setInstructions('');
    setColor(PROJECT_COLORS[0]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName || saving) return;
    setSaving(true);
    try {
      if (editingId) {
        const existing = projects.find((p) => p.id === editingId);
        if (existing) {
          await onUpdateProject({
            ...existing,
            name: cleanName,
            description: description.trim() || undefined,
            instructions: instructions.trim() || undefined,
            color,
            updatedAt: new Date().toISOString(),
          });
        }
      } else {
        await onCreateProject({
          name: cleanName,
          description: description.trim() || undefined,
          instructions: instructions.trim() || undefined,
          color,
        });
      }
      resetForm();
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (p: ProjectWorkspace) => {
    setCreating(true);
    setEditingId(p.id);
    setName(p.name);
    setDescription(p.description || '');
    setInstructions(p.instructions || '');
    setColor(p.color || PROJECT_COLORS[0]);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
          <FolderKanban className="w-3.5 h-3.5 text-purple-300" />
          <span>Projects ({projects.length})</span>
        </div>
        <button
          type="button"
          onClick={() => {
            if (creating) resetForm();
            else setCreating(true);
          }}
          className="px-2.5 py-1 rounded-lg bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/40 text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer"
        >
          {creating ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
          <span>{creating ? 'Cancel' : 'New Project'}</span>
        </button>
      </div>

      {creating && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl p-3 bg-[#100a24] border border-purple-400/35 space-y-2 text-xs"
        >
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Project name (e.g., Grade 12 Physics)"
            maxLength={120}
            required
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1235] border border-purple-400/25 text-white placeholder-purple-300/45 focus:outline-none focus:border-purple-400"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description (optional)"
            maxLength={500}
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1235] border border-purple-400/20 text-white placeholder-purple-300/45 focus:outline-none focus:border-purple-400"
          />
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Custom AI instructions for chats in this project (optional)"
            rows={2}
            maxLength={2000}
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#1a1235] border border-purple-400/20 text-white placeholder-purple-300/45 focus:outline-none focus:border-purple-400 resize-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {PROJECT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Select color ${c}`}
                  className={`w-5 h-5 rounded-full cursor-pointer transition-transform ${
                    color === c ? 'ring-2 ring-white scale-110' : 'opacity-70'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="px-3 py-1 rounded-lg electric-purple-btn text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-3 h-3" />
              <span>{editingId ? 'Save' : 'Create'}</span>
            </button>
          </div>
        </form>
      )}

      {activeProjectId && (
        <button
          type="button"
          onClick={() => onSelectProject(null)}
          className="w-full py-1.5 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-purple-200 cursor-pointer text-left"
        >
          ← Show all conversations
        </button>
      )}

      {projects.length === 0 ? (
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 text-[11px] text-purple-200/70">
          Organize related chats with shared context and instructions into dedicated Projects.
        </div>
      ) : (
        <div className="space-y-2">
          {projects.map((p) => {
            const linked = sessions.filter((s) => s.projectId === p.id);
            const selected = activeProjectId === p.id;
            return (
              <div
                key={p.id}
                className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
                  selected
                    ? 'bg-purple-600/20 border-purple-400/60'
                    : 'bg-white/[0.03] border-white/10 hover:border-purple-400/35'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectProject(selected ? null : p.id)}
                    className="flex items-start gap-2 min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full mt-1 shrink-0"
                      style={{ backgroundColor: p.color || '#8b5cf6' }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{p.name}</div>
                      {p.description && (
                        <div className="text-[10.5px] text-purple-200/70 truncate">
                          {p.description}
                        </div>
                      )}
                      <div className="text-[10px] text-purple-300/80 mt-0.5 tabular-nums">
                        {linked.length} chat{linked.length === 1 ? '' : 's'}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenNewProjectChat(p.id)}
                      title="New chat in this project"
                      aria-label={`New chat in ${p.name}`}
                      className="p-1 rounded-lg bg-purple-500/20 hover:bg-purple-500/40 text-purple-100 cursor-pointer"
                    >
                      <MessageSquare className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(p)}
                      title="Edit project"
                      aria-label={`Edit ${p.name}`}
                      className="p-1 rounded-lg bg-white/5 hover:bg-white/15 text-purple-200 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteProject(p.id)}
                      title="Delete project"
                      aria-label={`Delete ${p.name}`}
                      className="p-1 rounded-lg bg-white/5 hover:bg-rose-500/25 text-purple-200 hover:text-rose-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {selected && linked.length > 0 && (
                  <div className="pt-1.5 border-t border-white/10 space-y-1">
                    {linked.slice(0, 8).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onSelectSession(s.id)}
                        className="w-full text-left px-2 py-1 rounded-lg text-[11px] text-purple-100 hover:bg-white/10 truncate cursor-pointer"
                      >
                        • {s.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
