'use strict';

const crypto = require('crypto');
const { AppError } = require('../utils/errors');

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CLOCK_SKEW_MS = 30 * 1000;
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000;

function decodeBase64Url(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64');
}

function parseMaxAgeMs(cacheControlHeader) {
  const match = String(cacheControlHeader || '').match(/max-age=(\d+)/i);
  if (!match) return DEFAULT_CACHE_TTL_MS;
  const sec = Number(match[1]);
  if (!Number.isFinite(sec) || sec <= 0) return DEFAULT_CACHE_TTL_MS;
  return Math.min(Math.max(sec * 1000, 60 * 1000), 24 * 60 * 60 * 1000);
}

/**
 * Layanan verifikasi Google ID Token (JWT dari Google Identity Services)
 * tanpa dependensi pihak ketiga — menggunakan JWKS resmi Google dan crypto bawaan Node.js.
 */
function createGoogleAuthService({ config, customVerifier = null }) {
  let cachedKeys = null;
  let cacheExpiresAt = 0;

  async function fetchGoogleJwks(forceRefresh = false) {
    if (!forceRefresh && cachedKeys && Date.now() < cacheExpiresAt) {
      return cachedKeys;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(GOOGLE_JWKS_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new AppError(502, 'Gagal mengambil kunci verifikasi Google. Coba lagi beberapa saat.');
      }

      const data = await response.json();
      if (!data || !Array.isArray(data.keys) || !data.keys.length) {
        throw new AppError(502, 'Format kunci verifikasi Google tidak valid.');
      }

      cachedKeys = data.keys;
      cacheExpiresAt = Date.now() + parseMaxAgeMs(response.headers.get('cache-control'));
      return cachedKeys;
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(502, 'Tidak dapat terhubung ke layanan verifikasi Google.');
    } finally {
      clearTimeout(timer);
    }
  }

  function isConfigured() {
    return Boolean(customVerifier || config.GOOGLE_CLIENT_ID);
  }

  async function verifyIdToken(idToken) {
    if (!isConfigured()) {
      throw new AppError(
        503,
        'Autentikasi Google belum diaktifkan di server. Hubungi administrator untuk mengisi GOOGLE_CLIENT_ID.',
      );
    }

    const token = String(idToken || '').trim();
    if (!token) {
      throw new AppError(400, 'Token kredensial Google wajib dikirim.');
    }

    if (typeof customVerifier === 'function') {
      const verified = await customVerifier(token);
      if (!verified || !verified.email || !verified.googleId) {
        throw new AppError(401, 'Token Google tidak sah atau sudah kedaluwarsa.');
      }
      if (!verified.emailVerified) {
        throw new AppError(403, 'Email akun Google belum terverifikasi.');
      }
      return {
        googleId: String(verified.googleId),
        email: String(verified.email).trim().toLowerCase(),
        nama: String(verified.nama || '').trim(),
        avatarUrl: verified.avatarUrl ? String(verified.avatarUrl) : null,
        emailVerified: true,
      };
    }

    const parts = token.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      throw new AppError(401, 'Format token Google tidak sah.');
    }

    let header;
    let payload;
    try {
      header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8'));
      payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8'));
    } catch {
      throw new AppError(401, 'Token Google tidak dapat dibaca.');
    }

    if (!header || header.alg !== 'RS256' || !header.kid) {
      throw new AppError(401, 'Header token Google tidak didukung.');
    }

    let keys = await fetchGoogleJwks(false);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      keys = await fetchGoogleJwks(true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) {
      throw new AppError(401, 'Kunci penandatanganan token Google tidak ditemukan.');
    }

    let signatureValid = false;
    try {
      const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
      const signature = decodeBase64Url(parts[2]);
      signatureValid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
    } catch {
      signatureValid = false;
    }

    if (!signatureValid) {
      throw new AppError(401, 'Tanda tangan token Google tidak valid.');
    }

    if (!VALID_ISSUERS.has(String(payload.iss || ''))) {
      throw new AppError(401, 'Penerbit token Google tidak sah.');
    }

    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(config.GOOGLE_CLIENT_ID)) {
      throw new AppError(401, 'Token Google bukan untuk aplikasi ini.');
    }

    const expMs = Number(payload.exp) * 1000;
    if (!Number.isFinite(expMs) || expMs < Date.now() - CLOCK_SKEW_MS) {
      throw new AppError(401, 'Token Google sudah kedaluwarsa. Silakan coba lagi.');
    }

    const googleId = String(payload.sub || '').trim();
    const email = String(payload.email || '').trim().toLowerCase();
    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';

    if (!googleId || !config.RE_EMAIL.test(email)) {
      throw new AppError(401, 'Data akun Google tidak lengkap.');
    }
    if (!emailVerified) {
      throw new AppError(403, 'Email pada akun Google ini belum terverifikasi.');
    }

    return {
      googleId,
      email,
      nama: String(payload.name || payload.given_name || '').trim(),
      avatarUrl: payload.picture ? String(payload.picture) : null,
      emailVerified: true,
    };
  }

  return {
    isConfigured,
    verifyIdToken,
  };
}

module.exports = { createGoogleAuthService };
