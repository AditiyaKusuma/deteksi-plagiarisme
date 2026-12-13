'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../utils/errors');
const { ambilField, hapusBerkas } = require('../utils/helpers');
const { publikPengguna, setSessionCookie } = require('./auth');

function createPaymentsRouter({
  config,
  db,
  tokenService,
  authMiddleware,
  uploadMiddleware,
  paymentService,
}) {
  const router = express.Router();
  const { wajibLogin } = authMiddleware;
  const { terimaBukti } = uploadMiddleware;

  /* ------------------------- GET /api/plans -------------------------------- */
  router.get('/plans', async (req, res, next) => {
    try {
      const plans = paymentService.normalizePlansForRuntime(await db.listPlans());
      return res.json({
        status: 'success',
        plans,
        payment_config: await paymentService.getPublicPaymentConfig(),
        storage_persistent: config.STORAGE_PERSISTENT,
        storage_mode: config.STORAGE_MODE,
        is_vercel: Boolean(config.IS_VERCEL),
      });
    } catch (err) {
      return next(err);
    }
  });

  /* --------------------- GET /api/subscription/me -------------------------- */
  router.get('/subscription/me', wajibLogin, async (req, res, next) => {
    try {
      const subscription = await paymentService.getSubscriptionStatus(req.pengguna);
      const plans = paymentService.normalizePlansForRuntime(await db.listPlans());
      return res.json({
        status: 'success',
        subscription,
        user: publikPengguna(req.pengguna),
        plans,
        payment_config: await paymentService.getPublicPaymentConfig(),
        async_upload_supported: !config.IS_VERCEL,
        storage_persistent: config.STORAGE_PERSISTENT,
        storage_mode: config.STORAGE_MODE,
        is_vercel: Boolean(config.IS_VERCEL),
      });
    } catch (err) {
      return next(err);
    }
  });

  /* --------------------- POST /api/payments/checkout ----------------------- */
  router.post('/payments/checkout', wajibLogin, async (req, res, next) => {
    try {
      const body = req.body || {};
      const paketKode = ambilField(body, 'paket_kode', 'paket', 'plan', 'plan_code');
      const metode = ambilField(body, 'metode', 'method', 'payment_method') || 'manual';

      const result = await paymentService.createCheckout(req.pengguna, {
        paket_kode: paketKode,
        metode,
      });

      console.log(`[payment] order baru ${result.transaction.id} (${result.transaction.paket_kode}, `
        + `${result.transaction.metode}, Rp${result.transaction.nominal}) oleh ${req.pengguna.email}`);

      return res.status(201).json({
        status: 'success',
        message: metode.toLowerCase() === 'midtrans'
          ? 'Transaksi Midtrans berhasil dibuat. Lanjutkan pembayaran pada jendela Midtrans.'
          : 'Invoice Transfer Manual berhasil dibuat. Silakan transfer dan unggah bukti pembayaran.',
        transaction: result.transaction,
        tx_proof: result.tx_proof || null,
        payment_config: result.payment_config,
      });
    } catch (err) {
      return next(err);
    }
  });

  /* --------------------- GET /api/payments/history ------------------------- */
  router.get('/payments/history', wajibLogin, async (req, res, next) => {
    try {
      await paymentService.expireOverdueTransactions({ userId: req.pengguna.id });
      const data = await db.listTransactionsByUser(req.pengguna.id);
      return res.json({
        status: 'success',
        total: data.length,
        data,
      });
    } catch (err) {
      return next(err);
    }
  });

  /* --------------------- POST /api/payments/webhook ------------------------ */
  // Endpoint callback dari Midtrans (tanpa wajibLogin, divalidasi dengan SHA-512 signature_key)
  router.post('/payments/webhook', async (req, res, next) => {
    try {
      const result = await paymentService.handleMidtransWebhook(req.body || {});
      console.log(`[payment] webhook Midtrans ${result.transaction.id} -> ${result.transaction.status}`
        + (result.alreadyPaid ? ' (idempotent)' : ''));

      return res.json({
        status: 'success',
        order_id: result.transaction.id,
        transaction_status: result.transaction.status,
      });
    } catch (err) {
      return next(err);
    }
  });

  /* ----------------------- GET /api/payments/:id --------------------------- */
  router.get('/payments/:id', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      await paymentService.expireOverdueTransactions({ txId: id });
      const tx = await db.findTransactionById(id);
      if (!tx) {
        return next(new AppError(404, `Transaksi "${id}" tidak ditemukan.`));
      }
      if (tx.user_id !== req.pengguna.id && req.pengguna.peran !== config.PERAN_ADMIN) {
        return next(new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.'));
      }

      return res.json({
        status: 'success',
        transaction: tx,
        payment_config: await paymentService.getPublicPaymentConfig(),
      });
    } catch (err) {
      return next(err);
    }
  });

  /* -------------------- POST /api/payments/:id/proof ----------------------- */
  router.post('/payments/:id/proof', wajibLogin, terimaBukti, async (req, res, next) => {
    const berkas = (req.files && req.files[0]) || null;
    try {
      const id = String(req.params.id || '').trim();
      const catatan = ambilField(req.body, 'catatan', 'catatan_pengguna', 'note');
      const updated = await paymentService.uploadManualProof(req.pengguna, id, berkas, catatan);
      console.log(`[payment] bukti bayar diunggah untuk ${updated.id} oleh ${req.pengguna.email}`);

      return res.json({
        status: 'success',
        message: 'Bukti pembayaran berhasil diunggah dan menunggu verifikasi Administrator.',
        transaction: updated,
      });
    } catch (err) {
      await hapusBerkas(berkas);
      return next(err);
    }
  });

  /* --------------------- GET /api/payments/:id/proof ----------------------- */
  router.get('/payments/:id/proof', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const tx = await db.findTransactionById(id);
      if (!tx) {
        return next(new AppError(404, `Transaksi "${id}" tidak ditemukan.`));
      }
      if (tx.user_id !== req.pengguna.id && req.pengguna.peran !== config.PERAN_ADMIN) {
        return next(new AppError(403, 'Akses ditolak: bukti pembayaran ini milik akun lain.'));
      }
      if (!tx.bukti || !tx.bukti.nama_tersimpan) {
        return next(new AppError(404, 'Bukti pembayaran belum diunggah untuk transaksi ini.'));
      }

      const namaFile = path.basename(tx.bukti.nama_tersimpan);
      const jalur = path.join(config.PROOF_DIR, namaFile);
      if (fs.existsSync(jalur)) {
        if (tx.bukti.mime_type) res.type(tx.bukti.mime_type);
        res.setHeader(
          'Content-Disposition',
          `inline; filename="${encodeURIComponent(tx.bukti.nama_asli || namaFile)}"`,
        );
        return res.sendFile(jalur);
      }

      const blob = typeof db.getFileBlob === 'function'
        ? await db.getFileBlob('proof', namaFile)
        : null;
      if (blob && blob.konten) {
        res.type(blob.mime_type || tx.bukti.mime_type || 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `inline; filename="${encodeURIComponent(tx.bukti.nama_asli || namaFile)}"`,
        );
        return res.send(blob.konten);
      }

      return next(new AppError(404, 'Berkas bukti pembayaran tidak ditemukan di penyimpanan server.'));
    } catch (err) {
      return next(err);
    }
  });

  /* --------------------- POST /api/payments/:id/sync ----------------------- */
  router.post('/payments/:id/sync', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const txProof = ambilField(req.body || {}, 'tx_proof', 'txProof') || null;
      const result = await paymentService.syncMidtransTransaction(req.pengguna, id, { txProof });
      const subscription = result.user
        ? await paymentService.getSubscriptionStatus(result.user)
        : null;

      // Perbarui cookie sesi bertanda tangan bila pembayaran lunas agar status Premium
      // ikut terbawa lintas-instance saat mode ephemeral.
      if (
        result.transaction.status === 'paid'
        && result.user
        && result.user.id === req.pengguna.id
        && tokenService
      ) {
        const refreshed = tokenService.buatTokenSesi(result.user);
        setSessionCookie(req, res, refreshed.token, config.AUTH_TTL_MS);
      }

      return res.json({
        status: 'success',
        message: result.message
          || (result.transaction.status === 'paid'
            ? 'Pembayaran terkonfirmasi! Akun Premium kamu sudah aktif.'
            : `Status transaksi saat ini: ${result.transaction.status}.`),
        transaction: result.transaction,
        user: result.user ? publikPengguna(result.user) : null,
        subscription,
      });
    } catch (err) {
      return next(err);
    }
  });

  /* -------------------- POST /api/payments/:id/cancel ---------------------- */
  router.post('/payments/:id/cancel', wajibLogin, async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const updated = await paymentService.cancelTransaction(req.pengguna, id);
      return res.json({
        status: 'success',
        message: `Transaksi ${updated.id} berhasil dibatalkan.`,
        transaction: updated,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createPaymentsRouter };
