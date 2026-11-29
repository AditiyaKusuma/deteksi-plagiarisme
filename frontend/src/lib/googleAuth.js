/* ============================================================================
 * googleAuth.js — Integrasi Google Identity Services (GIS) untuk SPA Vue 3
 * Memuat skrip resmi Google secara lazy dan merender tombol Google Sign-In
 * yang aman (mengembalikan ID Token JWT untuk diverifikasi backend).
 * ========================================================================== */

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

let scriptPromise = null;
let initializedClientId = null;
let activeHandler = null;

export function loadGoogleIdentityScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Identity hanya tersedia di browser.'));
  }

  if (window.google?.accounts?.id) {
    return Promise.resolve(window.google);
  }

  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google), { once: true });
      existing.addEventListener(
        'error',
        () => {
          scriptPromise = null;
          reject(new Error('Gagal memuat skrip Google Sign-In. Periksa koneksi internetmu.'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.id) {
        resolve(window.google);
      } else {
        scriptPromise = null;
        reject(new Error('Google Identity Services tidak tersedia setelah dimuat.'));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Gagal memuat layanan Google Sign-In. Pastikan koneksi internet aktif.'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export function setGoogleCredentialHandler(handler) {
  activeHandler = typeof handler === 'function' ? handler : null;
}

/**
 * Merender tombol resmi Google Identity Services ke elemen kontainer.
 * @param {HTMLElement} containerEl
 * @param {{ clientId: string, text?: 'signin_with'|'signup_with'|'continue_with', onCredential: (credential: string) => void }} options
 */
export async function renderGoogleButton(containerEl, { clientId, text = 'continue_with', onCredential }) {
  if (!containerEl || !clientId) return false;

  const google = await loadGoogleIdentityScript();
  setGoogleCredentialHandler(onCredential);

  if (initializedClientId !== clientId) {
    google.accounts.id.initialize({
      client_id: clientId,
      callback: (response) => {
        if (response?.credential && activeHandler) {
          activeHandler(response.credential);
        }
      },
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    initializedClientId = clientId;
  }

  containerEl.innerHTML = '';
  const measuredWidth = Math.round(containerEl.clientWidth || 360);
  const buttonWidth = Math.min(Math.max(measuredWidth, 220), 400);

  google.accounts.id.renderButton(containerEl, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text,
    shape: 'rectangular',
    logo_alignment: 'center',
    locale: 'id',
    width: buttonWidth,
  });

  return true;
}
