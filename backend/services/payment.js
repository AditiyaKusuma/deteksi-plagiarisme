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

  function hmacHex(message) {
    return crypto.createHmac('sha256', config.AUTH_SECRET).update(String(message)).digest('hex');
  }

  function safeEqualString(a, b) {
    const sA = String(a || '');
    const sB = String(b || '');
    if (!sA || !sB) return false;
    const bufA = Buffer.from(sA, 'utf8');
    const bufB = Buffer.from(sB, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  function signMidtransOrderMeta({ orderId, userId, paketKode, nominal, durasiHari }) {
    const canonical = [
      'midtrans-order:v1',
      String(orderId || '').trim(),
      String(userId || '').trim(),
      String(paketKode || '').trim().toLowerCase(),
      String(Math.round(Number(nominal) || 0)),
      String(Math.round(Number(durasiHari) || 0)),
    ].join('|');
    return `v1.${hmacHex(canonical)}`;
  }

  function verifyMidtransOrderMeta({ orderId, userId, paketKode, nominal, durasiHari, signature }) {
    if (!signature || typeof signature !== 'string') return false;
    const expected = signMidtransOrderMeta({ orderId, userId, paketKode, nominal, durasiHari });
    return safeEqualString(signature.trim(), expected);
  }

  function createTransactionProof(tx) {
    const payloadObj = {
      v: 1,
      id: tx.id,
      user_id: tx.user_id,
      paket_kode: tx.paket_kode,
      paket_nama: tx.paket_nama,
      nominal: Number(tx.nominal),
      durasi_hari: Number(tx.durasi_hari),
      metode: tx.metode,
      snap_token: tx.snap_token || null,
      payment_url: tx.payment_url || null,
      kadaluarsa_pada: tx.kadaluarsa_pada || null,
      created_at: tx.created_at || null,
    };
    const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const sig = hmacHex(`tx-proof:v1:${encoded}`);
    return `${encoded}.${sig}`;
  }

  function verifyTransactionProof(proofToken) {
    const raw = String(proofToken || '').trim();
    const parts = raw.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expectedSig = hmacHex(`tx-proof:v1:${parts[0]}`);
    if (!safeEqualString(parts[1], expectedSig)) return null;
    try {
      const json = Buffer.from(parts[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      const parsed = JSON.parse(json);
      if (!parsed || parsed.v !== 1) return null;
      if (!parsed.id || !parsed.user_id || !parsed.paket_kode) return null;
      if (!Number.isFinite(Number(parsed.nominal)) || Number(parsed.nominal) <= 0) return null;
      if (!Number.isFinite(Number(parsed.durasi_hari)) || Number(parsed.durasi_hari) <= 0) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Menyelaraskan batas ukuran berkas & label fitur paket saat berjalan di Vercel Serverless
   * (batas payload ~4.5 MB -> aman 4 MB) tanpa mengubah data asli di database.
   */
  function normalizePlanForRuntime(plan) {
    if (!plan) return null;
    if (!config.IS_VERCEL) return plan;
    const effectiveCap = config.EFFECTIVE_MAX_FILE_MB || config.VERCEL_MAX_FILE_MB || 4;
    const effectiveMb = Math.min(Number(plan.maks_ukuran_mb) || effectiveCap, effectiveCap);
    const fitur = Array.isArray(plan.fitur)
      ? plan.fitur.map((f) => String(f).replace(
          /Ukuran berkas maksimal\s+\d+\s*MB/gi,
          `Ukuran berkas maksimal ${effectiveMb} MB`,
        ))
      : [];
    return {
      ...plan,
      maks_ukuran_mb: effectiveMb,
      fitur,
    };
  }

  function normalizePlansForRuntime(plans) {
    return Array.isArray(plans) ? plans.map(normalizePlanForRuntime) : [];
  }

  async function upsertRehydratedTransaction(txData) {
    const existing = await db.findTransactionById(txData.id);
    if (existing) return existing;
    try {
      return await db.createTransaction(txData);
    } catch {
      return db.findTransactionById(txData.id);
    }
  }

  async function rehydrateFromProof(txId, txProof, actorUser = null) {
    if (!txProof) return null;
    const parsed = verifyTransactionProof(txProof);
    if (!parsed || parsed.id !== txId || parsed.metode !== 'midtrans') return null;

    if (actorUser && parsed.user_id !== actorUser.id && actorUser.peran !== config.PERAN_ADMIN) {
      throw new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.');
    }

    const owner = await db.findUserById(parsed.user_id);
    const plan = await db.findPlanByKode(String(parsed.paket_kode).trim().toLowerCase());
    if (!owner || !plan) return null;

    const nowIso = new Date().toISOString();
    const expiryHours = (await getEffectivePaymentSettings()).expiry_hours;
    const fallbackExpiry = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();

    return upsertRehydratedTransaction({
      id: parsed.id,
      user_id: owner.id,
      paket_kode: plan.kode,
      paket_nama: String(parsed.paket_nama || plan.nama),
      nominal: Math.round(Number(parsed.nominal)),
      durasi_hari: Math.round(Number(parsed.durasi_hari)),
      metode: 'midtrans',
      status: STATUS_TX.PENDING,
      snap_token: parsed.snap_token || null,
      payment_url: parsed.payment_url || null,
      kadaluarsa_pada: parsed.kadaluarsa_pada || fallbackExpiry,
      created_at: parsed.created_at || nowIso,
      updated_at: nowIso,
    });
  }

  async function rehydrateFromMidtransPayload(orderId, payload, actorUser = null) {
    const ownerId = String(payload?.custom_field1 || '').trim();
    const paketKode = String(payload?.custom_field2 || '').trim().toLowerCase();
    const metaSig = String(payload?.custom_field3 || '').trim();
    if (!ownerId || !paketKode || !metaSig) return null;

    if (actorUser && ownerId !== actorUser.id && actorUser.peran !== config.PERAN_ADMIN) {
      throw new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.');
    }

    const owner = await db.findUserById(ownerId);
    const plan = await db.findPlanByKode(paketKode);
    if (!owner || !plan) return null;

    const gross = Math.round(Number(payload?.gross_amount));
    if (!Number.isFinite(gross) || gross <= 0) return null;

    const sigValid = verifyMidtransOrderMeta({
      orderId,
      userId: owner.id,
      paketKode: plan.kode,
      nominal: gross,
      durasiHari: plan.durasi_hari,
      signature: metaSig,
    });
    if (!sigValid) return null;

    const nowIso = new Date().toISOString();
    const expiryHours = (await getEffectivePaymentSettings()).expiry_hours;
    const fallbackExpiry = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();

    return upsertRehydratedTransaction({
      id: orderId,
      user_id: owner.id,
      paket_kode: plan.kode,
      paket_nama: plan.nama,
      nominal: gross,
      durasi_hari: plan.durasi_hari,
      metode: 'midtrans',
      status: STATUS_TX.PENDING,
      kadaluarsa_pada: fallbackExpiry,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  async function expireOverdueTransactions({ sekarang = new Date(), userId = null, txId = null } = {}) {
    const waktu = sekarang instanceof Date ? sekarang : new Date(sekarang);
    const nowIso = Number.isNaN(waktu.getTime()) ? new Date().toISOString() : waktu.toISOString();
    return db.expireOverdueTransactions({ nowIso, userId, txId });
  }

  function isUserPremium(user, sekarang = new Date()) {
    if (!user) return false;
    if (user.paket !== config.PAKET_PREMIUM) return false;
    if (!user.premium_berakhir) return false;
    const berakhir = new Date(user.premium_berakhir);
    return !Number.isNaN(berakhir.getTime()) && berakhir.getTime() > sekarang.getTime();
  }

  async function getEffectivePaymentSettings() {
    const stored = typeof db.getPaymentSettings === 'function' ? await db.getPaymentSettings() : null;
    return {
      manual_aktif: stored ? stored.manual_aktif !== false : config.PAYMENT_MANUAL_ENABLED,
      bank_name: (stored && stored.bank_name) || config.PAYMENT_BANK_NAME,
      bank_account: (stored && stored.bank_account) || config.PAYMENT_BANK_ACCOUNT,
      bank_holder: (stored && stored.bank_holder) || config.PAYMENT_BANK_HOLDER,
      ewallet_info: (stored && stored.ewallet_info) || config.PAYMENT_EWALLET_INFO,
      expiry_hours: (stored && stored.expiry_hours) || config.PAYMENT_EXPIRY_HOURS,
      diperbarui: stored?.diperbarui || null,
      diperbarui_oleh: stored?.diperbarui_oleh || null,
      tersimpan: Boolean(stored),
    };
  }

  async function getPublicPaymentConfig() {
    const aktifMidtrans = midtransSiap();
    const s = await getEffectivePaymentSettings();
    return {
      midtrans_aktif: aktifMidtrans,
      midtrans_is_production: config.MIDTRANS_IS_PRODUCTION,
      midtrans_client_key: aktifMidtrans ? config.MIDTRANS_CLIENT_KEY : '',
      midtrans_snap_script_url: `${config.MIDTRANS_SNAP_URL}/snap/snap.js`,
      manual_aktif: s.manual_aktif,
      rekening: {
        bank: s.bank_name,
        nomor: s.bank_account,
        atas_nama: s.bank_holder,
        ewallet: s.ewallet_info,
      },
      batas_waktu_jam: s.expiry_hours,
    };
  }

  async function getSubscriptionStatus(user, sekarang = new Date()) {
    const admin = Boolean(user && user.peran === config.PERAN_ADMIN);
    const premium = isUserPremium(user, sekarang);
    const periode = periodeBulanSekarang(sekarang);
    const terpakai = user ? await db.countQuotaUsage(user.id, periode) : 0;

    const freePlan = typeof db.findPlanByKode === 'function' ? await db.findPlanByKode('free') : null;
    const premPlan = typeof db.findPlanByKode === 'function' ? await db.findPlanByKode('premium_bulanan') : null;
    const freeQuota = freePlan?.kuota_bulanan ?? config.FREE_QUOTA_PER_MONTH;
    const rawFreeMaxMb = freePlan?.maks_ukuran_mb ?? config.FREE_MAX_FILE_MB;
    const rawPremMaxMb = premPlan?.maks_ukuran_mb ?? config.PREMIUM_MAX_FILE_MB;

    const runtimeCapMb = config.IS_VERCEL
      ? (config.EFFECTIVE_MAX_FILE_MB || config.VERCEL_MAX_FILE_MB || 4)
      : config.MAKS_UKURAN_MB;
    const freeMaxMb = Math.min(rawFreeMaxMb, runtimeCapMb);
    const premMaxMb = Math.min(rawPremMaxMb, runtimeCapMb);

    const panelMaxMb = aiConfigService
      ? (await aiConfigService.konfigLlm()).maksUkuranMb
      : runtimeCapMb;
    const tierMaxMb = (premium || admin) ? premMaxMb : freeMaxMb;
    const maksUkuranMb = Math.min(tierMaxMb, panelMaxMb, runtimeCapMb);

    const unlimited = premium || admin;
    const kuotaBulanan = unlimited ? null : freeQuota;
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
      free_maks_ukuran_mb: freeMaxMb,
      premium_maks_ukuran_mb: premMaxMb,
      unlimited,
    };
  }

  function midtransAuthHeader() {
    const encoded = Buffer.from(`${config.MIDTRANS_SERVER_KEY}:`).toString('base64');
    return `Basic ${encoded}`;
  }

  async function requestMidtransSnap(tx, user) {
    const url = `${config.MIDTRANS_SNAP_URL}/snap/v1/transactions`;
    const paySettings = await getEffectivePaymentSettings();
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
        duration: paySettings.expiry_hours,
      },
      custom_field1: String(user.id),
      custom_field2: String(tx.paket_kode),
      custom_field3: signMidtransOrderMeta({
        orderId: tx.id,
        userId: user.id,
        paketKode: tx.paket_kode,
        nominal: tx.nominal,
        durasiHari: tx.durasi_hari,
      }),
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
        { provider: 'midtrans' });
    } finally {
      clearTimeout(timer);
    }
  }

  async function createCheckout(user, { paket_kode, metode }) {
    const kode = String(paket_kode || '').trim().toLowerCase();
    const metodeNorm = String(metode || '').trim().toLowerCase();

    const plan = await db.findPlanByKode(kode);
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
    const paySettings = await getEffectivePaymentSettings();
    if (metodeNorm === 'manual' && !paySettings.manual_aktif) {
      throw new AppError(400, 'Metode Transfer Manual sedang dinonaktifkan oleh Administrator.', {
        field: 'metode',
      });
    }

    const sekarang = new Date();
    await expireOverdueTransactions({ sekarang, userId: user.id });

    const pendingDuplikat = await db.findActivePendingTransaction(user.id, plan.kode);
    if (pendingDuplikat) {
      throw new AppError(
        409,
        `Kamu masih memiliki transaksi menunggu pembayaran (${pendingDuplikat.id}) untuk paket ${plan.nama}. `
        + 'Selesaikan pembayaran atau batalkan transaksi tersebut terlebih dahulu.',
        {
          code: 'DUPLICATE_PENDING_TRANSACTION',
          transaction_id: pendingDuplikat.id,
          paket_kode: plan.kode,
        },
      );
    }

    const kadaluarsa = new Date(sekarang.getTime() + paySettings.expiry_hours * 3600 * 1000);
    const id = buatIdTransaksi(sekarang);

    let tx = await db.createTransaction({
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
        tx = await db.updateTransactionSnap(tx.id, {
          snap_token: snap.snap_token,
          payment_url: snap.payment_url,
          updated_at: new Date().toISOString(),
        });
      } catch (err) {
        await db.updateTransactionStatus(tx.id, {
          status: STATUS_TX.CANCELLED,
          catatan_admin: 'Gagal membuat token Snap Midtrans.',
          updated_at: new Date().toISOString(),
        });
        throw err;
      }
    }

    const txProof = createTransactionProof(tx);
    return {
      transaction: { ...tx, tx_proof: txProof },
      tx_proof: txProof,
      payment_config: await getPublicPaymentConfig(),
    };
  }

  async function uploadManualProof(user, txId, file, catatan) {
    await expireOverdueTransactions({ txId });
    const tx = await db.findTransactionById(txId);
    if (!tx) {
      throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
    }
    if (tx.user_id !== user.id && user.peran !== config.PERAN_ADMIN) {
      throw new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.');
    }
    if (tx.metode !== 'manual') {
      throw new AppError(400, 'Unggah bukti pembayaran hanya berlaku untuk metode Transfer Manual.');
    }
    if (tx.status === STATUS_TX.EXPIRED) {
      throw new AppError(
        400,
        'Transaksi ini telah kedaluwarsa melewati batas waktu pembayaran. Silakan buat transaksi baru.',
        { status: tx.status, code: 'TRANSACTION_EXPIRED' },
      );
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

    // Simpan juga isi biner bukti ke database blob agar tahan terhadap cold start / multi-instance Vercel.
    if (typeof db.saveFileBlob === 'function' && (db.driver === 'postgres' || config.IS_VERCEL || file.size <= 5 * 1024 * 1024)) {
      try {
        const konten = await fs.promises.readFile(file.path);
        await db.saveFileBlob({
          kategori: 'proof',
          nama_tersimpan: file.filename,
          mime_type: file.mimetype,
          ukuran_byte: file.size,
          konten,
        });
      } catch (err) {
        console.warn('[payment] Gagal menyimpan blob bukti pembayaran ke database:', err?.message || err);
      }
    }

    // Hapus bukti lama jika unggah ulang setelah ditolak
    if (tx.bukti && tx.bukti.nama_tersimpan) {
      const namaLama = path.basename(tx.bukti.nama_tersimpan);
      const jalurLama = path.join(config.PROOF_DIR, namaLama);
      fs.promises.unlink(jalurLama).catch(() => { /* abaikan */ });
      if (typeof db.deleteFileBlob === 'function') {
        await db.deleteFileBlob('proof', namaLama);
      }
    }

    const catatanBersih = String(catatan || '').trim().slice(0, 300) || null;
    const diperbarui = await db.updateTransactionProof(tx.id, {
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

  async function cancelTransaction(user, txId) {
    await expireOverdueTransactions({ txId });
    const tx = await db.findTransactionById(txId);
    if (!tx) {
      throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
    }
    if (tx.user_id !== user.id && user.peran !== config.PERAN_ADMIN) {
      throw new AppError(403, 'Akses ditolak: transaksi ini milik akun lain.');
    }
    if (tx.status === STATUS_TX.EXPIRED) {
      throw new AppError(400, 'Transaksi ini sudah kedaluwarsa (expired) sehingga tidak perlu dibatalkan.', {
        status: tx.status,
        code: 'TRANSACTION_EXPIRED',
      });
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
  async function activatePremiumFromTransaction(txId, {
    actor = 'system',
    midtransStatus = null,
    midtransType = null,
    externalId = null,
    catatanAdmin = null,
  } = {}) {
    return db.withTransaction(async () => {
      const tx = await db.findTransactionById(txId);
      if (!tx) {
        throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
      }

      const pemilik = await db.findUserById(tx.user_id);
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

      const userBaru = await db.updateUserSubscription(pemilik.id, {
        paket: config.PAKET_PREMIUM,
        premium_berakhir: berakhirBaru.toISOString(),
      });

      const txBaru = await db.updateTransactionStatus(tx.id, {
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

  async function applyMidtransStatus(tx, payload, actor = 'midtrans-webhook') {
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

    const updated = await db.updateTransactionStatus(tx.id, {
      status: statusBaru,
      midtrans_status: txStatus || null,
      midtrans_type: paymentType,
      external_id: externalId,
      updated_at: new Date().toISOString(),
    });

    return {
      transaction: updated,
      user: await db.findUserById(tx.user_id),
      alreadyPaid: false,
    };
  }

  async function handleMidtransWebhook(payload) {
    if (!config.MIDTRANS_SERVER_KEY) {
      throw new AppError(503, 'Midtrans belum dikonfigurasi pada server.');
    }
    if (!verifyMidtransSignature(payload)) {
      throw new AppError(401, 'Tanda tangan (signature_key) notifikasi Midtrans tidak sah.');
    }

    const orderId = String(payload.order_id || '').trim();
    let tx = await db.findTransactionById(orderId);
    if (!tx && config.IS_VERCEL) {
      tx = await rehydrateFromMidtransPayload(orderId, payload, null);
    }
    if (!tx) {
      throw new AppError(404, `Transaksi Midtrans "${orderId}" tidak ditemukan.`);
    }

    return applyMidtransStatus(tx, payload, 'midtrans-webhook');
  }

  async function fetchMidtransStatus(orderId) {
    const url = `${config.MIDTRANS_API_URL}/v2/${encodeURIComponent(orderId)}/status`;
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
      return body;
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(502, 'Gagal menghubungi server Midtrans untuk memeriksa status pembayaran.');
    } finally {
      clearTimeout(timer);
    }
  }

  async function syncMidtransTransaction(user, txId, { txProof = null } = {}) {
    let tx = await db.findTransactionById(txId);
    if (!tx && config.IS_VERCEL) {
      tx = await rehydrateFromProof(txId, txProof, user);

      if (!tx) {
        if (!midtransSiap()) {
          throw new AppError(400, 'Midtrans belum dikonfigurasi pada server.');
        }
        const body = await fetchMidtransStatus(txId);
        if (String(body.status_code) === '404') {
          throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
        }
        tx = await rehydrateFromMidtransPayload(txId, body, user);
        if (!tx) {
          throw new AppError(404, `Transaksi "${txId}" tidak ditemukan.`);
        }
        return applyMidtransStatus(tx, body, `midtrans-sync:${user.email}`);
      }
    }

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

    const body = await fetchMidtransStatus(tx.id);
    if (String(body.status_code) === '404') {
      return {
        transaction: tx,
        user: await db.findUserById(tx.user_id),
        alreadyPaid: false,
        message: 'Pembayaran belum dipilih/diselesaikan di popup Midtrans.',
      };
    }

    return applyMidtransStatus(tx, body, `midtrans-sync:${user.email}`);
  }

  async function verifyManualTransaction(adminUser, txId, { aksi, catatan }) {
    await expireOverdueTransactions({ txId });
    const tx = await db.findTransactionById(txId);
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
    if (tx.status === STATUS_TX.EXPIRED && (aksiNorm === 'approve' || aksiNorm === 'setujui')) {
      throw new AppError(
        400,
        'Transaksi yang sudah kedaluwarsa (expired) tidak dapat disetujui. Minta pengguna membuat transaksi baru.',
        { status: tx.status, code: 'TRANSACTION_EXPIRED' },
      );
    }

    const catatanBersih = String(catatan || '').trim().slice(0, 300) || null;
    if (aksiNorm === 'approve' || aksiNorm === 'setujui') {
      return activatePremiumFromTransaction(tx.id, {
        actor: adminUser.email,
        catatanAdmin: catatanBersih || 'Disetujui oleh Administrator.',
      });
    }

    const ditolak = await db.updateTransactionStatus(tx.id, {
      status: STATUS_TX.REJECTED,
      catatan_admin: catatanBersih || 'Bukti pembayaran ditolak oleh Administrator.',
      diverifikasi_oleh: adminUser.email,
      updated_at: new Date().toISOString(),
    });
    return {
      transaction: ditolak,
      user: await db.findUserById(tx.user_id),
      alreadyPaid: false,
    };
  }

  async function adminUpdateUserSubscription(adminUser, targetUserId, { paket, durasi_hari }) {
    const target = await db.findUserById(targetUserId);
    if (!target) {
      throw new AppError(404, `Pengguna dengan id "${targetUserId}" tidak ditemukan.`);
    }
    const rawPaket = String(paket || '').trim().toLowerCase();
    if (rawPaket === 'gratis' || rawPaket === 'free') {
      const updated = await db.updateUserSubscription(target.id, {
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

  async function adminUpdatePlan(kode, body = {}) {
    const existing = await db.findPlanByKode(kode);
    if (!existing) {
      throw new AppError(404, `Paket langganan "${kode}" tidak ditemukan.`);
    }

    const nama = body.nama !== undefined ? String(body.nama || '').trim() : existing.nama;
    if (nama.length < 2 || nama.length > 80) {
      throw new AppError(400, 'Field "nama" paket wajib diisi (2–80 karakter).', { field: 'nama' });
    }

    const deskripsi = body.deskripsi !== undefined
      ? String(body.deskripsi || '').trim().slice(0, 300)
      : existing.deskripsi;

    const harga = body.harga !== undefined ? Number(body.harga) : existing.harga;
    if (!Number.isFinite(harga) || harga < 0 || harga > 100_000_000) {
      throw new AppError(400, 'Field "harga" harus berupa angka antara 0 dan 100.000.000.', { field: 'harga' });
    }

    const durasiHari = body.durasi_hari !== undefined ? Number(body.durasi_hari) : existing.durasi_hari;
    if (!Number.isFinite(durasiHari) || durasiHari < 0 || durasiHari > 3650) {
      throw new AppError(400, 'Field "durasi_hari" harus berupa angka antara 0 dan 3650.', { field: 'durasi_hari' });
    }

    let kuotaBulanan = existing.kuota_bulanan;
    if (body.kuota_bulanan !== undefined) {
      if (body.kuota_bulanan === null || body.kuota_bulanan === '') {
        kuotaBulanan = null;
      } else {
        const q = Number(body.kuota_bulanan);
        if (!Number.isFinite(q) || q < 1 || q > 10000) {
          throw new AppError(400, 'Field "kuota_bulanan" harus kosong (unlimited) atau angka 1–10000.', {
            field: 'kuota_bulanan',
          });
        }
        kuotaBulanan = Math.round(q);
      }
    }

    const maksUkuranMb = body.maks_ukuran_mb !== undefined
      ? Number(body.maks_ukuran_mb)
      : existing.maks_ukuran_mb;
    if (!Number.isFinite(maksUkuranMb) || maksUkuranMb < 1 || maksUkuranMb > config.MAKS_UKURAN_MB) {
      throw new AppError(400, `Field "maks_ukuran_mb" harus antara 1 dan ${config.MAKS_UKURAN_MB} MB.`, {
        field: 'maks_ukuran_mb',
      });
    }

    let fitur = existing.fitur;
    if (body.fitur !== undefined) {
      if (!Array.isArray(body.fitur)) {
        throw new AppError(400, 'Field "fitur" harus berupa array teks.', { field: 'fitur' });
      }
      fitur = body.fitur.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 12);
    }

    const unggulan = body.unggulan !== undefined ? Boolean(body.unggulan) : existing.unggulan;
    const aktif = body.aktif !== undefined ? Boolean(body.aktif) : existing.aktif;

    return db.updatePlan(existing.kode, {
      nama,
      deskripsi,
      harga: Math.round(harga),
      durasi_hari: Math.round(durasiHari),
      kuota_bulanan: kuotaBulanan,
      maks_ukuran_mb: Math.round(maksUkuranMb),
      fitur,
      unggulan,
      aktif,
    });
  }

  async function adminUpdatePaymentSettings(adminUser, body = {}) {
    const current = await getEffectivePaymentSettings();
    const manualAktif = body.manual_aktif !== undefined ? Boolean(body.manual_aktif) : current.manual_aktif;
    const bankName = body.bank_name !== undefined ? String(body.bank_name || '').trim() : current.bank_name;
    const bankAccount = body.bank_account !== undefined ? String(body.bank_account || '').trim() : current.bank_account;
    const bankHolder = body.bank_holder !== undefined ? String(body.bank_holder || '').trim() : current.bank_holder;
    const ewalletInfo = body.ewallet_info !== undefined ? String(body.ewallet_info || '').trim() : current.ewallet_info;
    const expiryRaw = body.expiry_hours !== undefined ? Number(body.expiry_hours) : current.expiry_hours;

    if (manualAktif && (!bankName || !bankAccount || !bankHolder)) {
      throw new AppError(400, 'Nama bank, nomor rekening, dan atas nama wajib diisi saat Transfer Manual aktif.', {
        field: 'bank_account',
      });
    }
    if (!Number.isFinite(expiryRaw) || expiryRaw < 1 || expiryRaw > 168) {
      throw new AppError(400, 'Batas waktu pembayaran ("expiry_hours") harus antara 1 dan 168 jam.', {
        field: 'expiry_hours',
      });
    }

    await db.savePaymentSettings({
      manual_aktif: manualAktif,
      bank_name: bankName.slice(0, 100),
      bank_account: bankAccount.slice(0, 60),
      bank_holder: bankHolder.slice(0, 100),
      ewallet_info: ewalletInfo.slice(0, 200),
      expiry_hours: Math.round(expiryRaw),
      diperbarui: new Date().toISOString(),
      diperbarui_oleh: adminUser?.email || null,
    });

    return getEffectivePaymentSettings();
  }

  return {
    STATUS_TX,
    midtransSiap,
    signMidtransOrderMeta,
    verifyMidtransOrderMeta,
    createTransactionProof,
    verifyTransactionProof,
    normalizePlanForRuntime,
    normalizePlansForRuntime,
    expireOverdueTransactions,
    isUserPremium,
    getEffectivePaymentSettings,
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
    adminUpdatePlan,
    adminUpdatePaymentSettings,
  };
}

module.exports = { createPaymentService, STATUS_TX };
