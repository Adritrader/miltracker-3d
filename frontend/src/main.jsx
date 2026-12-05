import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

// /admin: the owner's panel, loaded only on that path (no globe, no ads)
const AdminApp = lazy(() => import('./admin/AdminApp.jsx'));
const isAdminPath = /^\/admin\/?$/.test(window.location.pathname);
// index.html locks html/body/#root to the window for the globe; the panel is a
// normal page and must scroll (it was clipped at the bottom of the screen)
if (isAdminPath) {
  document.documentElement.style.cssText += ';height:auto;overflow:auto';
  for (const el of [document.body, document.getElementById('root')]) el.style.cssText += ';height:auto;min-height:100%;overflow:visible';
}

// A tab left open across a deploy asks for lazy chunks whose hashed filenames
// no longer exist. Reload once to pick up the new build instead of crashing;
// the timestamp guard prevents a reload loop if the chunk is really missing.
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem('milt_chunk_reload') || 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem('milt_chunk_reload', String(Date.now()));
  } catch { return; }
  event.preventDefault();
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root')).render(
  isAdminPath
    ? <Suspense fallback={null}><AdminApp /></Suspense>
    : <App />
);
