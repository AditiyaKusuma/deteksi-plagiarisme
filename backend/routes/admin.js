'use strict';

const crypto = require('crypto');
const express = require('express');
const { AppError } = require('../utils/errors');
const { ambilField, ukuranTerbaca } = require('../utils/helpers');
const { publikPengguna } = require('./auth');

function createAdminRouter({
  config,
  db,
  authMiddleware,
  uploadLimiter,
  aiConfigService,
  llmService,
  paymentService,
}) {
  const router = express.Router();
  const { wajibLogin, wajibAdmin } = authMiddleware;

  function catatAudit(req, { aksi, targetType = null, targetId = null, detail = null }) {
    try {
      const id = `AUD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      db.createAuditLog({
        id,
        actor_id: req.pengguna?.id || null,
        actor_email: req.pengguna?.email || null,
        aksi,
        target_type: targetType,
        target_id: targetId ? String(targetId) : null,
        detail,
        ip_address: req.ip || null,
        created_at: new Date().toISOString(),
      });
    } catch {
      /* jangan menggagalkan aksi utama bila log gagal */
    }
  }

  /* ------------------- GET /api/admin/users (UC-09) ------------------------ */
  router.get('/admin/users', wajibLogin, wajibAdmin, (req, res) => {
    const result = db.queryAdminUsers(req.query);
    const data = result.data.map((entry) => ({
      ...publikPengguna(entry.user),
      jumlah_dokumen: entry.jumlah_dokumen,
      jumlah_pemeriksaan: entry.jumlah_pemeriksaan,
      rata_rata_skor: entry.rata_rata_skor,
      terakhir_memeriksa: entry.terakhir_memeriksa,
    }));

    res.set('X-Total-Count', String(result.total));
    res.json({
      status: 'success',
      total: result.total,
      count: data.length,
      limit: result.limit,
      offset: result.offset,
      ringkasan: result.ringkasan,
      data,
    });
  });

  /* ---------------- PATCH /api/admin/users/:id/status ---------------------- */
  router.patch('/admin/users/:id/status', wajibLogin, wajibAdmin, (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const target = db.findUserById(id);
      if (!target) {
        throw new AppError(404, `Pengguna dengan id "${id}" tidak ditemukan.`);
      }

      const raw = ambilField(req.body, 'status').toLowerCase();
      let statusBaru = null;
      if (raw === 'aktif') statusBaru = config.STATUS_AKTIF;
      else if (raw === 'nonaktif') statusBaru = config.STATUS_NONAKTIF;
      else {
        throw new AppError(400, 'Field "status" harus bernilai "Aktif" atau "Nonaktif".', { field: 'status' });
      }

      if (target.id === req.pengguna.id && statusBaru !== config.STATUS_AKTIF) {
        throw new AppError(400, 'Administrator tidak dapat menonaktifkan akunnya sendiri.');
      }

      const diperbarui = db.updateUserStatus(target.id, statusBaru);
      catatAudit(req, {
        aksi: 'USER_STATUS_UPDATED',
        targetType: 'user',
        targetId: diperbarui.id,
        detail: { email: diperbarui.email, status_lama: target.status, status_baru: statusBaru },
      });
      console.log(`[admin] status ${diperbarui.email} -> ${statusBaru} oleh ${req.pengguna.email}`);

      res.json({
        status: 'success',
        message: `Status akun ${diperbarui.nama} diperbarui menjadi ${statusBaru}.`,
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      next(err);
    }
  });

  /* ----------------- PATCH /api/admin/users/:id/role ----------------------- */
  router.patch('/admin/users/:id/role', wajibLogin, wajibAdmin, (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const target = db.findUserById(id);
      if (!target) {
        throw new AppError(404, `Pengguna dengan id "${id}" tidak ditemukan.`);
      }

      const raw = ambilField(req.body, 'peran', 'role').toLowerCase();
      let peranBaru = null;
      if (raw === 'mahasiswa') peranBaru = config.PERAN_MAHASISWA;
      else if (raw === 'administrator' || raw === 'admin') peranBaru = config.PERAN_ADMIN;
      else {
        throw new AppError(400, 'Field "peran" harus bernilai "Mahasiswa" atau "Administrator".', { field: 'peran' });
      }

      if (target.id === req.pengguna.id && peranBaru !== config.PERAN_ADMIN) {
        throw new AppError(400, 'Administrator tidak dapat menurunkan perannya sendiri.');
      }

      const diperbarui = db.updateUserRole(target.id, peranBaru);
      catatAudit(req, {
        aksi: 'USER_ROLE_UPDATED',
        targetType: 'user',
        targetId: diperbarui.id,
        detail: { email: diperbarui.email, peran_lama: target.peran, peran_baru: peranBaru },
      });
      console.log(`[admin] peran ${diperbarui.email} -> ${peranBaru} oleh ${req.pengguna.email}`);

      res.json({
        status: 'success',
        message: `Peran akun ${diperbarui.nama} diperbarui menjadi ${peranBaru}.`,
        user: publikPengguna(diperbarui),
      });
    } catch (err) {
      next(err);
    }
  });

  /* ------------ PATCH /api/admin/users/:id/subscription -------------------- */
  router.patch('/admin/users/:id/subscription', wajibLogin, wajibAdmin, (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const paket = ambilField(req.body, 'paket', 'tier', 'plan');
      const durasiHari = req.body && (req.body.durasi_hari ?? req.body.durasi ?? 30);

      const diperbarui = paymentService.adminUpdateUserSubscription(req.pengguna, id, {
        paket,
        durasi_hari: durasiHari,
      });
      const publik = publikPengguna(diperbarui);
      catatAudit(req, {
        aksi: 'USER_SUBSCRIPTION_UPDATED',
        targetType: 'user',
        targetId: diperbarui.id,
        detail: {
          email: diperbarui.email,
          paket: publik.paket,
          durasi_hari: publik.is_premium ? Number(durasiHari) || 30 : 0,
          premium_berakhir: publik.premium_berakhir,
        },
      });
      console.log(`[admin] langganan ${diperbarui.email} -> ${publik.paket} oleh ${req.pengguna.email}`);

      res.json({
        status: 'success',
        message: publik.is_premium
          ? `Akun ${diperbarui.nama} berhasil diaktifkan menjadi Premium.`
          : `Akun ${diperbarui.nama} dikembalikan ke paket Gratis.`,
        user: publik,
      });
    } catch (err) {
      next(err);
    }
  });

  /* ------------------- GET /api/admin/payments ----------------------------- */
  router.get('/admin/payments', wajibLogin, wajibAdmin, (req, res) => {
    const kataKunci = ambilField(req.query, 'q').toLowerCase();
    const status    = ambilField(req.query, 'status').toLowerCase();
    const metode    = ambilField(req.query, 'metode', 'method').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset    = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    paymentService.expireOverdueTransactions();
    const semua = db.listAllTransactions();
    let data = semua;

    if (status) {
      data = data.filter((t) => String(t.status || '').toLowerCase() === status);
    }
    if (metode) {
      data = data.filter((t) => String(t.metode || '').toLowerCase() === metode);
    }
    if (kataKunci) {
      data = data.filter((t) => [t.id, t.user_nama, t.user_email, t.user_nim, t.paket_nama, t.metode]
        .some((nilai) => String(nilai || '').toLowerCase().includes(kataKunci)));
    }

    const halaman = data.slice(offset, offset + limit);
    const lunas = semua.filter((t) => t.status === 'paid');
    const totalPendapatan = lunas.reduce((sum, t) => sum + (Number(t.nominal) || 0), 0);
    const semuaPengguna = db.listUsers();

    res.set('X-Total-Count', String(data.length));
    res.json({
      status: 'success',
      total: data.length,
      count: halaman.length,
      limit,
      offset,
      ringkasan: {
        total_transaksi: semua.length,
        total_pendapatan: totalPendapatan,
        lunas: lunas.length,
        menunggu_verifikasi: semua.filter((t) => t.status === 'waiting_verification').length,
        pending: semua.filter((t) => t.status === 'pending').length,
        expired: semua.filter((t) => t.status === 'expired').length,
        ditolak: semua.filter((t) => t.status === 'rejected').length,
        pengguna_premium: semuaPengguna.filter((u) => paymentService.isUserPremium(u)).length,
      },
      data: halaman,
    });
  });

  /* -------------- PATCH /api/admin/payments/:id/verify --------------------- */
  router.patch('/admin/payments/:id/verify', wajibLogin, wajibAdmin, (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const aksi = ambilField(req.body, 'aksi', 'action', 'status');
      const catatan = ambilField(req.body, 'catatan', 'catatan_admin', 'note');

      const result = paymentService.verifyManualTransaction(req.pengguna, id, { aksi, catatan });
      catatAudit(req, {
        aksi: result.transaction.status === 'paid' ? 'PAYMENT_APPROVED' : 'PAYMENT_REJECTED',
        targetType: 'transaction',
        targetId: result.transaction.id,
        detail: {
          user_email: result.user?.email || null,
          nominal: result.transaction.nominal,
          status: result.transaction.status,
          catatan: catatan || null,
        },
      });
      console.log(`[admin] verifikasi transaksi ${result.transaction.id} -> ${result.transaction.status} `
        + `oleh ${req.pengguna.email}`);

      res.json({
        status: 'success',
        message: result.transaction.status === 'paid'
          ? `Pembayaran ${result.transaction.id} disetujui. Akun Premium pengguna telah aktif.`
          : `Pembayaran ${result.transaction.id} ditolak.`,
        transaction: result.transaction,
        user: result.user ? publikPengguna(result.user) : null,
      });
    } catch (err) {
      next(err);
    }
  });

  /* ----------------- GET /api/admin/documents (UC-10) ---------------------- */
  router.get('/admin/documents', wajibLogin, wajibAdmin, (req, res) => {
    const result = db.queryAdminDocuments(req.query);

    res.set('X-Total-Count', String(result.total));
    res.json({
      status: 'success',
      total: result.total,
      count: result.data.length,
      limit: result.limit,
      offset: result.offset,
      jumlah_byte_total: result.jumlah_byte_total,
      jumlah_terbaca_total: ukuranTerbaca(result.jumlah_byte_total),
      ringkasan: result.ringkasan,
      data: result.data,
    });
  });

  /* ----------------- GET /api/admin/histories (UC-11) ---------------------- */
  router.get('/admin/histories', wajibLogin, wajibAdmin, (req, res) => {
    const { total, limit, offset, data } = db.queryResults(req.query);
    const summary = db.getHistorySummary(req.query);

    res.set('X-Total-Count', String(total));
    res.json({
      status: 'success',
      total,
      count: data.length,
      limit,
      offset,
      dokumen_unik: summary.dokumen_unik,
      ringkasan_klasifikasi: summary.ringkasan_klasifikasi,
      rata_rata_skor: summary.rata_rata_skor,
      data,
    });
  });

  /* ------------ GET & POST /api/admin/ai-config (UC-12, UC-13) ------------- */
  router.get('/admin/ai-config', wajibLogin, wajibAdmin, (req, res) => {
    res.json({
      status: 'success',
      tersimpan: aiConfigService.panelAiTersimpan(),
      catatan: 'Kunci API hanya disimpan di database server (data/ippl.db) dan '
        + 'dikirim kembali dalam bentuk tersamar.',
      config: aiConfigService.publikKonfigAi(),
    });
  });

  router.post('/admin/ai-config', wajibLogin, wajibAdmin, (req, res, next) => {
    try {
      const publicConfig = aiConfigService.updateKonfigAi(req.body || {}, req.pengguna.email);
      catatAudit(req, {
        aksi: 'AI_CONFIG_UPDATED',
        targetType: 'ai_config',
        targetId: '1',
        detail: {
          aktif: publicConfig.aktif,
          penyedia: publicConfig.penyedia,
          model: publicConfig.model,
          timeout: publicConfig.timeout,
          simpanRiwayat: publicConfig.simpanRiwayat,
        },
      });
      console.log(`[ai-config] disimpan oleh ${req.pengguna.email}: `
        + `${publicConfig.penyedia}/${publicConfig.model}, aktif=${publicConfig.aktif}`);

      res.json({
        status: 'success',
        message: 'Konfigurasi layanan AI berhasil disimpan.',
        catatan: 'Nilai ini tersimpan di sisi server; kunci API dikembalikan dalam bentuk tersamar.',
        config: publicConfig,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/ai-config/test', wajibLogin, wajibAdmin, uploadLimiter, async (req, res, next) => {
    try {
      const k = aiConfigService.konfigLlm();

      if (!k.aktif) {
        throw new AppError(400,
          'Layanan AI sedang nonaktif. Aktifkan lalu simpan konfigurasi terlebih dahulu.',
          { field: 'aktif' });
      }
      if (k.butuhKunci && !k.apiKey) {
        throw new AppError(400,
          'Kunci API belum diisi pada konfigurasi layanan AI.',
          { field: 'apiKey' });
      }

      const mulai = Date.now();
      const keluaran = await llmService.panggilLLM({
        system: 'Anda alat uji koneksi. Balas HANYA dengan JSON: {"ok": true}.',
        user: 'Balas dengan {"ok": true}.',
      });

      res.json({
        status: 'success',
        terhubung: true,
        message: 'Layanan AI dapat dihubungi.',
        catatan: `Model ${keluaran.model} merespons dalam ${Date.now() - mulai} ms `
          + `(penyedia ${k.penyedia}${k.dariPanel ? ', dari panel Admin' : ', dari .env'}).`,
        penyedia: k.penyedia,
        model: keluaran.model,
        endpoint_host: aiConfigService.hostLLM(),
        durasi_ms: Date.now() - mulai,
        json_mode: keluaran.json_mode,
        percobaan: keluaran.percobaan,
      });
    } catch (err) {
      next(err);
    }
  });

  /* ------------ GET & PATCH /api/admin/plans & payment-settings ------------ */
  router.get('/admin/plans', wajibLogin, wajibAdmin, (req, res) => {
    res.json({
      status: 'success',
      data: db.listAllPlans(),
    });
  });

  router.patch('/admin/plans/:kode', wajibLogin, wajibAdmin, (req, res, next) => {
    try {
      const kode = String(req.params.kode || '').trim().toLowerCase();
      const updated = paymentService.adminUpdatePlan(kode, req.body || {});
      catatAudit(req, {
        aksi: 'PLAN_UPDATED',
        targetType: 'plan',
        targetId: updated.kode,
        detail: {
          nama: updated.nama,
          harga: updated.harga,
          durasi_hari: updated.durasi_hari,
          kuota_bulanan: updated.kuota_bulanan,
          maks_ukuran_mb: updated.maks_ukuran_mb,
          aktif: updated.aktif,
        },
      });
      res.json({
        status: 'success',
        message: `Paket "${updated.nama}" berhasil diperbarui.`,
        plan: updated,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/payment-settings', wajibLogin, wajibAdmin, (req, res) => {
    res.json({
      status: 'success',
      settings: paymentService.getEffectivePaymentSettings(),
    });
  });

  router.patch('/admin/payment-settings', wajibLogin, wajibAdmin, (req, res, next) => {
    try {
      const updated = paymentService.adminUpdatePaymentSettings(req.pengguna, req.body || {});
      catatAudit(req, {
        aksi: 'PAYMENT_SETTINGS_UPDATED',
        targetType: 'payment_settings',
        targetId: '1',
        detail: {
          manual_aktif: updated.manual_aktif,
          bank_name: updated.bank_name,
          bank_account: updated.bank_account,
          expiry_hours: updated.expiry_hours,
        },
      });
      res.json({
        status: 'success',
        message: 'Pengaturan rekening dan metode pembayaran berhasil disimpan.',
        settings: updated,
      });
    } catch (err) {
      next(err);
    }
  });

  /* -------------------- GET /api/admin/audit-logs -------------------------- */
  router.get('/admin/audit-logs', wajibLogin, wajibAdmin, (req, res) => {
    const result = db.queryAuditLogs(req.query);
    res.set('X-Total-Count', String(result.total));
    res.json({
      status: 'success',
      total: result.total,
      count: result.data.length,
      limit: result.limit,
      offset: result.offset,
      aksi_tersedia: result.aksi_tersedia,
      data: result.data,
    });
  });

  return router;
}

module.exports = { createAdminRouter };
