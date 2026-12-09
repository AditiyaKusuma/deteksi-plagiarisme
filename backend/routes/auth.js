'use strict';

const crypto = require('crypto');
const express = require('express');
const { AppError } = require('../utils/errors');
const { ambilField, buatIdPengguna } = require('../utils/helpers');
const { hashPassword, periksaPassword, hashToken } = require('../utils/security');
const { SESSION_COOKIE_NAME } = require('../middlewares/auth');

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
    email_verified: user.email_verified !== false,
    paket: isPremium ? 'Premium' : 'Gratis',
    is_premium: isPremium,
    premium_berakhir: isPremium ? user.premium_berakhir : null,
    dibuat: user.dibuat || null,
    terakhir_masuk: user.terakhir_masuk || null,
  };
}

function buatTokenAcak() {
  return crypto.randomBytes(32).toString('base64url');
}

function createAuthRouter({ config, db, tokenService, authMiddleware, authLimiter, mailerService }) {
  const router = express.Router();
  const { wajibLogin } = authMiddleware;

  function cekDefaultPasswordWarning(user) {
    if (!user || user.peran !== config.PERAN_ADMIN) return false;
    return periksaPassword('admin123', user.password_hash);
  }

  function buatResponsLogin(req, res, pengguna, extra = {}, statusCode = 200) {
    const sekarang = new Date().toISOString();
    db.updateLastLogin(pengguna.id, sekarang);
    const updatedUser = { ...pengguna, terakhir_masuk: sekarang };

    const { token, payload } = tokenService.buatTokenSesi(updatedUser);
    setSessionCookie(req, res, token, config.AUTH_TTL_MS);
    const defaultPasswordWarning = cekDefaultPasswordWarning(updatedUser);

    return res.status(statusCode).json({
      status: 'success',
      message: extra.message || `Selamat datang, ${updatedUser.nama}.`,
      token,
      tipe: 'Bearer',
      kedaluwarsa: new Date(payload.exp).toISOString(),
      default_password_warning: defaultPasswordWarning,
      user: publikPengguna(updatedUser),
      sesi: {
        nama: updatedUser.nama,
        nim: updatedUser.nim || '',
        email: updatedUser.email,
        peran: updatedUser.peran,
        masuk: new Date(payload.iat).toISOString(),
      },
      ...extra,
    });
  }

  async function terbitkanTokenVerifikasi(pengguna) {
    const rawToken = buatTokenAcak();
    const tokenHash = hashToken(rawToken);
    const ttlJam = config.EMAIL_VERIFY_TTL_HOURS || 24;
    const sekarang = new Date();
    const expiresAt = new Date(sekarang.getTime() + ttlJam * 3600 * 1000).toISOString();
    const id = `EVF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    db.createEmailVerificationToken({
      id,
      user_id: pengguna.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      created_at: sekarang.toISOString(),
    });

    const verifyUrl = `${config.APP_PUBLIC_URL}/verifikasi-email?token=${encodeURIComponent(rawToken)}`;
    if (mailerService) {
      await mailerService.sendVerificationEmail({
        to: pengguna.email,
        nama: pengguna.nama,
        token: rawToken,
        verifyUrl,
        expiresHours: ttlJam,
      });
    }
  }

  /* -------------------- POST /api/auth/register (UC-01) -------------------- */
  router.post('/auth/register', authLimiter, async (req, res, next) => {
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

      const perluVerifikasi = Boolean(config.EMAIL_VERIFICATION_REQUIRED);
      const pengguna = db.createUser({
        id: buatIdPengguna(),
        nama,
        nim: nim || null,
        email,
        password_hash: hashPassword(sandi),
        peran: config.PERAN_MAHASISWA,
        status: config.STATUS_AKTIF,
        email_verified: !perluVerifikasi,
        dibuat: new Date().toISOString(),
        terakhir_masuk: null,
      });

      if (perluVerifikasi) {
        await terbitkanTokenVerifikasi(pengguna);
      }

      console.log(`[auth] pendaftaran baru: ${pengguna.email} (${pengguna.peran})`
        + (perluVerifikasi ? ' [menunggu verifikasi email]' : ''));

      return res.status(201).json({
        status: 'success',
        verification_required: perluVerifikasi,
        message: perluVerifikasi
          ? 'Pendaftaran berhasil. Silakan verifikasi emailmu terlebih dahulu sebelum masuk.'
          : 'Pendaftaran berhasil. Silakan masuk dengan akun barumu.',
        user: publikPengguna(pengguna),
      });
    } catch (err) {
      return next(err);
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

      if (!pengguna || !periksaPassword(sandi, pengguna.password_hash)) {
        console.warn(`[auth] gagal masuk: ${email || '(email kosong)'}`);
        throw new AppError(401, 'Data akun tidak sesuai. Periksa kembali email dan password.');
      }
      if (String(pengguna.status) !== config.STATUS_AKTIF) {
        throw new AppError(403, 'Akun ini sedang tidak aktif. Hubungi Administrator.');
      }
      if (config.EMAIL_VERIFICATION_REQUIRED && pengguna.email_verified === false) {
        throw new AppError(
          403,
          'Email akunmu belum diverifikasi. Periksa kotak masuk atau kirim ulang tautan verifikasi email.',
          { code: 'EMAIL_NOT_VERIFIED', email: pengguna.email },
        );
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

  /* ------------------ POST /api/auth/forgot-password ----------------------- */
  router.post('/auth/forgot-password', authLimiter, async (req, res, next) => {
    try {
      const email = ambilField(req.body, 'email', 'surel').toLowerCase();
      if (!config.RE_EMAIL.test(email)) {
        throw new AppError(400, 'Field "email" tidak berformat email yang sah.', { field: 'email' });
      }

      const pengguna = db.findUserByEmail(email);
      if (pengguna && String(pengguna.status) === config.STATUS_AKTIF) {
        const rawToken = buatTokenAcak();
        const tokenHash = hashToken(rawToken);
        const ttlMenit = config.PASSWORD_RESET_TTL_MIN || 30;
        const sekarang = new Date();
        const expiresAt = new Date(sekarang.getTime() + ttlMenit * 60 * 1000).toISOString();
        const id = `RST-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

        db.createPasswordResetToken({
          id,
          user_id: pengguna.id,
          token_hash: tokenHash,
          expires_at: expiresAt,
          created_at: sekarang.toISOString(),
        });

        const resetUrl = `${config.APP_PUBLIC_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;
        if (mailerService) {
          await mailerService.sendPasswordResetEmail({
            to: pengguna.email,
            nama: pengguna.nama,
            token: rawToken,
            resetUrl,
            expiresMinutes: ttlMenit,
          });
        }
        console.log(`[auth] permintaan reset password diterbitkan untuk ${pengguna.email}`);
      }

      // Respons generik yang sama untuk email terdaftar maupun tidak (mencegah enumerasi akun)
      return res.json({
        status: 'success',
        message: 'Jika email terdaftar dan aktif, tautan reset password telah dikirim. Periksa kotak masukmu.',
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ------------------- POST /api/auth/reset-password ----------------------- */
  router.post('/auth/reset-password', authLimiter, (req, res, next) => {
    try {
      const body = req.body || {};
      const rawToken = String(body.token || '').trim();
      const sandiBaru = String(body.new_password ?? body.password ?? body.password_baru ?? '');

      if (!rawToken) {
        throw new AppError(400, 'Token reset password wajib diisi.', { field: 'token' });
      }
      if (sandiBaru.length < 8) {
        throw new AppError(400, 'Password baru minimal 8 karakter.', { field: 'new_password' });
      }

      const record = db.findPasswordResetTokenByHash(hashToken(rawToken));
      if (!record) {
        throw new AppError(400, 'Token reset password tidak valid.', { code: 'INVALID_RESET_TOKEN' });
      }
      if (record.used_at) {
        throw new AppError(400, 'Token reset password sudah pernah digunakan. Silakan minta tautan baru.', {
          code: 'RESET_TOKEN_USED',
        });
      }
      if (new Date(record.expires_at).getTime() <= Date.now()) {
        throw new AppError(400, 'Token reset password sudah kedaluwarsa. Silakan minta tautan baru.', {
          code: 'RESET_TOKEN_EXPIRED',
        });
      }

      const pengguna = db.findUserById(record.user_id);
      if (!pengguna) {
        throw new AppError(404, 'Akun pemilik token tidak ditemukan.');
      }

      const sekarangIso = new Date().toISOString();
      const tokenValidAfter = Math.max(Date.now(), Number(pengguna.token_valid_after) || 0) + 1;
      db.withTransaction(() => {
        db.updateUserPassword(pengguna.id, hashPassword(sandiBaru), tokenValidAfter);
        db.markPasswordResetTokenUsed(record.id, sekarangIso);
      });
      clearSessionCookie(req, res);

      console.log(`[auth] password direset untuk ${pengguna.email}; seluruh sesi lama dicabut.`);
      return res.json({
        status: 'success',
        message: 'Password berhasil diatur ulang. Seluruh sesi lama telah dicabut; silakan masuk dengan password baru.',
      });
    } catch (err) {
      return next(err);
    }
  });

  /* -------------------- POST /api/auth/verify-email ------------------------ */
  router.post('/auth/verify-email', authLimiter, (req, res, next) => {
    try {
      const rawToken = String((req.body && req.body.token) || req.query?.token || '').trim();
      if (!rawToken) {
        throw new AppError(400, 'Token verifikasi email wajib diisi.', { field: 'token' });
      }

      const record = db.findEmailVerificationTokenByHash(hashToken(rawToken));
      if (!record) {
        throw new AppError(400, 'Token verifikasi email tidak valid.', { code: 'INVALID_VERIFY_TOKEN' });
      }
      if (record.used_at) {
        throw new AppError(400, 'Token verifikasi email sudah pernah digunakan.', { code: 'VERIFY_TOKEN_USED' });
      }
      if (new Date(record.expires_at).getTime() <= Date.now()) {
        throw new AppError(400, 'Token verifikasi email sudah kedaluwarsa. Silakan kirim ulang verifikasi.', {
          code: 'VERIFY_TOKEN_EXPIRED',
        });
      }

      const pengguna = db.findUserById(record.user_id);
      if (!pengguna) {
        throw new AppError(404, 'Akun pemilik token tidak ditemukan.');
      }

      const sekarangIso = new Date().toISOString();
      let diperbarui;
      db.withTransaction(() => {
        diperbarui = db.setUserEmailVerified(pengguna.id, true);
        db.markEmailVerificationTokenUsed(record.id, sekarangIso);
      });

      console.log(`[auth] email terverifikasi: ${diperbarui.email}`);
      return res.json({
        status: 'success',
        message: 'Email berhasil diverifikasi. Kamu sekarang dapat masuk ke akunmu.',
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ----------------- POST /api/auth/resend-verification -------------------- */
  router.post('/auth/resend-verification', authLimiter, async (req, res, next) => {
    try {
      const email = ambilField(req.body, 'email', 'surel').toLowerCase();
      if (!config.RE_EMAIL.test(email)) {
        throw new AppError(400, 'Field "email" tidak berformat email yang sah.', { field: 'email' });
      }

      const pengguna = db.findUserByEmail(email);
      if (pengguna && String(pengguna.status) === config.STATUS_AKTIF && pengguna.email_verified === false) {
        await terbitkanTokenVerifikasi(pengguna);
        console.log(`[auth] kirim ulang verifikasi email untuk ${pengguna.email}`);
      }

      return res.json({
        status: 'success',
        message: 'Jika email terdaftar dan belum terverifikasi, tautan verifikasi baru telah dikirim.',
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
      default_password_warning: cekDefaultPasswordWarning(req.pengguna),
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

      if (!sandiLama || !sandiBaru) {
        throw new AppError(400, 'Password saat ini dan password baru wajib diisi.');
      }
      if (!periksaPassword(sandiLama, req.pengguna.password_hash)) {
        throw new AppError(401, 'Password saat ini tidak sesuai.', { field: 'current_password' });
      }
      if (sandiBaru.length < 8) {
        throw new AppError(400, 'Password baru minimal 8 karakter.', { field: 'new_password' });
      }
      if (sandiBaru === sandiLama) {
        throw new AppError(400, 'Password baru harus berbeda dari password saat ini.', { field: 'new_password' });
      }

      const tokenValidAfter = Math.max(Date.now(), Number(req.pengguna.token_valid_after) || 0) + 1;
      const diperbarui = db.updateUserPassword(req.pengguna.id, hashPassword(sandiBaru), tokenValidAfter);
      if (req.token && req.sesi) {
        db.revokeToken(hashToken(req.token), req.sesi.exp);
      }

      const { token, payload } = tokenService.buatTokenSesi(diperbarui);
      setSessionCookie(req, res, token, config.AUTH_TTL_MS);

      res.json({
        status: 'success',
        message: 'Password berhasil diperbarui.',
        token,
        kedaluwarsa: new Date(payload.exp).toISOString(),
        default_password_warning: cekDefaultPasswordWarning(diperbarui),
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter, publikPengguna };
