import React, { useEffect, useMemo, useState } from 'react';
import { Download, Image as ImageIcon, Pin, FileText, Trash2, Sparkles, Search } from 'lucide-react';
import { ChatSession, GeneratedImageItem } from '../types';
import { deleteGeneratedImageFromDB, loadGeneratedImagesFromDB } from '../utils/imageHistoryStorage';

interface UnifiedLibraryViewProps {
  userId: string;
  sessions: ChatSession[];
  onSelectSession: (sessionId: string) => void;
  onJumpToPrompt?: (prompt: string) => void;
}

export const UnifiedLibraryView: React.FC<UnifiedLibraryViewProps> = ({
  userId,
  sessions,
  onSelectSession,
  onJumpToPrompt,
}) => {
  const [filterTab, setFilterTab] = useState<'images' | 'pinned' | 'files'>('images');
  const [search, setSearch] = useState('');
  const [images, setImages] = useState<GeneratedImageItem[]>([]);

  useEffect(() => {
    let active = true;
    void loadGeneratedImagesFromDB(userId).then((items) => {
      if (active) setImages(items);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const pinnedMessages = useMemo(() => {
    const out: Array<{
      sessionId: string;
      sessionTitle: string;
      msgId: string;
      content: string;
      timestamp: number;
    }> = [];
    for (const s of sessions) {
      for (const m of s.messages || []) {
        if (m.isPinned) {
          out.push({
            sessionId: s.id,
            sessionTitle: s.title,
            msgId: m.id,
            content: m.content,
            timestamp: m.pinnedAt || m.timestamp,
          });
        }
      }
    }
    return out.sort((a, b) => b.timestamp - a.timestamp);
  }, [sessions]);

  const fileAttachments = useMemo(() => {
    const out: Array<{
      sessionId: string;
      sessionTitle: string;
      msgId: string;
      fileName: string;
      timestamp: number;
    }> = [];
    for (const s of sessions) {
      for (const m of s.messages || []) {
        if (m.attachmentName) {
          out.push({
            sessionId: s.id,
            sessionTitle: s.title,
            msgId: m.id,
            fileName: m.attachmentName,
            timestamp: m.timestamp,
          });
        }
      }
    }
    return out.sort((a, b) => b.timestamp - a.timestamp);
  }, [sessions]);

  const q = search.trim().toLowerCase();

  const filteredImages = useMemo(
    () =>
      images.filter(
        (img) =>
          !q ||
          img.prompt.toLowerCase().includes(q) ||
          (img.style || '').toLowerCase().includes(q)
      ),
    [images, q]
  );

  const filteredPinned = useMemo(
    () =>
      pinnedMessages.filter(
        (p) =>
          !q ||
          p.content.toLowerCase().includes(q) ||
          p.sessionTitle.toLowerCase().includes(q)
      ),
    [pinnedMessages, q]
  );

  const filteredFiles = useMemo(
    () =>
      fileAttachments.filter(
        (f) =>
          !q ||
          f.fileName.toLowerCase().includes(q) ||
          f.sessionTitle.toLowerCase().includes(q)
      ),
    [fileAttachments, q]
  );

  const handleDeleteImage = async (id: string) => {
    await deleteGeneratedImageFromDB(id, userId);
    setImages((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5 text-xs font-extrabold text-white">
        <Sparkles className="w-3.5 h-3.5 text-sky-300" />
        <span>Media &amp; Saved Library</span>
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-purple-300/60 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter library items..."
          aria-label="Filter saved library"
          className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#100a24] border border-purple-400/20 text-[11px] text-white placeholder-purple-300/45 focus:outline-none focus:border-purple-400"
        />
      </div>

      <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0d081c] border border-white/10 text-[10.5px] font-bold">
        <button
          type="button"
          onClick={() => setFilterTab('images')}
          className={`py-1 rounded-lg cursor-pointer ${
            filterTab === 'images' ? 'bg-purple-600/35 text-white' : 'text-purple-200/70'
          }`}
        >
          Images ({images.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterTab('pinned')}
          className={`py-1 rounded-lg cursor-pointer ${
            filterTab === 'pinned' ? 'bg-purple-600/35 text-white' : 'text-purple-200/70'
          }`}
        >
          Pinned ({pinnedMessages.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterTab('files')}
          className={`py-1 rounded-lg cursor-pointer ${
            filterTab === 'files' ? 'bg-purple-600/35 text-white' : 'text-purple-200/70'
          }`}
        >
          Files ({fileAttachments.length})
        </button>
      </div>

      {filterTab === 'images' && (
        <div className="space-y-2">
          {filteredImages.length === 0 ? (
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 text-[11px] text-purple-200/70 text-center">
              <ImageIcon className="w-5 h-5 mx-auto mb-1 text-purple-300/50" />
              Generated Image Studio artwork appears here.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {filteredImages.slice(0, 12).map((img) => (
                <div
                  key={img.id}
                  className="rounded-xl overflow-hidden border border-white/15 bg-[#120c27] flex flex-col"
                >
                  {img.imageDataUrl && (
                    <img
                      src={img.imageDataUrl}
                      alt={img.prompt}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-24 object-cover"
                    />
                  )}
                  <div className="p-2 space-y-1">
                    <div className="text-[10px] text-purple-100 line-clamp-2">{img.prompt}</div>
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      {img.imageDataUrl && (
                        <a
                          href={img.imageDataUrl}
                          download={`aadesh-ai-${img.id}.png`}
                          aria-label="Download image"
                          className="p-1 rounded bg-white/5 hover:bg-white/15 text-sky-300"
                        >
                          <Download className="w-3 h-3" />
                        </a>
                      )}
                      {onJumpToPrompt && (
                        <button
                          type="button"
                          onClick={() => onJumpToPrompt(img.prompt)}
                          className="text-[9.5px] font-bold text-purple-200 hover:text-white cursor-pointer"
                        >
                          Reuse
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteImage(img.id)}
                        aria-label="Delete image"
                        className="p-1 rounded bg-white/5 hover:bg-rose-500/25 text-purple-200 hover:text-rose-200 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {filterTab === 'pinned' && (
        <div className="space-y-2">
          {filteredPinned.length === 0 ? (
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 text-[11px] text-purple-200/70 text-center">
              <Pin className="w-5 h-5 mx-auto mb-1 text-purple-300/50" />
              Pin helpful AI answers to find them quickly.
            </div>
          ) : (
            filteredPinned.slice(0, 16).map((p) => (
              <button
                key={p.msgId}
                type="button"
                onClick={() => onSelectSession(p.sessionId)}
                className="w-full text-left p-2.5 rounded-xl bg-white/[0.04] hover:bg-purple-500/15 border border-white/10 space-y-1 cursor-pointer"
              >
                <div className="text-[10px] font-bold text-sky-300 truncate">{p.sessionTitle}</div>
                <div className="text-[11px] text-purple-100 line-clamp-3">{p.content}</div>
              </button>
            ))
          )}
        </div>
      )}

      {filterTab === 'files' && (
        <div className="space-y-2">
          {filteredFiles.length === 0 ? (
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 text-[11px] text-purple-200/70 text-center">
              <FileText className="w-5 h-5 mx-auto mb-1 text-purple-300/50" />
              Uploaded documents and code files appear here.
            </div>
          ) : (
            filteredFiles.slice(0, 16).map((f) => (
              <button
                key={f.msgId}
                type="button"
                onClick={() => onSelectSession(f.sessionId)}
                className="w-full text-left p-2.5 rounded-xl bg-white/[0.04] hover:bg-purple-500/15 border border-white/10 flex items-center gap-2 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-purple-300 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-white truncate">{f.fileName}</div>
                  <div className="text-[10px] text-purple-200/65 truncate">{f.sessionTitle}</div>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};
