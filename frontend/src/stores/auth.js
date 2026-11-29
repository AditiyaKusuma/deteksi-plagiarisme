import { computed, reactive } from 'vue';
import * as api from '@/lib/api';

const state = reactive({
  token: api.getToken(),
  session: api.getSession(),
});

export const auth = state;

export const isAuthenticated = computed(() => Boolean(state.token && state.session));
export const isAdmin = computed(() => state.session?.peran === 'Administrator');
export const isPremium = computed(() => Boolean(state.session?.is_premium));
export const displayName = computed(() => state.session?.nama || 'Pengguna');

export function refreshAuth() {
  state.token = api.getToken();
  state.session = api.getSession();
}

export async function loginAccount(email, password, role) {
  const data = await api.login(email, password, role);
  refreshAuth();
  return data;
}

export async function loginWithGoogleAccount(credential) {
  const data = await api.loginWithGoogle(credential);
  refreshAuth();
  return data;
}

export function registerAccount(payload) {
  return api.register(payload);
}

export function syncSessionUser(user) {
  api.updateSessionUser(user);
  refreshAuth();
}

export function setSessionToken(token) {
  api.updateToken(token);
  refreshAuth();
}

export function logout() {
  api.logoutServer();
  api.clearSession();
  refreshAuth();
}

if (typeof window !== 'undefined') {
  window.addEventListener('ippl:unauthorized', refreshAuth);
}
