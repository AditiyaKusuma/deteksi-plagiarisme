/* ============================================================================
 * api.js — Klien REST API + penyimpanan profil sesi non-sensitif
 * Autentikasi SPA mengutamakan HttpOnly cookie ("ippl_session") yang dikelola
 * oleh browser sehingga token sesi mentah tidak disimpan di sessionStorage/localStorage.
 * ========================================================================== */

export const TOKEN_KEY = 'ipplToken';
export const SESSION_KEY = 'sesiPengguna';
export const ADMIN_SESSION_KEY = 'sesiAdmin';

export const TIMEOUT_DEFAULT = 15000;
// Longgar agar tetap mencukupi saat batas timeout LLM disetel hingga 120 detik + ekstraksi dokumen.
export const TIMEOUT_UPLOAD = 180000;

export const API_BASE = String(import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key) || window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    try {
      window.sessionStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
}

function removeKey(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* diabaikan */
  }
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    /* diabaikan */
  }
}

/**
 * Token mentah tidak lagi disimpan di Web Storage (autentikasi memakai HttpOnly cookie).
 * Fungsi dipertahankan demi kompatibilitas impor lama.
 */
export function getToken() {
  return '';
}

export function getSession() {
  const admin = readJson(ADMIN_SESSION_KEY, null);
  if (admin && admin.peran === 'Administrator') return admin;
  return readJson(SESSION_KEY, null);
}

export function getAdminSession() {
  const session = getSession();
  return session && session.peran === 'Administrator' ? session : null;
}

export function saveLogin(payload) {
  const data = payload || {};
  const user = data.user || {};
  const apiSession = data.sesi || {};

  const session = {
    nama: user.nama || apiSession.nama || 'Pengguna',
    nim: user.nim || apiSession.nim || '',
    email: user.email || apiSession.email || '',
    peran: user.peran || apiSession.peran || 'Mahasiswa',
    paket: user.paket || 'Gratis',
    is_premium: Boolean(user.is_premium),
    premium_berakhir: user.premium_berakhir || null,
    default_password_warning: Boolean(data.default_password_warning),
    masuk: apiSession.masuk || new Date().toISOString(),
    kedaluwarsa: data.kedaluwarsa || null,
    id: user.id || null,
  };

  // Pastikan tidak ada sisa token mentah lama di Web Storage
  removeKey(TOKEN_KEY);
  removeKey(SESSION_KEY);
  removeKey(ADMIN_SESSION_KEY);

  if (session.peran === 'Administrator') writeJson(ADMIN_SESSION_KEY, session);
  writeJson(SESSION_KEY, session);

  return Boolean(session.id || session.email);
}

export function clearSession() {
  removeKey(TOKEN_KEY);
  removeKey(SESSION_KEY);
  removeKey(ADMIN_SESSION_KEY);
}

function makeError(message, extra) {
  const err = new Error(message);
  Object.assign(err, extra || {});
  return err;
}

