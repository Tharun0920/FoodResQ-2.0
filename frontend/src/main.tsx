// Auto-persist non-password form inputs per route+tab across browser refresh
if (typeof window !== 'undefined') {
  const getDraftStoreKey = () => `frq_form_draft:${window.location.pathname}${window.location.search}`;

  const saveAllInputs = () => {
    if (window.location.pathname === '/register') return;
    try {
      const store: Record<string, string | boolean> = {};
      document.querySelectorAll('input, textarea, select').forEach((el, idx) => {
        const input = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        if (input instanceof HTMLInputElement && (input.type === 'password' || input.type === 'file' || input.type === 'hidden')) return;
        const fieldKey = input.name || input.id || input.getAttribute('placeholder') || `field_${idx}`;
        if (input instanceof HTMLInputElement && (input.type === 'checkbox' || input.type === 'radio')) {
          store[fieldKey] = input.checked;
        } else {
          store[fieldKey] = input.value;
        }
      });
      window.sessionStorage.setItem(getDraftStoreKey(), JSON.stringify(store));
    } catch {
      // ignore storage errors
    }
  };

  const restoreAllInputs = () => {
    if (window.location.pathname === '/register') return;
    try {
      const raw = window.sessionStorage.getItem(getDraftStoreKey());
      if (!raw) return;
      const store = JSON.parse(raw) as Record<string, string | boolean>;
      document.querySelectorAll('input, textarea, select').forEach((el, idx) => {
        const input = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        if (input instanceof HTMLInputElement && (input.type === 'password' || input.type === 'file' || input.type === 'hidden')) return;
        const fieldKey = input.name || input.id || input.getAttribute('placeholder') || `field_${idx}`;
        if (!(fieldKey in store)) return;
        const saved = store[fieldKey];
        const proto = input instanceof HTMLTextAreaElement
          ? window.HTMLTextAreaElement.prototype
          : input instanceof HTMLSelectElement
          ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;
        if (input instanceof HTMLInputElement && (input.type === 'checkbox' || input.type === 'radio')) {
          if (typeof saved === 'boolean' && input.checked !== saved) {
            input.click();
          }
        } else if (typeof saved === 'string' && input.value !== saved) {
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          setter?.call(input, saved);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    } catch {
      // ignore restore errors
    }
  };

  window.addEventListener('input', saveAllInputs, true);
  window.addEventListener('change', saveAllInputs, true);
  window.addEventListener('load', () => {
    setTimeout(restoreAllInputs, 250);
    setTimeout(restoreAllInputs, 800);
  });
}

import { createRoot } from 'react-dom/client';
import './i18n';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);
