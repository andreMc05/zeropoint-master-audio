import './security/trustedTypes';
import { App } from './ui/app';

function boot(): void {
  const needed = typeof Worker !== 'undefined' && typeof AudioContext !== 'undefined' && typeof crypto?.subtle !== 'undefined';
  if (!needed) {
    const st = document.getElementById('load-status');
    if (st) {
      st.textContent = 'This browser is missing features ZeroPoint needs (Web Audio, Web Workers, Web Crypto on a secure origin). Use a current Chrome, Edge, Firefox or Safari over HTTPS or localhost.';
      st.className = 'status is-error';
    }
    return;
  }
  new App().start();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
