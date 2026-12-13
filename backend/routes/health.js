'use strict';

const express = require('express');
const pkg = require('../../package.json');

function createHealthRouter({ config, db, aiConfigService, paymentService }) {
  const router = express.Router();

  router.get('/health', async (req, res, next) => {
    try {
      const k = await aiConfigService.konfigLlm();
      const siap = await aiConfigService.llmSiap();
      const payCfg = paymentService ? await paymentService.getPublicPaymentConfig() : null;
      const [totalHasil, totalPengguna, aiTersimpan] = await Promise.all([
        db.countResults(),
        db.countUsers(),
        aiConfigService.panelAiTersimpan(),
      ]);

      const isVercel = Boolean(config.IS_VERCEL);
      const storagePersistent = Boolean(config.STORAGE_PERSISTENT);
      const maksUkuranEfektif = Math.min(k.maksUkuranMb, config.EFFECTIVE_MAX_FILE_MB);

      return res.json({
        status: 'success',
        service: pkg.name || 'deteksi-plagiarisme-api',
        version: pkg.version || '0.7.0',
        storage: db.driver || config.DB_DRIVER || 'sqlite',
        storage_persistent: storagePersistent,
        storage_mode: config.STORAGE_MODE,
        is_vercel: isVercel,
        async_upload_supported: !isVercel,
        auth_secret_configured: Boolean(config.AUTH_SECRET_DARI_ENV),
        peringatan_penyimpanan: !storagePersistent
          ? 'Aplikasi berjalan di lingkungan serverless Vercel tanpa DATABASE_URL (mode penyimpanan sementara /tmp). '
            + 'Hubungkan PostgreSQL gratis (Neon/Supabase) melalui variabel lingkungan DATABASE_URL agar data persisten.'
          : null,
        progress: siap ? 'Analisis LLM aktif' : 'LLM belum dikonfigurasi',
        analysis_engine: siap
          ? `llm-${k.penyedia}-v1 (${k.model})`
          : 'analisis-heuristik-lokal-v1 (fallback)',
        llm: {
          dikonfigurasi: siap,
          provider: k.penyedia,
          model: k.model,
          json_mode: config.LLM_JSON_MODE,
          max_kata: config.LLM_MAX_KATA,
          timeout_ms: k.timeoutMs,
          max_token: k.maxToken,
          suhu: k.suhu,
          fallback_simulasi: config.LLM_FALLBACK_SIMULASI,
        },
        ekstraksi_teks: {
          pdf: 'pdf-parse',
          docx: 'mammoth',
          min_kata: config.MIN_KATA_TEREKSTRAKSI,
        },
        total_hasil: totalHasil,
        total_pengguna: totalPengguna,
        maks_ukuran_mb: maksUkuranEfektif,
        pembayaran: {
          midtrans_aktif: Boolean(payCfg && payCfg.midtrans_aktif),
          manual_aktif: Boolean(payCfg && payCfg.manual_aktif),
          free_kuota_bulanan: config.FREE_QUOTA_PER_MONTH,
          free_maks_mb: config.EFFECTIVE_FREE_MAX_FILE_MB,
          premium_maks_mb: config.EFFECTIVE_PREMIUM_MAX_FILE_MB,
        },
        ai_config: {
          tersimpan: aiTersimpan,
          aktif: k.aktif,
          penyedia: k.penyedia,
          model: k.model,
          ambang_tinggi: k.ambangTinggi,
          ambang_sedang: k.ambangSedang,
          maks_ukuran_mb: maksUkuranEfektif,
          simpan_riwayat: k.simpanRiwayat,
          tampil_sumber: k.tampilSumber,
          koreksi_otomatis: k.koreksiOtomatis,
        },
        waktu_server: new Date().toISOString(),
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createHealthRouter };