export function buildUrl(path, query) {
  const url = /^https?:\/\//i.test(path) ? path : `${API_BASE}${path}`;
  if (!query) return url;

  const parts = [];
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  });

  if (!parts.length) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${parts.join('&')}`;
}

/**
 * Memanggil endpoint backend.
 * @param {string} path
 * @param {{method?: string, body?: any, query?: object, timeout?: number,
 *          headers?: object, auth?: boolean}} [options]
 */
export async function request(path, options = {}) {
  const {
    method,
    body,
    query,
    timeout = TIMEOUT_DEFAULT,
    headers = {},
    auth = true,
  } = options;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeout);

  const finalHeaders = { Accept: 'application/json', ...headers };
  let payload = body;

  if (body !== undefined && body !== null && !(body instanceof FormData)) {
    finalHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  // Autentikasi SPA menggunakan HttpOnly cookie melalui credentials: 'same-origin' / 'include'.
  try {
    const response = await fetch(buildUrl(path, query), {
      method: method || (payload ? 'POST' : 'GET'),
      headers: finalHeaders,
      body: payload === undefined ? null : payload,
      credentials: API_BASE ? 'include' : 'same-origin',
      signal: controller.signal,
    });

    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      if (response.status === 401 && auth) {
        clearSession();
        window.dispatchEvent(new CustomEvent('ippl:unauthorized'));
      }

      const jsonMsg = data && (
        (typeof data.message === 'string' && data.message.trim())
        || (typeof data.error === 'string' && data.error.trim())
        || (data.error && typeof data.error === 'object'
          && typeof data.error.message === 'string' && data.error.message.trim())
      );

      let fallbackMsg;
      if (response.status === 413) {
        fallbackMsg = 'Ukuran berkas melebihi batas unggahan server (maksimal sekitar 4 MB pada lingkungan serverless Vercel). Kompres berkas lalu coba lagi.';
      } else if (response.status === 504) {
        fallbackMsg = 'Proses analisis melebihi batas waktu eksekusi server (HTTP 504). Coba lagi dengan dokumen yang lebih ringkas.';
      } else {
        const plainSnippet = !data && text && !/^\s*<!doctype|^\s*<html/i.test(text)
          ? text.trim().slice(0, 200)
          : '';
        fallbackMsg = plainSnippet
          ? `Server membalas HTTP ${response.status}: ${plainSnippet}`
          : `Server membalas HTTP ${response.status} tanpa keterangan.`;
      }

      throw makeError(
        jsonMsg || fallbackMsg,
        {
          status: response.status,
          detail: (data && data.detail) || null,
          path,
        },
      );
    }

    if (data === null) {
      throw makeError('Respons server tidak dapat dibaca sebagai JSON.', { path });
    }

    return data;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw makeError(
        `Permintaan melebihi batas waktu ${Math.round(timeout / 1000)} detik.`,
        { timeout: true, path },
      );
    }
    if (err && (err.status || err.timeout || err.network)) throw err;

    throw makeError(
      'Tidak dapat menghubungi server. Pastikan backend sudah berjalan (npm start).',
      { network: true, path, cause: err },
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export function errorMessage(err) {
  if (!err) return 'Terjadi kesalahan tidak dikenal.';
  if (err.network) return err.message;
  if (err.timeout) return err.message;
  if (err.status === 401) {
    if (err.path && /^\/api\/auth\/(login|password)/i.test(err.path) && err.message) {
      return err.message;
    }
    return 'Sesi kamu sudah berakhir. Silakan masuk kembali.';
  }
  if (err.status === 429) {
    const base = err.message || 'Terlalu banyak permintaan.';
    const sec = Number(err.detail?.retry_after_seconds);
    if (Number.isFinite(sec) && sec > 0 && !/coba lagi dalam/i.test(base)) {
      const label = sec >= 60 ? `${Math.ceil(sec / 60)} menit` : `${Math.ceil(sec)} detik`;
      return `${base} Coba lagi dalam ${label}.`;
    }
    return base;
  }
  if (err.status === 403) return err.message || 'Akses ditolak.';
  return err.message || 'Permintaan gagal diproses.';
}

export async function login(email, password, role) {
  const body = { email, password };
  if (role) body.peran = role;

  const data = await request('/api/auth/login', {
    body,
    auth: false,
    timeout: 20000,
  });

  saveLogin(data);
  return data;
}

export function register(payload) {
  const body = {
    nama: payload.nama,
    email: payload.email,
    password: payload.password,
  };
  if (payload.nim) body.nim = payload.nim;

  return request('/api/auth/register', {
    body,
    auth: false,
    timeout: 20000,
  });
}

export function health() {
  return request('/api/health', { auth: false });
}

export function updateSessionUser(user, extra = {}) {
  if (!user) return;
  const current = getSession() || {};
  const next = {
    ...current,
    nama: user.nama || current.nama || 'Pengguna',
    nim: user.nim !== undefined ? String(user.nim || '') : current.nim || '',
    email: user.email || current.email || '',
    peran: user.peran || current.peran || 'Mahasiswa',
    paket: user.paket !== undefined ? user.paket : (current.paket || 'Gratis'),
    is_premium: user.is_premium !== undefined ? Boolean(user.is_premium) : Boolean(current.is_premium),
    premium_berakhir: user.premium_berakhir !== undefined ? user.premium_berakhir : (current.premium_berakhir || null),
    default_password_warning: extra.default_password_warning !== undefined
      ? Boolean(extra.default_password_warning)
      : Boolean(current.default_password_warning),
    id: user.id || current.id || null,
  };
  if (next.peran === 'Administrator') writeJson(ADMIN_SESSION_KEY, next);
  writeJson(SESSION_KEY, next);
}

export function updateToken() {
  // No-op: sesi SPA dikelola melalui HttpOnly cookie oleh server.
  removeKey(TOKEN_KEY);
}

export async function logoutServer() {
  try {
    await request('/api/auth/logout', { method: 'POST', timeout: 5000 });
  } catch {
    /* abaikan galat jaringan saat keluar */
  }
}

export function fetchProfile() {
  return request('/api/auth/me');
}

export function updateProfile(payload) {
  return request('/api/auth/profile', { method: 'PATCH', body: payload });
}

export function updatePassword(payload) {
  return request('/api/auth/password', { method: 'PATCH', body: payload });
}

export async function downloadResultFile(id, fallbackFilename = 'dokumen') {
  const response = await fetch(buildUrl(`/api/results/${encodeURIComponent(id)}/file`), {
    method: 'GET',
    credentials: API_BASE ? 'include' : 'same-origin',
  });

  if (!response.ok) {
    let message = `Gagal mengunduh berkas (HTTP ${response.status}).`;
    try {
      const data = await response.json();
      if (data?.message) message = data.message;
    } catch {
      /* bukan JSON */
    }
    throw makeError(message, { status: response.status });
  }

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i);
  const filename = match ? decodeURIComponent(match[1]) : fallbackFilename;

  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
}

/* ---- Langganan & Pembayaran Premium ---- */

export function fetchPlans() {
  return request('/api/plans', { auth: false });
}

export function fetchSubscription() {
  return request('/api/subscription/me');
}

export function createCheckout(payload) {
  return request('/api/payments/checkout', { method: 'POST', body: payload, timeout: 25000 });
}

export function fetchPaymentHistory() {
  return request('/api/payments/history');
}

export function uploadPaymentProof(id, formData) {
  return request(`/api/payments/${encodeURIComponent(id)}/proof`, {
    method: 'POST',
    body: formData,
    timeout: 60000,
  });
}

export function syncPaymentStatus(id, txProof = null) {
  const options = {
    method: 'POST',
    timeout: 25000,
  };
  if (txProof) {
    options.body = { tx_proof: txProof };
  }
  return request(`/api/payments/${encodeURIComponent(id)}/sync`, options);
}

export function cancelPayment(id) {
  return request(`/api/payments/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
}

