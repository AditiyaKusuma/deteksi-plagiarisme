'use strict';

const { AppError } = require('../utils/errors');
const { hashToken, parseCookies } = require('../utils/security');

const SESSION_COOKIE_NAME = 'ippl_session';

/**
 * Mengambil token dari header "Authorization: Bearer <token>", "x-auth-token",
 * atau HttpOnly cookie "ippl_session".
 */
function ambilTokenPermintaan(req) {
  const cocok = String(req.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (cocok) return cocok[1].trim();
  const xAuth = String(req.get('x-auth-token') || '').trim();
  if (xAuth) return xAuth;
  const cookies = parseCookies(req.get('cookie'));
  return String(cookies[SESSION_COOKIE_NAME] || '').trim();
}

function createAuthMiddleware({ config, db, tokenService }) {
  function wajibLogin(req, res, next) {
    const token = ambilTokenPermintaan(req);
    const payload = tokenService.bacaTokenSesi(token);
    if (!payload) {
      return next(new AppError(401,
        'Akses ditolak: token sesi tidak ada atau sudah kedaluwarsa. '
        + 'Masuk melalui POST /api/auth/login lalu kirim header '
        + '"Authorization: Bearer <token>".'));
    }

    if (db.isTokenRevoked(hashToken(token))) {
      return next(new AppError(401, 'Sesi sudah berakhir (logout). Silakan masuk kembali.'));
    }

    const pengguna = db.findUserById(payload.sub);
    if (!pengguna) {
      return next(new AppError(401, 'Akses ditolak: akun pemilik token tidak ditemukan.'));
    }
    if (String(pengguna.status) !== config.STATUS_AKTIF) {
      return next(new AppError(403, 'Akses ditolak: akun ini sedang tidak aktif.'));
    }
    if (pengguna.token_valid_after && Number(payload.iat) < Number(pengguna.token_valid_after)) {
      return next(new AppError(401, 'Sesi sudah tidak berlaku karena perubahan keamanan akun. Silakan masuk kembali.'));
    }

    req.pengguna = pengguna;
    req.sesi = payload;
    req.token = token;
    return next();
  }

  function wajibAdmin(req, res, next) {
    if (!req.pengguna || req.pengguna.peran !== config.PERAN_ADMIN) {
      return next(new AppError(403, 'Akses ditolak: fitur ini khusus Administrator.'));
    }
    return next();
  }

  return { wajibLogin, wajibAdmin, ambilTokenPermintaan };
}

module.exports = { createAuthMiddleware, ambilTokenPermintaan, SESSION_COOKIE_NAME };
