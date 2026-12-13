'use strict';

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
    paket: isPremium ? 'Premium' : 'Gratis',
    is_premium: isPremium,
    premium_berakhir: isPremium ? user.premium_berakhir : null,
    dibuat: user.dibuat || null,
    terakhir_masuk: user.terakhir_masuk || null,
  };
}

function createAuthRouter({ config, db, tokenService, authMiddleware, authLimiter, registerLimiter }) {
  const router = express.Router();
  const { wajibLogin } = authMiddleware;
  const limiterDaftar = registerLimiter || authLimiter;

  function cekDefaultPasswordWarning(user) {
    if (!user || user.peran !== config.PERAN_ADMIN) return false;
    return periksaPassword('admin123', user.password_hash);
  }

  async function buatResponsLogin(req, res, pengguna, extra = {}, statusCode = 200) {
    const sekarang = new Date().toISOString();
    await db.updateLastLogin(pengguna.id, sekarang);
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

  /* -------------------- POST /api/auth/register (UC-01) -------------------- */
  router.post('/auth/register', limiterDaftar, async (req, res, next) => {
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
      if (await db.findUserByEmail(email)) {
        throw new AppError(409, `Email ${email} sudah terdaftar. `
          + 'Silakan masuk atau gunakan email lain.', { email });
      }

      const pengguna = await db.createUser({
        id: buatIdPengguna(),
        nama,
        nim: nim || null,
        email,
        password_hash: hashPassword(sandi),
        peran: config.PERAN_MAHASISWA,
        status: config.STATUS_AKTIF,
        dibuat: new Date().toISOString(),
        terakhir_masuk: null,
      });

      console.log(`[auth] pendaftaran baru: ${pengguna.email} (${pengguna.peran})`);

      return res.status(201).json({
        status: 'success',
        message: 'Pendaftaran berhasil. Silakan masuk dengan akun barumu.',
        user: publikPengguna(pengguna),
      });
    } catch (err) {
      return next(err);
    }
  });

  /* --------------------- POST /api/auth/login (UC-02) ---------------------- */
  router.post('/auth/login', authLimiter, async (req, res, next) => {
    try {
      const body  = req.body || {};
      const email = ambilField(body, 'email', 'surel', 'username').toLowerCase();
      const sandi = String(body.password === undefined ? (body.sandi || body.kata_sandi || '') : body.password);
      const peranDiminta = ambilField(body, 'peran', 'role').toLowerCase();

      if (!email || !sandi) {
        throw new AppError(400, 'Field "email" dan "password" wajib diisi.');
      }

      const pengguna = await db.findUserByEmail(email);

      if (!pengguna || !periksaPassword(sandi, pengguna.password_hash)) {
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
      return await buatResponsLogin(req, res, pengguna);
    } catch (err) {
      return next(err);
    }
  });

  /* ----------------------- POST /api/auth/logout --------------------------- */
  router.post('/auth/logout', async (req, res, next) => {
    try {
      const token = authMiddleware.ambilTokenPermintaan(req);
      const payload = token ? tokenService.bacaTokenSesi(token) : null;
      if (token && payload) {
        await db.revokeToken(hashToken(token), payload.exp);
      }
      clearSessionCookie(req, res);
      return res.json({ status: 'success', message: 'Berhasil keluar dari sesi.' });
    } catch (err) {
      return next(err);
    }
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
  router.patch('/auth/profile', wajibLogin, async (req, res, next) => {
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

      const diperbarui = await db.updateUserProfile(req.pengguna.id, { nama, nim: nimRaw || null });
      return res.json({
        status: 'success',
        message: 'Profil akun berhasil diperbarui.',
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ---------------------- PATCH /api/auth/password ------------------------- */
  router.patch('/auth/password', wajibLogin, authLimiter, async (req, res, next) => {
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
      const diperbarui = await db.updateUserPassword(req.pengguna.id, hashPassword(sandiBaru), tokenValidAfter);
      if (req.token && req.sesi) {
        await db.revokeToken(hashToken(req.token), req.sesi.exp);
      }

      const { token, payload } = tokenService.buatTokenSesi(diperbarui);
      setSessionCookie(req, res, token, config.AUTH_TTL_MS);

      return res.json({
        status: 'success',
        message: 'Password berhasil diperbarui.',
        token,
        kedaluwarsa: new Date(payload.exp).toISOString(),
        default_password_warning: cekDefaultPasswordWarning(diperbarui),
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createAuthRouter, publikPengguna, setSessionCookie };
