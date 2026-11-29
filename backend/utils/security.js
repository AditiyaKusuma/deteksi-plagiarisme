'use strict';

const crypto = require('crypto');

/**
 * Meng-hash kata sandi memakai scrypt (bawaan Node.js).
 * Format tersimpan: "scrypt$<garam-hex>$<kunci-hex>".
 */
function hashPassword(sandi) {
  const garam = crypto.randomBytes(16).toString('hex');
  const kunci = crypto.scryptSync(String(sandi), garam, 64).toString('hex');
  return `scrypt$${garam}$${kunci}`;
}

/**
 * Memeriksa kata sandi terhadap hash tersimpan memakai perbandingan waktu-tetap
 * (mencegah timing attack).
 */
function periksaPassword(sandi, tersimpan) {
  try {
    const bagian = String(tersimpan || '').split('$');
    if (bagian.length !== 3 || bagian[0] !== 'scrypt') return false;
    const dihitung = crypto.scryptSync(String(sandi), bagian[1], 64);
    const asli = Buffer.from(bagian[2], 'hex');
    if (dihitung.length !== asli.length) return false;
    return crypto.timingSafeEqual(dihitung, asli);
  } catch {
    return false;
  }
}

/** Menyamarkan kunci API: hanya 4 karakter terakhir yang terlihat. */
function samarkanKunci(kunci) {
  const teks = String(kunci || '');
  if (!teks) return '';
  return teks.length <= 4 ? '*'.repeat(teks.length) : `${'*'.repeat(8)}${teks.slice(-4)}`;
}

/** Hash SHA-256 token untuk penyimpanan blacklist tanpa menyimpan token mentah. */
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

/** Parsing header Cookie sederhana tanpa dependensi tambahan. */
function parseCookies(cookieHeader) {
  const result = {};
  const raw = String(cookieHeader || '');
  if (!raw) return result;
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) return;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  });
  return result;
}

/** Base64url dari string atau Buffer. */
function keBase64Url(nilai) {
  return Buffer.from(nilai).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Mengubah kembali base64url menjadi Buffer. */
function dariBase64Url(teks) {
  return Buffer.from(String(teks).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/** Membuat layanan token sesi HMAC-SHA256 terikat ke AUTH_SECRET & AUTH_TTL_MS. */
function createTokenService(config) {
  function tandaTanganSesi(payloadBase64Url) {
    return keBase64Url(
      crypto.createHmac('sha256', config.AUTH_SECRET).update(payloadBase64Url).digest(),
    );
  }

  function buatTokenSesi(user) {
    const sekarang = Date.now();
    const payload = {
      sub: user.id,
      nama: user.nama,
      email: user.email,
      peran: user.peran,
      iat: sekarang,
      exp: sekarang + config.AUTH_TTL_MS,
    };
    const payloadBase64Url = keBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
    return {
      token: `${payloadBase64Url}.${tandaTanganSesi(payloadBase64Url)}`,
      payload,
    };
  }

  function bacaTokenSesi(token) {
    const bagian = String(token || '').trim().split('.');
    if (bagian.length !== 2 || !bagian[0] || !bagian[1]) return null;

    const diharapkan = Buffer.from(tandaTanganSesi(bagian[0]));
    const diterima = Buffer.from(bagian[1]);
    if (diharapkan.length !== diterima.length
        || !crypto.timingSafeEqual(diharapkan, diterima)) {
      return null;
    }

    try {
      const payload = JSON.parse(dariBase64Url(bagian[0]).toString('utf8'));
      if (!payload || typeof payload !== 'object') return null;
      if (payload.purpose && payload.purpose !== 'session') return null;
      if (!Number(payload.exp) || Number(payload.exp) < Date.now()) return null;
      return payload;
    } catch {
      return null;
    }
  }

  function buatTokenResetPassword(user) {
    const sekarang = Date.now();
    const ttlMs = config.PASSWORD_RESET_TTL_MS || 10 * 60 * 1000;
    const payload = {
      purpose: 'password_reset',
      jti: crypto.randomBytes(12).toString('hex'),
      sub: user.id,
      email: user.email,
      iat: sekarang,
      exp: sekarang + ttlMs,
    };
    const payloadBase64Url = keBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
    return {
      token: `${payloadBase64Url}.${tandaTanganSesi(payloadBase64Url)}`,
      payload,
    };
  }

  function bacaTokenResetPassword(token) {
    const bagian = String(token || '').trim().split('.');
    if (bagian.length !== 2 || !bagian[0] || !bagian[1]) return null;

    const diharapkan = Buffer.from(tandaTanganSesi(bagian[0]));
    const diterima = Buffer.from(bagian[1]);
    if (diharapkan.length !== diterima.length
        || !crypto.timingSafeEqual(diharapkan, diterima)) {
      return null;
    }

    try {
      const payload = JSON.parse(dariBase64Url(bagian[0]).toString('utf8'));
      if (!payload || typeof payload !== 'object') return null;
      if (payload.purpose !== 'password_reset') return null;
      if (!payload.sub || !payload.email) return null;
      if (!Number(payload.exp) || Number(payload.exp) < Date.now()) return null;
      return payload;
    } catch {
      return null;
    }
  }

  return {
    buatTokenSesi,
    bacaTokenSesi,
    buatTokenResetPassword,
    bacaTokenResetPassword,
  };
}

module.exports = {
  hashPassword,
  periksaPassword,
  samarkanKunci,
  hashToken,
  parseCookies,
  createTokenService,
};
