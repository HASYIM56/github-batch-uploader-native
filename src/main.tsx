import { Capacitor } from '@capacitor/core';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './styles/fonts.css';
import './styles/splash.css';
import './index.css';
import './styles/themes.css';

const SELECTABLE_SELECTOR =
  'input, textarea, [contenteditable="true"], .modal-code, .allow-text-select';

function isAllowedTextInteractionTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(SELECTABLE_SELECTOR));
}

document.addEventListener('selectstart', (event) => {
  if (!isAllowedTextInteractionTarget(event.target)) {
    event.preventDefault();
  }
});

document.addEventListener('contextmenu', (event) => {
  if (!isAllowedTextInteractionTarget(event.target)) {
    event.preventDefault();
  }
});

if (
  import.meta.env.PROD &&
  !Capacitor.isNativePlatform() &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(<App />);
