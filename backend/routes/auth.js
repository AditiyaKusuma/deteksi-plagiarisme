'use strict';

const express = require('express');
const { AppError } = require('../utils/errors');
const { ambilField, buatIdPengguna } = require('../utils/helpers');
const { hashPassword, periksaPassword, hashToken } = require('../utils/security');
const { SESSION_COOKIE_NAME } = require('../middlewares/auth');

const GOOGLE_ONLY_SENTINEL = '!google_oauth_only!';

function hasManualPassword(user) {
  return String(user?.password_hash || '').startsWith('scrypt$');
}

function sanitizeGoogleName(namaRaw, email) {
  let nama = String(namaRaw || '').replace(/\s+/g, ' ').trim();
  if (nama.length < 3) {
    const prefix = String(email || '').split('@')[0].replace(/[._-]+/g, ' ').trim();
    nama = prefix.length >= 3 ? prefix : 'Pengguna Google';
  }
  return nama.slice(0, 60);
}

function setSessionCookie(req, res, token, ttlMs) {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: ttlMs,
  });
}

function clearSessionCookie(req, res) {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
  });
}

function publikPengguna(user) {
  const akhir = user.premium_berakhir ? new Date(user.premium_berakhir) : null;
  const isPremium = user.paket === 'Premium'
    && Boolean(akhir && !Number.isNaN(akhir.getTime()) && akhir.getTime() > Date.now());
  return {
    id: user.id,
    nama: user.nama,
    nim: user.nim || null,
    email: user.email,
    peran: user.peran,
    status: user.status,
    paket: isPremium ? 'Premium' : 'Gratis',
    is_premium: isPremium,
    premium_berakhir: isPremium ? user.premium_berakhir : null,
    google_linked: Boolean(user.google_id),
    avatar_url: user.avatar_url || null,
    has_password: hasManualPassword(user),
    dibuat: user.dibuat || null,
    terakhir_masuk: user.terakhir_masuk || null,
  };
}

