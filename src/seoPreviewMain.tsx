import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { GoogleSearchSimulator } from './components/GoogleSearchSimulator';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <div className="min-h-screen bg-[#070510] text-slate-100 px-4 sm:px-8 py-8">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
            <a
              href="/"
              className="text-xs font-semibold text-purple-300 hover:text-white underline underline-offset-4"
            >
              ← Return to Aadesh AI Global
            </a>
            <div className="flex items-center gap-4 text-xs text-slate-400">
              <a href="/about" className="hover:text-white">
                About Page
              </a>
              <a href="/ai-assistant-for-students" className="hover:text-white">
                Student Guide
              </a>
            </div>
          </div>
          <GoogleSearchSimulator />
        </div>
      </div>
    </React.StrictMode>
  );
}