export async function fetchProofBlob(id) {
  const response = await fetch(buildUrl(`/api/payments/${encodeURIComponent(id)}/proof`), {
    method: 'GET',
    credentials: API_BASE ? 'include' : 'same-origin',
  });

  if (!response.ok) {
    let message = `Gagal memuat bukti pembayaran (HTTP ${response.status}).`;
    try {
      const data = await response.json();
      if (data?.message) message = data.message;
    } catch {
      /* bukan JSON */
    }
    throw makeError(message, { status: response.status });
  }

  const contentType = response.headers.get('content-type') || '';
  const blob = await response.blob();
  return { blob, contentType, url: window.URL.createObjectURL(blob) };
}

export function fetchAdminPayments(query) {
  return request('/api/admin/payments', { query });
}

export function verifyAdminPayment(id, payload) {
  return request(`/api/admin/payments/${encodeURIComponent(id)}/verify`, {
    method: 'PATCH',
    body: payload,
  });
}

export function updateAdminUserSubscription(id, payload) {
  return request(`/api/admin/users/${encodeURIComponent(id)}/subscription`, {
    method: 'PATCH',
    body: payload,
  });
}

/* ---- Teks Hasil Analisis & Manajemen Admin (Paket, Rekening, Audit Log) ---- */

export function fetchResultText(id) {
  return request(`/api/results/${encodeURIComponent(id)}/text`, { timeout: 30000 });
}

export function fetchAdminPlans() {
  return request('/api/admin/plans');
}

export function updateAdminPlan(kode, payload) {
  return request(`/api/admin/plans/${encodeURIComponent(kode)}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function fetchAdminPaymentSettings() {
  return request('/api/admin/payment-settings');
}

export function updateAdminPaymentSettings(payload) {
  return request('/api/admin/payment-settings', {
    method: 'PATCH',
    body: payload,
  });
}

export function fetchAdminAuditLogs(query) {
  return request('/api/admin/audit-logs', { query });
}
