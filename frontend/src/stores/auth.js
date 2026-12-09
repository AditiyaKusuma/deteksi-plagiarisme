import { computed, reactive } from 'vue';
import * as api from '@/lib/api';

const state = reactive({
  session: api.getSession(),
  initialized: false,
});

let initPromise = null;

export const auth = state;

export const isAuthenticated = computed(() => Boolean(state.session && (state.session.id || state.session.email)));
export const isAdmin = computed(() => state.session?.peran === 'Administrator');
export const isPremium = computed(() => Boolean(state.session?.is_premium));
export const displayName = computed(() => state.session?.nama || 'Pengguna');

export function refreshAuth() {
  state.session = api.getSession();
}

/**
 * Memverifikasi sesi HttpOnly cookie ke server (GET /api/auth/me) sekali saat
 * aplikasi dimuat pertama kali. Tidak memerlukan token di sessionStorage/localStorage.
 */
export async function ensureAuth(force = false) {
  if (state.initialized && !force) return state.session;
  if (initPromise && !force) return initPromise;

  initPromise = (async () => {
    try {
      const res = await api.request('/api/auth/me', { timeout: 10000 });
      if (res?.user) {
        api.saveLogin({
          user: res.user,
          default_password_warning: res.default_password_warning,
        });
      }
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        api.clearSession();
      }
    } finally {
      state.initialized = true;
      refreshAuth();
      initPromise = null;
    }
    return state.session;
  })();

  return initPromise;
}

export async function loginAccount(email, password, role) {
  const data = await api.login(email, password, role);
  state.initialized = true;
  refreshAuth();
  return data;
}

export function registerAccount(payload) {
  return api.register(payload);
}

export function syncSessionUser(user, extra = {}) {
  api.updateSessionUser(user, extra);
  refreshAuth();
}

export function setSessionToken() {
  // No-op: sesi SPA dikelola otomatis oleh HttpOnly cookie dari backend.
  api.updateToken();
  refreshAuth();
}

export async function logout() {
  await api.logoutServer();
  api.clearSession();
  state.initialized = true;
  refreshAuth();
}

if (typeof window !== 'undefined') {
  window.addEventListener('ippl:unauthorized', refreshAuth);
}
