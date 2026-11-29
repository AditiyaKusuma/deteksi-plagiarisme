'use strict';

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

  function ringkasAktivitasPengguna(semuaHasil) {
    const peta = new Map();

    semuaHasil.forEach((rekaman) => {
      const meta = rekaman.document_metadata || {};
      const kunci = String(meta.user_id || meta.nim || '');
      if (!kunci) return;

      const tambahkan = (key) => {
        if (!key) return;
        const data = peta.get(key) || {
          jumlah_dokumen: 0,
          jumlah_pemeriksaan: 0,
          total_skor: 0,
          terakhir: null,
        };
        data.jumlah_dokumen += 1;
        if (typeof rekaman.overall_similarity_score === 'number') {
          data.jumlah_pemeriksaan += 1;
          data.total_skor += rekaman.overall_similarity_score;
        }
        const waktu = rekaman.created_at || null;
        if (waktu && (!data.terakhir || waktu > data.terakhir)) data.terakhir = waktu;
        peta.set(key, data);
      };

      if (meta.user_id) tambahkan(`uid:${meta.user_id}`);
      if (meta.nim) tambahkan(`nim:${meta.nim}`);
    });

    return peta;
  }

  /* ------------------- GET /api/admin/users (UC-09) ------------------------ */
  router.get('/admin/users', wajibLogin, wajibAdmin, (req, res) => {
    const kataKunci = ambilField(req.query, 'q').toLowerCase();
    const peran     = ambilField(req.query, 'peran', 'role');
    const status    = ambilField(req.query, 'status');
    const urut      = ambilField(req.query, 'urut', 'sort').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset    = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const semuaPengguna = db.listUsers();
    const semuaHasil = db.listResults();
    const aktivitas = ringkasAktivitasPengguna(semuaHasil);

    let data = semuaPengguna.map((pengguna) => {
      const ringkas = aktivitas.get(`uid:${pengguna.id}`)
        || (pengguna.nim ? aktivitas.get(`nim:${pengguna.nim}`) : null)
        || null;
      return {
        ...publikPengguna(pengguna),
        jumlah_dokumen: ringkas ? ringkas.jumlah_dokumen : 0,
        jumlah_pemeriksaan: ringkas ? ringkas.jumlah_pemeriksaan : 0,
        rata_rata_skor: ringkas && ringkas.jumlah_pemeriksaan
          ? Math.round(ringkas.total_skor / ringkas.jumlah_pemeriksaan) : null,
        terakhir_memeriksa: ringkas ? ringkas.terakhir : null,
      };
    });

    if (peran) {
      data = data.filter((u) => String(u.peran).toLowerCase() === peran.toLowerCase());
    }
    if (status) {
      data = data.filter((u) => String(u.status).toLowerCase() === status.toLowerCase());
    }
    if (kataKunci) {
      data = data.filter((u) => [u.nama, u.email, u.nim, u.peran, u.status]
        .some((nilai) => String(nilai || '').toLowerCase().includes(kataKunci)));
    }

    if (urut === 'nama') {
      data.sort((a, b) => String(a.nama).localeCompare(String(b.nama)));
    } else if (urut === 'dokumen') {
      data.sort((a, b) => b.jumlah_dokumen - a.jumlah_dokumen);
    } else if (urut === 'terakhir') {
      data.sort((a, b) => String(b.terakhir_memeriksa || '').localeCompare(String(a.terakhir_memeriksa || '')));
    } else {
      data.sort((a, b) => String(b.dibuat || '').localeCompare(String(a.dibuat || '')));
    }

    const halaman = data.slice(offset, offset + limit);
    res.set('X-Total-Count', String(data.length));
    res.json({
      status: 'success',
      total: data.length,
      count: halaman.length,
      limit,
      offset,
      ringkasan: {
        mahasiswa: semuaPengguna.filter((u) => u.peran === config.PERAN_MAHASISWA).length,
        administrator: semuaPengguna.filter((u) => u.peran === config.PERAN_ADMIN).length,
        aktif: semuaPengguna.filter((u) => u.status === config.STATUS_AKTIF).length,
        premium: semuaPengguna.filter((u) => paymentService.isUserPremium(u)).length,
      },
      data: halaman,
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
    const kataKunci = ambilField(req.query, 'q').toLowerCase();
    const nim       = ambilField(req.query, 'nim');
    const jenis     = ambilField(req.query, 'jenis_dokumen', 'jenis').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset    = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    let data = db.listResults().map((rekaman) => {
      const meta = rekaman.document_metadata || {};
      const berkas = rekaman.berkas || {};
      return {
        id: rekaman.id || null,
        nim: meta.nim || null,
        nama: meta.nama || null,
        judul: meta.judul || null,
        jenis_dokumen: meta.jenis_dokumen || null,
        berkas: {
          nama_asli: berkas.nama_asli || null,
          ekstensi: berkas.ekstensi || null,
          mime_type: berkas.mime_type || null,
          ukuran: berkas.ukuran || null,
          ukuran_byte: typeof berkas.ukuran_byte === 'number' ? berkas.ukuran_byte : null,
        },
        skor: typeof rekaman.overall_similarity_score === 'number'
          ? rekaman.overall_similarity_score : null,
        klasifikasi: rekaman.classification_level || null,
        jumlah_temuan: Array.isArray(rekaman.flagged_passages) ? rekaman.flagged_passages.length : 0,
        diunggah_pada: rekaman.created_at || null,
        diperiksa: typeof rekaman.overall_similarity_score === 'number',
        analysis_engine: rekaman.analysis_engine || null,
      };
    });

    if (nim) {
      data = data.filter((d) => String(d.nim || '') === nim);
    }
    if (jenis) {
      data = data.filter((d) => String(d.jenis_dokumen || '').toLowerCase().includes(jenis));
    }
    if (kataKunci) {
      data = data.filter((d) => [d.judul, d.nama, d.nim, d.jenis_dokumen, d.berkas.nama_asli]
        .some((nilai) => String(nilai || '').toLowerCase().includes(kataKunci)));
    }

    data.sort((a, b) => String(b.diunggah_pada || '').localeCompare(String(a.diunggah_pada || '')));

    const halaman = data.slice(offset, offset + limit);
    const totalUkuran = data.reduce((jumlah, d) => jumlah + (d.berkas.ukuran_byte || 0), 0);

    res.set('X-Total-Count', String(data.length));
    res.json({
      status: 'success',
      total: data.length,
      count: halaman.length,
      limit,
      offset,
      jumlah_byte_total: totalUkuran,
      jumlah_terbaca_total: ukuranTerbaca(totalUkuran),
      data: halaman,
    });
  });

  /* ----------------- GET /api/admin/histories (UC-11) ---------------------- */
  router.get('/admin/histories', wajibLogin, wajibAdmin, (req, res) => {
    const { total, limit, offset, data } = db.queryResults(req.query);
    const semuaHasil = db.listResults();

    const skor = semuaHasil
      .map((r) => r.overall_similarity_score)
      .filter((n) => typeof n === 'number');

    res.set('X-Total-Count', String(total));
    res.json({
      status: 'success',
      total,
      count: data.length,
      limit,
      offset,
      ringkasan_klasifikasi: {
        Tinggi: semuaHasil.filter((r) => r.classification_level === 'Tinggi').length,
        Sedang: semuaHasil.filter((r) => r.classification_level === 'Sedang').length,
        Rendah: semuaHasil.filter((r) => r.classification_level === 'Rendah').length,
      },
      rata_rata_skor: skor.length
        ? Math.round(skor.reduce((jumlah, n) => jumlah + n, 0) / skor.length) : null,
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

  return router;
}

module.exports = { createAdminRouter };