function createAuthRouter({ config, db, tokenService, authMiddleware, authLimiter, googleAuthService }) {
  const router = express.Router();
  const { wajibLogin } = authMiddleware;

  function buatResponsLogin(req, res, pengguna, extra = {}, statusCode = 200) {
    const sekarang = new Date().toISOString();
    db.updateLastLogin(pengguna.id, sekarang);
    const updatedUser = { ...pengguna, terakhir_masuk: sekarang };

    const { token, payload } = tokenService.buatTokenSesi(updatedUser);
    setSessionCookie(req, res, token, config.AUTH_TTL_MS);

    return res.status(statusCode).json({
      status: 'success',
      message: extra.message || `Selamat datang, ${updatedUser.nama}.`,
      token,
      tipe: 'Bearer',
      kedaluwarsa: new Date(payload.exp).toISOString(),
      user: publikPengguna(updatedUser),
      sesi: {
        nama: updatedUser.nama,
        nim: updatedUser.nim || '',
        email: updatedUser.email,
        peran: updatedUser.peran,
        avatar_url: updatedUser.avatar_url || null,
        google_linked: Boolean(updatedUser.google_id),
        masuk: new Date(payload.iat).toISOString(),
      },
      ...extra,
    });
  }

  /* ---------------------- GET /api/auth/providers -------------------------- */
  router.get('/auth/providers', (req, res) => {
    const enabled = Boolean(googleAuthService && googleAuthService.isConfigured());
    res.json({
      status: 'success',
      google: {
        enabled,
        client_id: config.GOOGLE_CLIENT_ID || null,
      },
    });
  });

  /* -------------------- POST /api/auth/register (UC-01) -------------------- */
  router.post('/auth/register', authLimiter, (req, res, next) => {
    try {
      const body  = req.body || {};
      const nama  = ambilField(body, 'nama', 'nama_lengkap', 'namaLengkap', 'name');
      const email = ambilField(body, 'email', 'surel', 'username').toLowerCase();
      const sandi = String(body.password === undefined ? (body.sandi || body.kata_sandi || '') : body.password);
      const nim   = ambilField(body, 'nim', 'NIM', 'nim_mahasiswa', 'nimMahasiswa');
      const peran = ambilField(body, 'peran', 'role').toLowerCase();

      if (nama.length < 3) {
        throw new AppError(400, 'Field "nama" wajib diisi, minimal 3 karakter.', { field: 'nama' });
      }
      if (nama.length > 60) {
        throw new AppError(400, 'Field "nama" maksimal 60 karakter.', { field: 'nama' });
      }
      if (!config.RE_EMAIL.test(email)) {
        throw new AppError(400, 'Field "email" tidak berformat email yang sah.', { email });
      }
      if (sandi.length < 8) {
        throw new AppError(400, 'Field "password" minimal 8 karakter.', { field: 'password' });
      }
      if (nim && !/^[0-9]{8,12}$/.test(nim)) {
        throw new AppError(400, 'Field "nim" harus berupa angka 8-12 digit.', { nim });
      }
      if (peran && peran !== config.PERAN_MAHASISWA.toLowerCase()) {
        throw new AppError(400, 'Pendaftaran ini hanya untuk akun Mahasiswa.', { peran });
      }
      if (db.findUserByEmail(email)) {
        throw new AppError(409, `Email ${email} sudah terdaftar. `
          + 'Silakan masuk atau gunakan email lain.', { email });
      }

      const pengguna = db.createUser({
        id: buatIdPengguna(),
        nama,
        nim: nim || null,
        email,
        password_hash: hashPassword(sandi),
        peran: config.PERAN_MAHASISWA,
        status: config.STATUS_AKTIF,
        google_id: null,
        avatar_url: null,
        dibuat: new Date().toISOString(),
        terakhir_masuk: null,
      });

      console.log(`[auth] pendaftaran baru: ${pengguna.email} (${pengguna.peran})`);

      res.status(201).json({
        status: 'success',
        message: 'Pendaftaran berhasil. Silakan masuk dengan akun barumu.',
        user: publikPengguna(pengguna),
      });
    } catch (err) {
      next(err);
    }
  });

  /* --------------------- POST /api/auth/login (UC-02) ---------------------- */
  router.post('/auth/login', authLimiter, (req, res, next) => {
    try {
      const body  = req.body || {};
      const email = ambilField(body, 'email', 'surel', 'username').toLowerCase();
      const sandi = String(body.password === undefined ? (body.sandi || body.kata_sandi || '') : body.password);
      const peranDiminta = ambilField(body, 'peran', 'role').toLowerCase();

      if (!email || !sandi) {
        throw new AppError(400, 'Field "email" dan "password" wajib diisi.');
      }

      const pengguna = db.findUserByEmail(email);

      if (!pengguna) {
        console.warn(`[auth] gagal masuk: ${email || '(email kosong)'}`);
        throw new AppError(401, 'Data akun tidak sesuai. Periksa kembali email dan password.');
      }

      if (!hasManualPassword(pengguna)) {
        throw new AppError(
          401,
          'Akun ini terdaftar menggunakan Google dan belum memiliki password manual. '
            + 'Silakan masuk dengan Google atau buat password lewat fitur Lupa Password.',
        );
      }

      if (!periksaPassword(sandi, pengguna.password_hash)) {
        console.warn(`[auth] gagal masuk: ${email || '(email kosong)'}`);
        throw new AppError(401, 'Data akun tidak sesuai. Periksa kembali email dan password.');
      }
      if (String(pengguna.status) !== config.STATUS_AKTIF) {
        throw new AppError(403, 'Akun ini sedang tidak aktif. Hubungi Administrator.');
      }
      if (peranDiminta && peranDiminta !== String(pengguna.peran).toLowerCase()) {
        if (pengguna.peran === config.PERAN_ADMIN) {
          throw new AppError(
            403,
            'Akun Administrator tidak dapat masuk melalui halaman pengguna. '
              + 'Gunakan halaman login khusus Administrator.',
            { peran: pengguna.peran },
          );
        }
        throw new AppError(403, `Akun ini berperan ${pengguna.peran}, bukan ${peranDiminta}.`, {
          peran: pengguna.peran,
        });
      }

      console.log(`[auth] masuk: ${pengguna.email} (${pengguna.peran})`);
      return buatResponsLogin(req, res, pengguna);
    } catch (err) {
      return next(err);
    }
  });

  /* -------------------- POST /api/auth/google (OAuth) ---------------------- */
  router.post('/auth/google', authLimiter, async (req, res, next) => {
    try {
      const body = req.body || {};
      const credential = ambilField(body, 'credential', 'id_token', 'idToken');

      const googleUser = await googleAuthService.verifyIdToken(credential);

      let pengguna = db.findUserByGoogleId(googleUser.googleId)
        || db.findUserByEmail(googleUser.email);

      let isNewUser = false;

      if (pengguna) {
        if (pengguna.peran === config.PERAN_ADMIN) {
          throw new AppError(
            403,
            'Akun Administrator tidak dapat masuk melalui halaman pengguna. '
              + 'Gunakan halaman login khusus Administrator.',
          );
        }
        if (String(pengguna.status) !== config.STATUS_AKTIF) {
          throw new AppError(403, 'Akun ini sedang tidak aktif. Hubungi Administrator.');
        }

        if (!pengguna.google_id || (googleUser.avatarUrl && pengguna.avatar_url !== googleUser.avatarUrl)) {
          pengguna = db.linkUserGoogle(pengguna.id, {
            google_id: googleUser.googleId,
            avatar_url: googleUser.avatarUrl,
          });
        }
        console.log(`[auth] masuk Google: ${pengguna.email}`);
      } else {
        isNewUser = true;
        pengguna = db.createUser({
          id: buatIdPengguna(),
          nama: sanitizeGoogleName(googleUser.nama, googleUser.email),
          nim: null,
          email: googleUser.email,
          password_hash: GOOGLE_ONLY_SENTINEL,
          peran: config.PERAN_MAHASISWA,
          status: config.STATUS_AKTIF,
          google_id: googleUser.googleId,
          avatar_url: googleUser.avatarUrl,
          dibuat: new Date().toISOString(),
          terakhir_masuk: null,
        });
        console.log(`[auth] pendaftaran & masuk Google: ${pengguna.email}`);
      }

      return buatResponsLogin(
        req,
        res,
        pengguna,
        {
          is_new_user: isNewUser,
          message: isNewUser
            ? `Akun berhasil dibuat dan terhubung dengan Google. Selamat datang, ${pengguna.nama}.`
            : `Selamat datang kembali, ${pengguna.nama}.`,
        },
        isNewUser ? 201 : 200,
      );
    } catch (err) {
      return next(err);
    }
  });

  /* ------------ POST /api/auth/forgot-password/google-verify --------------- */
  router.post('/auth/forgot-password/google-verify', authLimiter, async (req, res, next) => {
    try {
      const body = req.body || {};
      const credential = ambilField(body, 'credential', 'id_token', 'idToken');

      const googleUser = await googleAuthService.verifyIdToken(credential);

      let pengguna = db.findUserByGoogleId(googleUser.googleId)
        || db.findUserByEmail(googleUser.email);

      if (!pengguna) {
        throw new AppError(
          404,
          `Email ${googleUser.email} belum terdaftar di sistem. `
            + 'Silakan daftar langsung menggunakan akun Google.',
          { email: googleUser.email },
        );
      }

      if (pengguna.peran === config.PERAN_ADMIN) {
        throw new AppError(
          403,
          'Reset password melalui Google hanya tersedia untuk akun Mahasiswa.',
        );
      }

      if (String(pengguna.status) !== config.STATUS_AKTIF) {
        throw new AppError(403, 'Akun ini sedang tidak aktif. Hubungi Administrator.');
      }

      if (!pengguna.google_id || (googleUser.avatarUrl && pengguna.avatar_url !== googleUser.avatarUrl)) {
        pengguna = db.linkUserGoogle(pengguna.id, {
          google_id: googleUser.googleId,
          avatar_url: googleUser.avatarUrl,
        });
      }

      const { token: resetToken, payload } = tokenService.buatTokenResetPassword(pengguna);
      console.log(`[auth] verifikasi lupa password via Google: ${pengguna.email}`);

      return res.json({
        status: 'success',
        message: 'Akun Google berhasil diverifikasi. Silakan buat password barumu.',
        reset_token: resetToken,
        kedaluwarsa: new Date(payload.exp).toISOString(),
        user: {
          nama: pengguna.nama,
          email: pengguna.email,
          avatar_url: pengguna.avatar_url || null,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ---------------- POST /api/auth/forgot-password/reset ------------------- */
  router.post('/auth/forgot-password/reset', authLimiter, (req, res, next) => {
    try {
      const body = req.body || {};
      const resetToken = ambilField(body, 'reset_token', 'resetToken', 'token');
      const sandiBaru = String(body.new_password ?? body.password_baru ?? body.password ?? '');

      if (!resetToken) {
        throw new AppError(400, 'Token verifikasi reset password wajib disertakan.');
      }

      const payload = tokenService.bacaTokenResetPassword(resetToken);
      if (!payload) {
        throw new AppError(
          401,
          'Sesi verifikasi reset password tidak valid atau sudah kedaluwarsa. '
            + 'Silakan verifikasi ulang dengan akun Google.',
        );
      }

      const tokenDigest = hashToken(resetToken);
      if (db.isTokenRevoked(tokenDigest)) {
        throw new AppError(
          401,
          'Token reset password ini sudah pernah digunakan. Silakan verifikasi ulang dengan akun Google.',
        );
      }

      if (sandiBaru.length < 8) {
        throw new AppError(400, 'Password baru minimal 8 karakter.', { field: 'new_password' });
      }

      const pengguna = db.findUserById(payload.sub);
      if (!pengguna) {
        throw new AppError(404, 'Akun pengguna tidak ditemukan.');
      }
      if (pengguna.peran === config.PERAN_ADMIN) {
        throw new AppError(403, 'Reset password melalui Google hanya tersedia untuk akun Mahasiswa.');
      }
      if (String(pengguna.status) !== config.STATUS_AKTIF) {
        throw new AppError(403, 'Akun ini sedang tidak aktif. Hubungi Administrator.');
      }

      db.updateUserPassword(pengguna.id, hashPassword(sandiBaru));
      db.revokeToken(tokenDigest, payload.exp);
      console.log(`[auth] reset password via Google selesai: ${pengguna.email}`);

      return res.json({
        status: 'success',
        message: 'Password berhasil diatur ulang. Silakan masuk dengan password barumu.',
        email: pengguna.email,
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ----------------------- POST /api/auth/logout --------------------------- */
  router.post('/auth/logout', (req, res) => {
    const token = authMiddleware.ambilTokenPermintaan(req);
    const payload = token ? tokenService.bacaTokenSesi(token) : null;
    if (token && payload) {
      db.revokeToken(hashToken(token), payload.exp);
    }
    clearSessionCookie(req, res);
    res.json({ status: 'success', message: 'Berhasil keluar dari sesi.' });
  });

  /* ------------------------- GET /api/auth/me ------------------------------ */
  router.get('/auth/me', wajibLogin, (req, res) => {
    res.json({
      status: 'success',
      user: publikPengguna(req.pengguna),
    });
  });

  /* ---------------------- PATCH /api/auth/profile -------------------------- */
  router.patch('/auth/profile', wajibLogin, (req, res, next) => {
    try {
      const body = req.body || {};
      const nama = body.nama !== undefined
        ? String(body.nama || '').trim()
        : req.pengguna.nama;
      const nimRaw = body.nim !== undefined
        ? String(body.nim || '').trim()
        : String(req.pengguna.nim || '').trim();

      if (nama.length < 3) {
        throw new AppError(400, 'Field "nama" wajib diisi, minimal 3 karakter.', { field: 'nama' });
      }
      if (nama.length > 60) {
        throw new AppError(400, 'Field "nama" maksimal 60 karakter.', { field: 'nama' });
      }
      if (nimRaw && !/^[0-9]{8,12}$/.test(nimRaw)) {
        throw new AppError(400, 'Field "nim" harus berupa angka 8-12 digit.', { field: 'nim', nim: nimRaw });
      }

      const diperbarui = db.updateUserProfile(req.pengguna.id, { nama, nim: nimRaw || null });
      res.json({
        status: 'success',
        message: 'Profil akun berhasil diperbarui.',
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      next(err);
    }
  });

  /* ---------------------- PATCH /api/auth/password ------------------------- */
  router.patch('/auth/password', wajibLogin, authLimiter, (req, res, next) => {
    try {
      const body = req.body || {};
      const sandiLama = String(body.current_password ?? body.password_lama ?? body.old_password ?? '');
      const sandiBaru = String(body.new_password ?? body.password_baru ?? '');
      const punyaSandiManual = hasManualPassword(req.pengguna);

      if (punyaSandiManual) {
        if (!sandiLama || !sandiBaru) {
          throw new AppError(400, 'Password saat ini dan password baru wajib diisi.');
        }
        if (!periksaPassword(sandiLama, req.pengguna.password_hash)) {
          throw new AppError(401, 'Password saat ini tidak sesuai.', { field: 'current_password' });
        }
      } else if (!sandiBaru) {
        throw new AppError(400, 'Password baru wajib diisi.', { field: 'new_password' });
      }

      if (sandiBaru.length < 8) {
        throw new AppError(400, 'Password baru minimal 8 karakter.', { field: 'new_password' });
      }
      if (punyaSandiManual && sandiBaru === sandiLama) {
        throw new AppError(400, 'Password baru harus berbeda dari password saat ini.', { field: 'new_password' });
      }

      const diperbarui = db.updateUserPassword(req.pengguna.id, hashPassword(sandiBaru));
      if (req.token && req.sesi) {
        db.revokeToken(hashToken(req.token), req.sesi.exp);
      }

      const { token, payload } = tokenService.buatTokenSesi(diperbarui);
      setSessionCookie(req, res, token, config.AUTH_TTL_MS);

      res.json({
        status: 'success',
        message: punyaSandiManual
          ? 'Password berhasil diperbarui.'
          : 'Password manual berhasil dibuat. Sekarang kamu juga bisa masuk dengan email & password.',
        token,
        kedaluwarsa: new Date(payload.exp).toISOString(),
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter, publikPengguna };
