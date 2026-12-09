'use strict';

const express = require('express');
const pkg = require('../../package.json');

function createHealthRouter({ config, db, aiConfigService, paymentService }) {
  const router = express.Router();

  router.get('/health', (req, res) => {
    const k = aiConfigService.konfigLlm();
    const siap = aiConfigService.llmSiap();
    const payCfg = paymentService ? paymentService.getPublicPaymentConfig() : null;

    const isVercel = Boolean(config.IS_VERCEL);

    res.json({
      status: 'success',
      service: pkg.name || 'deteksi-plagiarisme-api',
      version: pkg.version || '0.7.0',
      storage: 'sqlite',
      storage_persistent: !isVercel,
      async_upload_supported: !isVercel,
      storage_mode: isVercel ? 'ephemeral-tmp' : 'persistent-disk',
      peringatan_penyimpanan: isVercel
        ? 'Aplikasi berjalan di lingkungan serverless Vercel dengan DATA_DIR pada penyimpanan sementara (/tmp). '
          + 'Database SQLite dan berkas unggahan dapat terhapus sewaktu cold start atau redeploy. '
          + 'Untuk produksi penuh, gunakan Docker, Render Persistent Disk (render.yaml), atau VPS.'
        : null,
      progress: siap ? '50% (analisis LLM nyata)' : '30% (LLM belum dikonfigurasi)',
      analysis_engine: siap
        ? `llm-${k.penyedia}-v1 (${k.model})`
        : 'simulasi-llm-v1 (fallback)',
      llm: {
        dikonfigurasi: siap,
        provider: k.penyedia,
        model: k.model,
        base_url_host: aiConfigService.hostLLM(),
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
      total_hasil: db.countResults(),
      total_pengguna: db.countUsers(),
      maks_ukuran_mb: k.maksUkuranMb,
      pembayaran: {
        midtrans_aktif: Boolean(payCfg && payCfg.midtrans_aktif),
        manual_aktif: Boolean(payCfg && payCfg.manual_aktif),
        free_kuota_bulanan: config.FREE_QUOTA_PER_MONTH,
        free_maks_mb: config.FREE_MAX_FILE_MB,
        premium_maks_mb: config.PREMIUM_MAX_FILE_MB,
      },
      ai_config: {
        tersimpan: aiConfigService.panelAiTersimpan(),
        aktif: k.aktif,
        penyedia: k.penyedia,
        model: k.model,
        ambang_tinggi: k.ambangTinggi,
        ambang_sedang: k.ambangSedang,
        maks_ukuran_mb: k.maksUkuranMb,
        simpan_riwayat: k.simpanRiwayat,
        tampil_sumber: k.tampilSumber,
        koreksi_otomatis: k.koreksiOtomatis,
      },
      waktu_server: new Date().toISOString(),
    });
  });

  return router;
}

module.exports = { createHealthRouter };
