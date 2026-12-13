'use strict';

/* ============================================================================
 *  Aplikasi Deteksi Plagiarisme Proposal & Laporan Tugas Akhir Menggunakan AI
 *  Entry point server produksi (Express REST API + PostgreSQL/SQLite + Vue 3 SPA dist/)
 * ========================================================================== */

const fs = require('fs');
const path = require('path');
const { createApp } = require('./backend/app');

const { app, config, db, aiConfigService, cleanup } = createApp();

if (require.main === module) {
  const server = app.listen(config.PORT, config.HOST, async () => {
    const alamat = config.HOST === '0.0.0.0' ? 'localhost' : config.HOST;
    const distSiap = fs.existsSync(path.join(config.DIST_DIR, 'index.html'));

    try {
      if (db.ready) await db.ready;
      const [k, siap, hostLlm, panelTersimpan, jmlPengguna, jmlHasil] = await Promise.all([
        aiConfigService.konfigLlm(),
        aiConfigService.llmSiap(),
        aiConfigService.hostLLM(),
        aiConfigService.panelAiTersimpan(),
        db.countUsers(),
        db.countResults(),
      ]);

      const labelDb = db.driver === 'postgres' ? 'PostgreSQL' : 'SQLite';

      console.log('');
      console.log('  Aplikasi Deteksi Plagiarisme Proposal & Laporan Tugas Akhir');
      console.log(`  Backend REST API (Modular Express + ${labelDb} + Vue 3 SPA)`);
      console.log('  ------------------------------------------------------------');
      console.log(`  Frontend   : http://${alamat}:${config.PORT}/  (${distSiap
        ? 'SPA Vue 3 + Vite — dist/'
        : 'dist/ BELUM DI-BUILD — jalankan "npm run build"'})`);
      console.log(`  Riwayat    : http://${alamat}:${config.PORT}/riwayat`);
      console.log(`  Panel Admin: http://${alamat}:${config.PORT}/login-admin`);
      console.log(`  API health : http://${alamat}:${config.PORT}/api/health`);
      console.log(`  CORS origin: ${config.CORS_ORIGIN}`);
      console.log(`  Rate limit : ${config.RATE_LIMIT_DISABLED
        ? 'NONAKTIF'
        : `auth=${config.RATE_LIMIT_AUTH_MAX}, register=${config.RATE_LIMIT_REGISTER_MAX}, upload=${config.RATE_LIMIT_UPLOAD_MAX}, api=${config.RATE_LIMIT_API_MAX} per ${Math.round(config.RATE_LIMIT_WINDOW_MS / 60000)} menit`}`);
      console.log(`  Berkas .env: ${config.DOTENV_TERMUAT ? 'dimuat' : 'tidak ada (memakai nilai bawaan)'}`);
      console.log(`  Analisis AI: ${siap
        ? `LLM ${k.penyedia.toUpperCase()} (${k.model} @ ${hostLlm}, `
          + `json_mode=${config.LLM_JSON_MODE}, maks ${config.LLM_MAX_KATA} kata, `
          + `timeout ${k.timeoutMs} ms)${k.dariPanel ? ' [panel Admin]' : ' [.env]'}`
        : 'BELUM DIKONFIGURASI — aktifkan layanan AI pada panel Admin atau isi LLM_API_KEY pada .env'
          + (config.LLM_FALLBACK_SIMULASI ? ' (fallback heuristik lokal aktif)' : '')}`);
      console.log(`  Database   : ${labelDb} (${db.dbRelPath}) — ${jmlPengguna} pengguna, ${jmlHasil} hasil`);
      console.log(`  Konfig AI  : ${panelTersimpan
        ? `tersimpan di ${labelDb} (aktif=${k.aktif}, ambang ${k.ambangSedang}/${k.ambangTinggi}, maks ${k.maksUkuranMb} MB)`
        : 'belum disimpan di panel — memakai nilai bawaan .env'}`);
      console.log(`  Autentikasi: token HMAC sesi ${Math.round(config.AUTH_TTL_MS / 3600000)} jam, `
        + `AUTH_SECRET ${config.AUTH_SECRET_DARI_ENV ? 'dari .env' : 'acak per proses (sesi hangus saat restart)'}`);
      console.log('');
    } catch (err) {
      console.error('[startup] Gagal memuat ringkasan awal server:', err?.message || err);
    }
  });

  ['SIGINT', 'SIGTERM'].forEach((sinyal) => {
    process.on(sinyal, () => {
      console.log(`\n[server] Menerima ${sinyal}, menutup koneksi database dan menghentikan layanan...`);
      server.close(() => {
        Promise.resolve(cleanup()).finally(() => process.exit(0));
      });
    });
  });
}

module.exports = app;
