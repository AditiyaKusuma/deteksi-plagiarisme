'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../utils/errors');
const { buatIdTransaksi, periodeBulanSekarang } = require('../utils/helpers');

const STATUS_TX = {
  PENDING: 'pending',
  WAITING_VERIFICATION: 'waiting_verification',
  PAID: 'paid',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
};

const MAGIC_SIGNATURES = {
  '.pdf': (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-',
  '.png': (buf) => buf.length >= 8
    && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47,
  '.jpg': (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  '.jpeg': (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  '.webp': (buf) => buf.length >= 12
    && buf.subarray(0, 4).toString('ascii') === 'RIFF'
    && buf.subarray(8, 12).toString('ascii') === 'WEBP',
};

function validasiMagicBukti(filePath, ekstensi) {
  const cek = MAGIC_SIGNATURES[ekstensi];
  if (!cek) return false;
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    return cek(header.subarray(0, bytesRead));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* abaikan */ }
    }
  }
}

function createPaymentService({ config, db, aiConfigService }) {
  function midtransSiap() {
    return Boolean(config.MIDTRANS_SERVER_KEY && config.MIDTRANS_CLIENT_KEY);
  }

  function isUserPremium(user, sekarang = new Date()) {
    if (!user) return false;
    if (user.paket !== config.PAKET_PREMIUM) return false;
    if (!user.premium_berakhir) return false;
    const berakhir = new Date(user.premium_berakhir);
    return !Number.isNaN(berakhir.getTime()) && berakhir.getTime() > sekarang.getTime();
  }

  function getPublicPaymentConfig() {
    const aktifMidtrans = midtransSiap();
    return {
      midtrans_aktif: aktifMidtrans,
      midtrans_is_production: config.MIDTRANS_IS_PRODUCTION,
      midtrans_client_key: aktifMidtrans ? config.MIDTRANS_CLIENT_KEY : '',
      midtrans_snap_script_url: `${config.MIDTRANS_SNAP_URL}/snap/snap.js`,
      manual_aktif: config.PAYMENT_MANUAL_ENABLED,
      rekening: {
        bank: config.PAYMENT_BANK_NAME,
        nomor: config.PAYMENT_BANK_ACCOUNT,
        atas_nama: config.PAYMENT_BANK_HOLDER,
        ewallet: config.PAYMENT_EWALLET_INFO,
      },
      batas_waktu_jam: config.PAYMENT_EXPIRY_HOURS,
    };
  }

  function getSubscriptionStatus(user, sekarang = new Date()) {
    const admin = Boolean(user && user.peran === config.PERAN_ADMIN);
    const premium = isUserPremium(user, sekarang);
    const periode = periodeBulanSekarang(sekarang);
    const terpakai = user ? db.countQuotaUsage(user.id, periode) : 0;

    const panelMaxMb = aiConfigService
      ? aiConfigService.konfigLlm().maksUkuranMb
      : config.MAKS_UKURAN_MB;
    const tierMaxMb = (premium || admin) ? config.PREMIUM_MAX_FILE_MB : config.FREE_MAX_FILE_MB;
    const maksUkuranMb = Math.min(tierMaxMb, panelMaxMb);

    const unlimited = premium || admin;
    const kuotaBulanan = unlimited ? null : config.FREE_QUOTA_PER_MONTH;
    const sisaKuota = unlimited ? null : Math.max(kuotaBulanan - terpakai, 0);
    const kuotaHabis = !unlimited && terpakai >= kuotaBulanan;

    let sisaHari = 0;
    if (premium && user.premium_berakhir) {
      const selisihMs = new Date(user.premium_berakhir).getTime() - sekarang.getTime();
      sisaHari = Math.max(Math.ceil(selisihMs / (24 * 3600 * 1000)), 0);
    }

    return {
      paket: premium ? config.PAKET_PREMIUM : config.PAKET_GRATIS,
      is_premium: premium,
      is_admin: admin,
      premium_berakhir: premium ? user.premium_berakhir : null,
      sisa_hari: sisaHari,
      periode_bulan: periode,
      kuota_bulanan: kuotaBulanan,
      terpakai_bulan_ini: terpakai,
      sisa_kuota: sisaKuota,
      kuota_habis: kuotaHabis,
      maks_ukuran_mb: maksUkuranMb,
      tier_maks_ukuran_mb: tierMaxMb,
      unlimited,
    };
  }

  function midtransAuthHeader() {
    const encoded = Buffer.from(`${config.MIDTRANS_SERVER_KEY}:`).toString('base64');
    return `Basic ${encoded}`;
  }

  async function requestMidtransSnap(tx, user) {
    const url = `${config.MIDTRANS_SNAP_URL}/snap/v1/transactions`;
    const payload = {
      transaction_details: {
        order_id: tx.id,
        gross_amount: tx.nominal,
      },
      item_details: [
        {
          id: tx.paket_kode,
          price: tx.nominal,
          quantity: 1,
          name: `${tx.paket_nama} (${tx.durasi_hari} Hari)`.slice(0, 50),
        },
      ],
      customer_details: {
        first_name: String(user.nama || 'Pengguna').slice(0, 50),
        email: user.email,
      },
      expiry: {
        unit: 'hour',
        duration: config.PAYMENT_EXPIRY_HOURS,
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: midtransAuthHeader(),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const body = await resp.json().catch(() => null);
      if (!resp.ok || !body || !body.token) {
        const detailPesan = (body && (body.error_messages?.join('; ') || body.status_message))
          || `HTTP ${resp.status}`;
        throw new AppError(502,
          `Gagal membuat transaksi Midtrans: ${detailPesan}. Kamu tetap dapat menggunakan Transfer Manual.`,
          { provider: 'midtrans', status: resp.status });
      }

      return {
        snap_token: String(body.token),
        payment_url: body.redirect_url ? String(body.redirect_url) : null,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(502,
        'Tidak dapat terhubung ke layanan Midtrans. Periksa koneksi internet atau gunakan Transfer Manual.',
        { provider: 'midtrans', cause: err.message });
    } finally {
      clearTimeout(timer);
    }
  }

  async function createCheckout(user, { paket_kode, metode }) {
    const kode = String(paket_kode || '').trim().toLowerCase();
    const metodeNorm = String(metode || '').trim().toLowerCase();

    const plan = db.findPlanByKode(kode);
    if (!plan || !plan.aktif) {
      throw new AppError(404, `Paket langganan "${kode}" tidak ditemukan.`, { field: 'paket_kode' });
    }
    if (plan.harga <= 0 || plan.durasi_hari <= 0) {
      throw new AppError(400, 'Paket Gratis tidak memerlukan pembayaran.', { field: 'paket_kode' });
    }

    if (!['midtrans', 'manual'].includes(metodeNorm)) {
      throw new AppError(400, 'Metode pembayaran harus bernilai "midtrans" atau "manual".', {
        field: 'metode',
      });
    }
    if (metodeNorm === 'midtrans' && !midtransSiap()) {
      throw new AppError(400,
        'Pembayaran Midtrans belum dikonfigurasi pada server (MIDTRANS_SERVER_KEY/CLIENT_KEY kosong). '
        + 'Silakan gunakan metode Transfer Manual.',
        { field: 'metode', midtrans_aktif: false });
    }
    if (metodeNorm === 'manual' && !config.PAYMENT_MANUAL_ENABLED) {
      throw new AppError(400, 'Metode Transfer Manual sedang dinonaktifkan oleh Administrator.', {
        field: 'metode',
      });
    }

    const sekarang = new Date();
    const kadaluarsa = new Date(sekarang.getTime() + config.PAYMENT_EXPIRY_HOURS * 3600 * 1000);
    const id = buatIdTransaksi(sekarang);

    let tx = db.createTransaction({
      id,
      user_id: user.id,
      paket_kode: plan.kode,
      paket_nama: plan.nama,
      nominal: plan.harga,
      durasi_hari: plan.durasi_hari,
      metode: metodeNorm,
      status: STATUS_TX.PENDING,
      kadaluarsa_pada: kadaluarsa.toISOString(),
      created_at: sekarang.toISOString(),
      updated_at: sekarang.toISOString(),
    });

    if (metodeNorm === 'midtrans') {
      try {
        const snap = await requestMidtransSnap(tx, user);
        tx = db.updateTransactionSnap(tx.id, {
          snap_token: snap.snap_token,
          payment_url: snap.payment_url,
          updated_at: new Date().toISOString(),
        });
      } catch (err) {
        db.updateTransactionStatus(tx.id, {
          status: STATUS_TX.CANCELLED,
          catatan_admin: 'Gagal membuat token Snap Midtrans.',
          updated_at: new Date().toISOString(),
        });
        throw err;
      }
    }

    return {
      transaction: tx,
      payment_config: getPublicPaymentConfig(),
    };
  }

  function uploadManualProof(user, txId, file, catatan) {
    const tx = db.findTransactionById(txId);
    if (!tx) {
      throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
    }
    if (tx.user_id !== user.id && user.peran !== config.PERAN_ADMIN) {
      throw new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.');
    }
    if (tx.metode !== 'manual') {
      throw new AppError(400, 'Unggah bukti pembayaran hanya berlaku untuk metode Transfer Manual.');
    }
    if (![STATUS_TX.PENDING, STATUS_TX.REJECTED].includes(tx.status)) {
      throw new AppError(400,
        `Transaksi berstatus "${tx.status}" tidak dapat menerima bukti pembayaran baru.`);
    }
    if (!file || !file.size) {
      throw new AppError(400, 'Berkas bukti pembayaran wajib diunggah (JPG, PNG, WEBP, atau PDF).');
    }

    const ekstensi = path.extname(file.originalname).toLowerCase();
    if (!validasiMagicBukti(file.path, ekstensi)) {
      throw new AppError(400,
        'Isi berkas bukti tidak sesuai format gambar (JPG/PNG/WEBP) atau PDF yang sah.');
    }

    // Hapus bukti lama jika unggah ulang setelah ditolak
    if (tx.bukti && tx.bukti.nama_tersimpan) {
      const jalurLama = path.join(config.PROOF_DIR, path.basename(tx.bukti.nama_tersimpan));
      fs.promises.unlink(jalurLama).catch(() => { /* abaikan */ });
    }

    const catatanBersih = String(catatan || '').trim().slice(0, 300) || null;
    const diperbarui = db.updateTransactionProof(tx.id, {
      status: STATUS_TX.WAITING_VERIFICATION,
      bukti_nama_asli: file.originalname,
      bukti_tersimpan: file.filename,
      bukti_mime: file.mimetype,
      bukti_ukuran_byte: file.size,
      catatan_pengguna: catatanBersih,
      updated_at: new Date().toISOString(),
    });

    return diperbarui;
  }

  function cancelTransaction(user, txId) {
    const tx = db.findTransactionById(txId);
    if (!tx) {
      throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
    }
    if (tx.user_id !== user.id && user.peran !== config.PERAN_ADMIN) {
      throw new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.');
    }
    if (![STATUS_TX.PENDING, STATUS_TX.WAITING_VERIFICATION, STATUS_TX.REJECTED].includes(tx.status)) {
      throw new AppError(400, `Transaksi berstatus "${tx.status}" tidak dapat dibatalkan.`);
    }

    return db.updateTransactionStatus(tx.id, {
      status: STATUS_TX.CANCELLED,
      updated_at: new Date().toISOString(),
    });
  }

  /**
   * Mengaktifkan atau memperpanjang masa aktif Premium secara atomik dan idempotent.
   * Jika transaksi sudah berstatus 'paid', tidak memperpanjang ulang.
   */
  function activatePremiumFromTransaction(txId, {
    actor = 'system',
    midtransStatus = null,
    midtransType = null,
    externalId = null,
    catatanAdmin = null,
  } = {}) {
    return db.withTransaction(() => {
      const tx = db.findTransactionById(txId);
      if (!tx) {
        throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
      }

      const pemilik = db.findUserById(tx.user_id);
      if (!pemilik) {
        throw new AppError(404, 'Akun pemilik transaksi tidak ditemukan.');
      }

      if (tx.status === STATUS_TX.PAID) {
        return { transaction: tx, user: pemilik, alreadyPaid: true };
      }

      const sekarang = new Date();
      const akhirLama = pemilik.premium_berakhir ? new Date(pemilik.premium_berakhir) : null;
      const basis = akhirLama && !Number.isNaN(akhirLama.getTime()) && akhirLama.getTime() > sekarang.getTime()
        ? akhirLama
        : sekarang;
      const berakhirBaru = new Date(basis.getTime() + tx.durasi_hari * 24 * 3600 * 1000);

      const userBaru = db.updateUserSubscription(pemilik.id, {
        paket: config.PAKET_PREMIUM,
        premium_berakhir: berakhirBaru.toISOString(),
      });

      const txBaru = db.updateTransactionStatus(tx.id, {
        status: STATUS_TX.PAID,
        midtrans_status: midtransStatus,
        midtrans_type: midtransType,
        external_id: externalId,
        catatan_admin: catatanAdmin,
        diverifikasi_oleh: actor,
        dibayar_pada: sekarang.toISOString(),
        updated_at: sekarang.toISOString(),
      });

      return { transaction: txBaru, user: userBaru, alreadyPaid: false };
    });
  }

  function verifyMidtransSignature(payload) {
    if (!config.MIDTRANS_SERVER_KEY) return false;
    const orderId = String(payload?.order_id || '');
    const statusCode = String(payload?.status_code || '');
    const grossAmount = String(payload?.gross_amount || '');
    const signatureKey = String(payload?.signature_key || '').toLowerCase();

    if (!orderId || !statusCode || !grossAmount || !signatureKey) return false;

    const expected = crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${config.MIDTRANS_SERVER_KEY}`)
      .digest('hex')
      .toLowerCase();

    const bufA = Buffer.from(signatureKey, 'utf8');
    const bufB = Buffer.from(expected, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  function applyMidtransStatus(tx, payload, actor = 'midtrans-webhook') {
    const txStatus = String(payload?.transaction_status || '').toLowerCase();
    const fraudStatus = String(payload?.fraud_status || '').toLowerCase();
    const paymentType = payload?.payment_type ? String(payload.payment_type) : null;
    const externalId = payload?.transaction_id ? String(payload.transaction_id) : null;

    if (payload?.gross_amount !== undefined) {
      const gross = Math.round(Number(payload.gross_amount));
      if (!Number.isFinite(gross) || gross !== tx.nominal) {
        throw new AppError(400, 'Nominal pembayaran dari Midtrans tidak sesuai dengan nilai transaksi.');
      }
    }

    if (txStatus === 'settlement' || (txStatus === 'capture' && fraudStatus !== 'challenge')) {
      return activatePremiumFromTransaction(tx.id, {
        actor,
        midtransStatus: txStatus,
        midtransType: paymentType,
        externalId,
      });
    }

    let statusBaru = tx.status;
    if (txStatus === 'expire') statusBaru = STATUS_TX.EXPIRED;
    else if (txStatus === 'cancel') statusBaru = STATUS_TX.CANCELLED;
    else if (txStatus === 'deny' || txStatus === 'failure') statusBaru = STATUS_TX.REJECTED;
    else if (txStatus === 'pending' || txStatus === 'capture') statusBaru = STATUS_TX.PENDING;

    const updated = db.updateTransactionStatus(tx.id, {
      status: statusBaru,
      midtrans_status: txStatus || null,
      midtrans_type: paymentType,
      external_id: externalId,
      updated_at: new Date().toISOString(),
    });

    return {
      transaction: updated,
      user: db.findUserById(tx.user_id),
      alreadyPaid: false,
    };
  }

  function handleMidtransWebhook(payload) {
    if (!config.MIDTRANS_SERVER_KEY) {
      throw new AppError(503, 'Midtrans belum dikonfigurasi pada server.');
    }
    if (!verifyMidtransSignature(payload)) {
      throw new AppError(401, 'Tanda tangan (signature_key) notifikasi Midtrans tidak sah.');
    }

    const orderId = String(payload.order_id || '').trim();
    const tx = db.findTransactionById(orderId);
    if (!tx) {
      throw new AppError(404, `Transaksi Midtrans "${orderId}" tidak ditemukan.`);
    }

    return applyMidtransStatus(tx, payload, 'midtrans-webhook');
  }

  async function syncMidtransTransaction(user, txId) {
    const tx = db.findTransactionById(txId);
    if (!tx) {
      throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
    }
    if (tx.user_id !== user.id && user.peran !== config.PERAN_ADMIN) {
      throw new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.');
    }
    if (tx.metode !== 'midtrans') {
      throw new AppError(400, 'Sinkronisasi status otomatis hanya berlaku untuk transaksi Midtrans.');
    }
    if (!midtransSiap()) {
      throw new AppError(400, 'Midtrans belum dikonfigurasi pada server.');
    }

    const url = `${config.MIDTRANS_API_URL}/v2/${encodeURIComponent(tx.id)}/status`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: midtransAuthHeader(),
        },
        signal: controller.signal,
      });

      const body = await resp.json().catch(() => null);
      if (!resp.ok || !body) {
        throw new AppError(502, `Gagal memeriksa status Midtrans (HTTP ${resp.status}).`);
      }

      if (String(body.status_code) === '404') {
        return {
          transaction: tx,
          user: db.findUserById(tx.user_id),
          alreadyPaid: false,
          message: 'Pembayaran belum dipilih/diselesaikan di popup Midtrans.',
        };
      }

      return applyMidtransStatus(tx, body, `midtrans-sync:${user.email}`);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(502, 'Gagal menghubungi server Midtrans untuk memeriksa status pembayaran.');
    } finally {
      clearTimeout(timer);
    }
  }

  function verifyManualTransaction(adminUser, txId, { aksi, catatan }) {
    const tx = db.findTransactionById(txId);
    if (!tx) {
      throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
    }
    const aksiNorm = String(aksi || '').trim().toLowerCase();
    if (!['approve', 'reject', 'setujui', 'tolak'].includes(aksiNorm)) {
      throw new AppError(400, 'Field "aksi" harus bernilai "approve" atau "reject".', { field: 'aksi' });
    }
    if (tx.status === STATUS_TX.PAID) {
      throw new AppError(400, 'Transaksi ini sudah lunas dan telah mengaktifkan paket Premium.');
    }

    const catatanBersih = String(catatan || '').trim().slice(0, 300) || null;
    if (aksiNorm === 'approve' || aksiNorm === 'setujui') {
      return activatePremiumFromTransaction(tx.id, {
        actor: adminUser.email,
        catatanAdmin: catatanBersih || 'Disetujui oleh Administrator.',
      });
    }

    const ditolak = db.updateTransactionStatus(tx.id, {
      status: STATUS_TX.REJECTED,
      catatan_admin: catatanBersih || 'Bukti pembayaran ditolak oleh Administrator.',
      diverifikasi_oleh: adminUser.email,
      updated_at: new Date().toISOString(),
    });
    return {
      transaction: ditolak,
      user: db.findUserById(tx.user_id),
      alreadyPaid: false,
    };
  }

  function adminUpdateUserSubscription(adminUser, targetUserId, { paket, durasi_hari }) {
    const target = db.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, `Pengguna dengan id "${targetUserId}" tidak ditemukan.`);
    }
    const rawPaket = String(paket || '').trim().toLowerCase();
    if (rawPaket === 'gratis' || rawPaket === 'free') {
      const updated = db.updateUserSubscription(target.id, {
        paket: config.PAKET_GRATIS,
        premium_berakhir: null,
      });
      return updated;
    }

    if (rawPaket === 'premium') {
      const hari = Math.min(Math.max(parseInt(durasi_hari, 10) || 30, 1), 365);
      const sekarang = new Date();
      const akhirLama = target.premium_berakhir ? new Date(target.premium_berakhir) : null;
      const basis = akhirLama && !Number.isNaN(akhirLama.getTime()) && akhirLama.getTime() > sekarang.getTime()
        ? akhirLama
        : sekarang;
      const berakhirBaru = new Date(basis.getTime() + hari * 24 * 3600 * 1000);
      return db.updateUserSubscription(target.id, {
        paket: config.PAKET_PREMIUM,
        premium_berakhir: berakhirBaru.toISOString(),
      });
    }

    throw new AppError(400, 'Field "paket" harus bernilai "Gratis" atau "Premium".', { field: 'paket' });
  }

  return {
    STATUS_TX,
    midtransSiap,
    isUserPremium,
    getPublicPaymentConfig,
    getSubscriptionStatus,
    createCheckout,
    uploadManualProof,
    cancelTransaction,
    activatePremiumFromTransaction,
    verifyMidtransSignature,
    handleMidtransWebhook,
    syncMidtransTransaction,
    verifyManualTransaction,
    adminUpdateUserSubscription,
  };
}

module.exports = { createPaymentService, STATUS_TX };
