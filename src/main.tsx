import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

function mountApp() {
  try {
    let container = document.getElementById('root');
    if (!container) {
      container = document.createElement('div');
      container.id = 'root';
      document.body.appendChild(container);
    }
    const root = createRoot(container);
    root.render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    );
  } catch (err) {
    console.error('Fatal application mount error:', err);
    const fallback = document.getElementById('root') || document.body;
    if (fallback) {
      fallback.innerHTML = `
        <div style="min-height:100vh;background:#070510;color:#f5f3ff;display:flex;align-items:center;justify-content:center;font-family:sans-serif;padding:20px;text-align:center;">
          <div style="max-width:440px;background:#100c22;border:1px solid rgba(139,92,246,0.3);border-radius:1.5rem;padding:2rem;">
            <h1 style="font-size:1.25rem;font-weight:800;margin-bottom:0.75rem;">Aadesh AI Global</h1>
            <p style="font-size:0.875rem;color:#cbd5e1;margin-bottom:1.25rem;">Unable to start the application. Please reload the page to refresh assets.</p>
            <button onclick="window.location.reload()" style="background:#7c3aed;color:#fff;border:none;border-radius:0.75rem;padding:0.625rem 1.25rem;font-weight:700;font-size:0.875rem;cursor:pointer;">Reload Application</button>
          </div>
        </div>
      `;
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountApp);
} else {
  mountApp();
}

