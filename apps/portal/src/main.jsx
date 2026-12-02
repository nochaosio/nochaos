import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { ThemeProvider } from './lib/context.jsx';
import './styles.css';
import { applyFont, savedFont } from './lib/fonts.js';
import { reloadForNewVersion } from './lib/lazyPage.js';

// A preloaded chunk of the old version failed after a deploy: load the new one.
window.addEventListener('vite:preloadError', (e) => { if (reloadForNewVersion()) e.preventDefault(); });

// The look of the product lives in src/skins/kiali.css, scoped to
// html[data-skin='kiali']. It is the only look: VITE_SKIN stays as a way to
// try another one at build time (VITE_SKIN=none shows the unskinned base).
import.meta.glob('./skins/*.css', { eager: true });
const skin = import.meta.env.VITE_SKIN || 'kiali';
// The interface font the person picked (top bar), before the first render.
if (savedFont()) applyFont(savedFont());
if (skin !== 'none') document.documentElement.dataset.skin = skin;

// The portal never renders inside a frame of itself: an embedded tool whose
// route falls back to the SPA (a proxy missing in dev, a lab that moved)
// would otherwise nest the whole portal again and again.
function framedBySelf() {
  try {
    return window.self !== window.top && !!window.parent.document.getElementById('root');
  } catch {
    return false; // another origin framed us: not the portal
  }
}

if (framedBySelf()) {
  document.getElementById('root').innerHTML = '<p style="padding:24px;font:14px system-ui;color:#888">This embedded view is not reachable from this address.</p>';
} else createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
);
