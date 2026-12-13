'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { Pool } = require('pg');
const { hashPassword } = require('../utils/security');
const { ambilField } = require('../utils/helpers');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS pengguna (
  id                TEXT PRIMARY KEY,
  nama              TEXT NOT NULL,
  nim               TEXT,
  email             TEXT NOT NULL UNIQUE,
  password_hash     TEXT NOT NULL,
  peran             TEXT NOT NULL,
  status            TEXT NOT NULL,
  paket             TEXT NOT NULL DEFAULT 'Gratis',
  premium_berakhir  TEXT,
  token_valid_after BIGINT NOT NULL DEFAULT 0,
  email_verified    INTEGER NOT NULL DEFAULT 1,
  dibuat            TEXT,
  terakhir_masuk    TEXT
);

CREATE TABLE IF NOT EXISTS dokumen (
  id                     TEXT PRIMARY KEY,
  created_at             TEXT NOT NULL,
  status_pemeriksaan     TEXT NOT NULL,
  pesan_status           TEXT,
  waktu_mulai            TEXT,
  waktu_selesai          TEXT,
  user_id                TEXT,
  user_email             TEXT,
  nim                    TEXT,
  nama                   TEXT,
  judul                  TEXT,
  jenis_dokumen          TEXT,
  berkas_nama_asli       TEXT,
  berkas_nama_tersimpan  TEXT,
  berkas_ekstensi        TEXT,
  berkas_mime            TEXT,
  berkas_ukuran_byte     BIGINT,
  berkas_ukuran          TEXT,
  teks_format            TEXT,
  teks_karakter          INTEGER,
  teks_kata              INTEGER,
  teks_halaman           INTEGER,
  teks_cuplikan          TEXT
);

CREATE TABLE IF NOT EXISTS hasil_analisis (
  dokumen_id         TEXT PRIMARY KEY REFERENCES dokumen(id) ON DELETE CASCADE,
  skor               INTEGER,
  klasifikasi        TEXT,
  analysis_engine    TEXT,
  llm_mode           TEXT,
  llm_model          TEXT,
  llm_endpoint_host  TEXT,
  llm_json_mode      TEXT,
  llm_percobaan      INTEGER,
  llm_durasi_ms      INTEGER,
  llm_kata_terkirim  INTEGER,
  llm_dipotong       INTEGER,
  llm_bagian         INTEGER,
  llm_koreksi        INTEGER,
  llm_token_json     TEXT,
  llm_peringatan     TEXT,
  corpus_json        TEXT,
  external_refs_json TEXT
);

CREATE TABLE IF NOT EXISTS struktur_dokumen (
  dokumen_id  TEXT NOT NULL REFERENCES dokumen(id) ON DELETE CASCADE,
  bagian      TEXT NOT NULL,
  terdeteksi  INTEGER NOT NULL,
  PRIMARY KEY (dokumen_id, bagian)
);

CREATE TABLE IF NOT EXISTS flagged_passages (
  dokumen_id            TEXT NOT NULL REFERENCES dokumen(id) ON DELETE CASCADE,
  urutan                INTEGER NOT NULL,
  teks                  TEXT NOT NULL,
  similarity_percentage INTEGER,
  source_reference      TEXT,
  PRIMARY KEY (dokumen_id, urutan)
);

CREATE TABLE IF NOT EXISTS dokumen_teks (
  dokumen_id    TEXT PRIMARY KEY REFERENCES dokumen(id) ON DELETE CASCADE,
  teks_lengkap  TEXT NOT NULL,
  teks_hash     TEXT NOT NULL,
  jumlah_kata   INTEGER
);

CREATE TABLE IF NOT EXISTS ai_config (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  aktif             INTEGER NOT NULL DEFAULT 0,
  penyedia          TEXT,
  model             TEXT,
  endpoint          TEXT,
  api_key           TEXT,
  suhu              DOUBLE PRECISION,
  max_token         INTEGER,
  timeout           INTEGER,
  ambang_tinggi     INTEGER,
  ambang_sedang     INTEGER,
  maks_ukuran       INTEGER,
  simpan_riwayat    INTEGER,
  tampil_sumber     INTEGER,
  koreksi_otomatis  INTEGER,
  diperbarui        TEXT,
  diperbarui_oleh   TEXT
);

CREATE TABLE IF NOT EXISTS revoked_tokens (
  token_hash  TEXT PRIMARY KEY,
  exp         BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS paket_langganan (
  kode            TEXT PRIMARY KEY,
  nama            TEXT NOT NULL,
  deskripsi       TEXT,
  harga           INTEGER NOT NULL,
  durasi_hari     INTEGER NOT NULL,
  kuota_bulanan   INTEGER,
  maks_ukuran_mb  INTEGER NOT NULL,
  fitur_json      TEXT,
  unggulan        INTEGER NOT NULL DEFAULT 0,
  urutan          INTEGER NOT NULL DEFAULT 0,
  aktif           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS transaksi_pembayaran (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES pengguna(id) ON DELETE CASCADE,
  paket_kode         TEXT NOT NULL REFERENCES paket_langganan(kode),
  paket_nama         TEXT NOT NULL,
  nominal            INTEGER NOT NULL,
  durasi_hari        INTEGER NOT NULL,
  metode             TEXT NOT NULL,
  status             TEXT NOT NULL,
  snap_token         TEXT,
  payment_url        TEXT,
  midtrans_status    TEXT,
  midtrans_type      TEXT,
  external_id        TEXT,
  bukti_nama_asli    TEXT,
  bukti_tersimpan    TEXT,
  bukti_mime         TEXT,
  bukti_ukuran_byte  BIGINT,
  catatan_pengguna   TEXT,
  catatan_admin      TEXT,
  diverifikasi_oleh  TEXT,
  dibayar_pada       TEXT,
  kadaluarsa_pada    TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS penggunaan_kuota (
  id             SERIAL PRIMARY KEY,
  user_id        TEXT NOT NULL,
  dokumen_id     TEXT,
  periode_bulan  TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS analisis_jobs (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  status          TEXT NOT NULL,
  progress        INTEGER NOT NULL DEFAULT 0,
  tahap           TEXT,
  pesan_status    TEXT,
  bagian_saat_ini INTEGER,
  total_bagian    INTEGER,
  result_id       TEXT,
  result_json     TEXT,
  error_status    INTEGER,
  error_message   TEXT,
  error_detail    TEXT,
  waktu_mulai     TEXT NOT NULL,
  waktu_selesai   TEXT,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES pengguna(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES pengguna(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_settings (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  manual_aktif     INTEGER NOT NULL DEFAULT 1,
  bank_name        TEXT,
  bank_account     TEXT,
  bank_holder      TEXT,
  ewallet_info     TEXT,
  expiry_hours     INTEGER,
  diperbarui       TEXT,
  diperbarui_oleh  TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id           TEXT PRIMARY KEY,
  actor_id     TEXT,
  actor_email  TEXT,
  aksi         TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  detail_json  TEXT,
  ip_address   TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS file_blobs (
  kategori        TEXT NOT NULL,
  nama_tersimpan  TEXT NOT NULL,
  mime_type       TEXT,
  ukuran_byte     BIGINT,
  konten          BYTEA NOT NULL,
  created_at      TEXT NOT NULL,
  PRIMARY KEY (kategori, nama_tersimpan)
);

CREATE INDEX IF NOT EXISTS idx_dokumen_user_id ON dokumen(user_id);
CREATE INDEX IF NOT EXISTS idx_dokumen_created_at ON dokumen(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dokumen_nim ON dokumen(nim);
CREATE INDEX IF NOT EXISTS idx_dokumen_jenis ON dokumen(jenis_dokumen);
CREATE INDEX IF NOT EXISTS idx_hasil_klasifikasi ON hasil_analisis(klasifikasi);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_exp ON revoked_tokens(exp);
CREATE INDEX IF NOT EXISTS idx_transaksi_user_id ON transaksi_pembayaran(user_id);
CREATE INDEX IF NOT EXISTS idx_transaksi_status ON transaksi_pembayaran(status);
CREATE INDEX IF NOT EXISTS idx_transaksi_created_at ON transaksi_pembayaran(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_penggunaan_kuota_user_periode ON penggunaan_kuota(user_id, periode_bulan);
CREATE INDEX IF NOT EXISTS idx_analisis_jobs_user_id ON analisis_jobs(user_id);
CREATE INDEX IF NOT EXISTS idx_password_reset_user_id ON password_reset_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_email_verify_user_id ON email_verification_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_aksi ON audit_logs(aksi);
`;

function parseJsonOrNull(str) {
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function toNumOrNull(val) {
  if (val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function toPlainUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    nama: row.nama,
    nim: row.nim || null,
    email: row.email,
    password_hash: row.password_hash,
    peran: row.peran,
    status: row.status,
    paket: row.paket || 'Gratis',
    premium_berakhir: row.premium_berakhir || null,
    token_valid_after: Number(row.token_valid_after) || 0,
    email_verified: row.email_verified !== 0,
    dibuat: row.dibuat || null,
    terakhir_masuk: row.terakhir_masuk || null,
  };
}

function toPlainPlan(row) {
  if (!row) return null;
  const fitur = parseJsonOrNull(row.fitur_json);
  return {
    kode: row.kode,
    nama: row.nama,
    deskripsi: row.deskripsi || '',
    harga: Number(row.harga) || 0,
    durasi_hari: Number(row.durasi_hari) || 0,
    kuota_bulanan: row.kuota_bulanan === null || row.kuota_bulanan === undefined
      ? null
      : Number(row.kuota_bulanan),
    maks_ukuran_mb: Number(row.maks_ukuran_mb) || 50,
    fitur: Array.isArray(fitur) ? fitur : [],
    unggulan: Boolean(row.unggulan),
    urutan: Number(row.urutan) || 0,
    aktif: row.aktif !== 0,
  };
}

function toPlainTransaction(row) {
  if (!row) return null;
  return {
    id: row.id,
    user_id: row.user_id,
    user_nama: row.user_nama || null,
    user_email: row.user_email || null,
    user_nim: row.user_nim || null,
    paket_kode: row.paket_kode,
    paket_nama: row.paket_nama,
    nominal: Number(row.nominal) || 0,
    durasi_hari: Number(row.durasi_hari) || 0,
    metode: row.metode,
    status: row.status,
    snap_token: row.snap_token || null,
    payment_url: row.payment_url || null,
    midtrans_status: row.midtrans_status || null,
    midtrans_type: row.midtrans_type || null,
    external_id: row.external_id || null,
    bukti: row.bukti_tersimpan
      ? {
          nama_asli: row.bukti_nama_asli || null,
          nama_tersimpan: row.bukti_tersimpan,
          mime_type: row.bukti_mime || null,
          ukuran_byte: toNumOrNull(row.bukti_ukuran_byte),
        }
      : null,
    catatan_pengguna: row.catatan_pengguna || null,
    catatan_admin: row.catatan_admin || null,
    diverifikasi_oleh: row.diverifikasi_oleh || null,
    dibayar_pada: row.dibayar_pada || null,
    kadaluarsa_pada: row.kadaluarsa_pada || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toPlainAiConfig(row) {
  if (!row) return null;
  return {
    aktif: Boolean(row.aktif),
    penyedia: row.penyedia || '',
    model: row.model || '',
    endpoint: row.endpoint || '',
    apiKey: row.api_key || '',
    suhu: toNumOrNull(row.suhu),
    maxToken: toNumOrNull(row.max_token),
    timeout: toNumOrNull(row.timeout),
    ambangTinggi: toNumOrNull(row.ambang_tinggi),
    ambangSedang: toNumOrNull(row.ambang_sedang),
    maksUkuran: toNumOrNull(row.maks_ukuran),
    simpanRiwayat: row.simpan_riwayat !== 0,
    tampilSumber: row.tampil_sumber !== 0,
    koreksiOtomatis: Boolean(row.koreksi_otomatis),
    diperbarui: row.diperbarui || null,
    diperbarui_oleh: row.diperbarui_oleh || null,
  };
}

function toPlainJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    user_id: row.user_id,
    status: row.status,
    progress: Number(row.progress) || 0,
    tahap: row.tahap || row.status,
    pesan_status: row.pesan_status || '',
    bagian_saat_ini: row.bagian_saat_ini ?? null,
    total_bagian: row.total_bagian ?? null,
    result_id: row.result_id || null,
    result: parseJsonOrNull(row.result_json),
    error: row.error_message
      ? {
          status: row.error_status || 500,
          message: row.error_message,
          detail: parseJsonOrNull(row.error_detail),
        }
      : null,
    waktu_mulai: row.waktu_mulai,
    waktu_selesai: row.waktu_selesai || null,
    updated_at: row.updated_at,
  };
}

function createPostgresDatabase(config) {
  // Pastikan direktori kerja sementara untuk multer (upload) tersedia bahkan di Vercel.
  let dataDir = config.DATA_DIR;
  let uploadDir = config.UPLOAD_DIR;
  let proofDir = config.PROOF_DIR;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(uploadDir, { recursive: true });
    fs.mkdirSync(proofDir, { recursive: true });
  } catch (err) {
    if (config.IS_VERCEL && (err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM')) {
      dataDir = path.join(os.tmpdir(), 'ippl-data');
      uploadDir = path.join(dataDir, 'uploads');
      proofDir = path.join(uploadDir, 'proofs');
      config.DATA_DIR = dataDir;
      config.UPLOAD_DIR = uploadDir;
      config.PROOF_DIR = proofDir;
      fs.mkdirSync(dataDir, { recursive: true });
      fs.mkdirSync(uploadDir, { recursive: true });
      fs.mkdirSync(proofDir, { recursive: true });
    } else {
      throw err;
    }
  }

  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    ssl: config.DATABASE_SSL ? { rejectUnauthorized: false } : false,
    max: config.IS_VERCEL ? 5 : 10,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 10000,
  });

  const txStorage = new AsyncLocalStorage();
  let corpusVersion = 0;

  async function execQuery(text, params = []) {
    const client = txStorage.getStore();
    if (client) return client.query(text, params);
    return pool.query(text, params);
  }

  async function withTransaction(fn) {
    if (txStorage.getStore()) {
      return fn();
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await txStorage.run(client, () => fn());
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* ignore rollback failure */
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /* ---- Hydrate helpers ---- */
  function hydrateRecord(row, strukturRows, passageRows) {
    const structure_analysis = {};
    for (const s of strukturRows) {
      structure_analysis[s.bagian] = Boolean(s.terdeteksi);
    }

    const flagged_passages = passageRows.map((p) => ({
      text: p.teks,
      similarity_percentage: p.similarity_percentage,
      source_reference: p.source_reference === undefined ? null : p.source_reference,
    }));

    const corpus_similarity = parseJsonOrNull(row.corpus_json);
    const external_references = parseJsonOrNull(row.external_refs_json);

    return {
      status: 'success',
      id: row.id,
      created_at: row.created_at,
      riwayat_tersimpan: true,
      overall_similarity_score: typeof row.skor === 'number' ? row.skor : (toNumOrNull(row.skor) ?? 0),
      classification_level: row.klasifikasi || 'Rendah',
      analysis_engine: row.analysis_engine || null,
      structure_analysis,
      flagged_passages,
      corpus_similarity,
      filter_pengecualian: corpus_similarity?.filter_pengecualian || null,
      external_references,
      document_metadata: {
        user_id: row.user_id || null,
        user_email: row.user_email || null,
        nim: row.nim || '',
        nama: row.nama || '',
        judul: row.judul || '',
        jenis_dokumen: row.jenis_dokumen || '',
      },
      teks_dokumen: {
        format: row.teks_format || null,
        jumlah_karakter: row.teks_karakter ?? null,
        jumlah_kata: row.teks_kata ?? null,
        jumlah_halaman: row.teks_halaman ?? null,
        cuplikan: row.teks_cuplikan || '',
      },
      llm: {
        mode: row.llm_mode || null,
        model: row.llm_model || null,
        endpoint_host: row.llm_endpoint_host || null,
        json_mode: row.llm_json_mode === null || row.llm_json_mode === undefined
          ? null
          : (row.llm_json_mode === 'true' ? true : (row.llm_json_mode === 'false' ? false : row.llm_json_mode)),
        percobaan: row.llm_percobaan ?? 0,
        durasi_ms: row.llm_durasi_ms ?? 0,
        jumlah_kata_terkirim: row.llm_kata_terkirim ?? null,
        teks_dipotong: Boolean(row.llm_dipotong),
        bagian: row.llm_bagian ?? 1,
        koreksi: Boolean(row.llm_koreksi),
        token: parseJsonOrNull(row.llm_token_json),
        peringatan: row.llm_peringatan || null,
      },
      berkas: {
        nama_asli: row.berkas_nama_asli || null,
        nama_tersimpan: row.berkas_nama_tersimpan || null,
        ekstensi: row.berkas_ekstensi || null,
        mime_type: row.berkas_mime || null,
        ukuran_byte: toNumOrNull(row.berkas_ukuran_byte),
        ukuran: row.berkas_ukuran || null,
      },
    };
  }

  async function insertResultRaw(rekaman) {
    const meta = rekaman.document_metadata || {};
    const berkas = rekaman.berkas || {};
    const teks = rekaman.teks_dokumen || {};
    const llm = rekaman.llm || {};

    await execQuery(
      `INSERT INTO dokumen (
        id, created_at, status_pemeriksaan, pesan_status, waktu_mulai, waktu_selesai,
        user_id, user_email, nim, nama, judul, jenis_dokumen,
        berkas_nama_asli, berkas_nama_tersimpan, berkas_ekstensi, berkas_mime,
        berkas_ukuran_byte, berkas_ukuran,
        teks_format, teks_karakter, teks_kata, teks_halaman, teks_cuplikan
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
        $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23
      ) ON CONFLICT (id) DO NOTHING`,
      [
        rekaman.id,
        rekaman.created_at || new Date().toISOString(),
        'Selesai',
        null,
        rekaman.created_at || null,
        rekaman.created_at || null,
        meta.user_id || null,
        meta.user_email || null,
        meta.nim || null,
        meta.nama || null,
        meta.judul || null,
        meta.jenis_dokumen || null,
        berkas.nama_asli || null,
        berkas.nama_tersimpan || null,
        berkas.ekstensi || null,
        berkas.mime_type || null,
        typeof berkas.ukuran_byte === 'number' ? berkas.ukuran_byte : null,
        berkas.ukuran || null,
        teks.format || null,
        teks.jumlah_karakter ?? null,
        teks.jumlah_kata ?? null,
        teks.jumlah_halaman ?? null,
        teks.cuplikan || null,
      ],
    );

    await execQuery(
      `INSERT INTO hasil_analisis (
        dokumen_id, skor, klasifikasi, analysis_engine,
        llm_mode, llm_model, llm_endpoint_host, llm_json_mode,
        llm_percobaan, llm_durasi_ms, llm_kata_terkirim, llm_dipotong,
        llm_bagian, llm_koreksi, llm_token_json, llm_peringatan, corpus_json, external_refs_json
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
      ) ON CONFLICT (dokumen_id) DO NOTHING`,
      [
        rekaman.id,
        typeof rekaman.overall_similarity_score === 'number' ? rekaman.overall_similarity_score : null,
        rekaman.classification_level || null,
        rekaman.analysis_engine || null,
        llm.mode || null,
        llm.model || null,
        llm.endpoint_host || null,
        llm.json_mode === null || llm.json_mode === undefined ? null : String(llm.json_mode),
        llm.percobaan ?? null,
        llm.durasi_ms ?? null,
        llm.jumlah_kata_terkirim ?? null,
        llm.teks_dipotong ? 1 : 0,
        llm.bagian ?? 1,
        llm.koreksi ? 1 : 0,
        llm.token ? JSON.stringify(llm.token) : null,
        llm.peringatan || null,
        rekaman.corpus_similarity ? JSON.stringify(rekaman.corpus_similarity) : null,
        rekaman.external_references ? JSON.stringify(rekaman.external_references) : null,
      ],
    );

    const struktur = rekaman.structure_analysis || {};
    for (const [bagian, ada] of Object.entries(struktur)) {
      await execQuery(
        `INSERT INTO struktur_dokumen (dokumen_id, bagian, terdeteksi)
         VALUES ($1, $2, $3)
         ON CONFLICT (dokumen_id, bagian) DO NOTHING`,
        [rekaman.id, bagian, ada ? 1 : 0],
      );
    }

    const passages = Array.isArray(rekaman.flagged_passages) ? rekaman.flagged_passages : [];
    for (let idx = 0; idx < passages.length; idx += 1) {
      const p = passages[idx];
      await execQuery(
        `INSERT INTO flagged_passages (dokumen_id, urutan, teks, similarity_percentage, source_reference)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (dokumen_id, urutan) DO NOTHING`,
        [
          rekaman.id,
          idx,
          String(p.text || ''),
          typeof p.similarity_percentage === 'number' ? p.similarity_percentage : 0,
          p.source_reference === undefined ? null : p.source_reference,
        ],
      );
    }

    if (rekaman._corpus_teks && rekaman._corpus_teks.teks_lengkap) {
      await execQuery(
        `INSERT INTO dokumen_teks (dokumen_id, teks_lengkap, teks_hash, jumlah_kata)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (dokumen_id) DO UPDATE SET
           teks_lengkap = EXCLUDED.teks_lengkap,
           teks_hash = EXCLUDED.teks_hash,
           jumlah_kata = EXCLUDED.jumlah_kata`,
        [
          rekaman.id,
          String(rekaman._corpus_teks.teks_lengkap),
          String(rekaman._corpus_teks.teks_hash || ''),
          rekaman._corpus_teks.jumlah_kata ?? teks.jumlah_kata ?? null,
        ],
      );
    }
  }

  /* ---- Inisialisasi skema, migrasi ringan, dan seed idempotent ---- */
  async function initSchemaAndSeed() {
    await pool.query(SCHEMA_SQL);

    // Migrasi kolom baru untuk database yang sudah ada sebelumnya
    await pool.query("ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS paket TEXT NOT NULL DEFAULT 'Gratis'");
    await pool.query('ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS premium_berakhir TEXT');
    await pool.query('ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS token_valid_after BIGINT NOT NULL DEFAULT 0');
    await pool.query('ALTER TABLE pengguna ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 1');
    await pool.query('ALTER TABLE hasil_analisis ADD COLUMN IF NOT EXISTS corpus_json TEXT');
    await pool.query('ALTER TABLE hasil_analisis ADD COLUMN IF NOT EXISTS external_refs_json TEXT');

    // Seed akun bawaan bila tabel pengguna masih kosong
    const { rows: countRows } = await pool.query('SELECT COUNT(*) AS total FROM pengguna');
    const userCount = Number(countRows[0]?.total || 0);
    if (userCount === 0) {
      const sekarang = new Date().toISOString();
      const adminEmail = String(config.SEED_ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase();
      const adminPassword = String(config.SEED_ADMIN_PASSWORD || 'admin123');
      await withTransaction(async () => {
        if (config.SEED_DEMO_USERS !== false) {
          await execQuery(
            `INSERT INTO pengguna (id, nama, nim, email, password_hash, peran, status, email_verified, dibuat, terakhir_masuk)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (id) DO NOTHING`,
            [
              'USR-DEMO0001',
              'Aditiya Kusuma',
              '11241002',
              'aditiya@example.com',
              hashPassword('aditiya123'),
              config.PERAN_MAHASISWA,
              config.STATUS_AKTIF,
              1,
              sekarang,
              null,
            ],
          );
        }
        await execQuery(
          `INSERT INTO pengguna (id, nama, nim, email, password_hash, peran, status, email_verified, dibuat, terakhir_masuk)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO NOTHING`,
          [
            'USR-ADMIN001',
            'Administrator Sistem',
            null,
            adminEmail,
            hashPassword(adminPassword),
            config.PERAN_ADMIN,
            config.STATUS_AKTIF,
            1,
            sekarang,
            null,
          ],
        );
      });
    }

    // Seed paket langganan bawaan (idempotent)
    const freeQuota = config.FREE_QUOTA_PER_MONTH;
    const freeMaxMb = config.FREE_MAX_FILE_MB;
    const premMaxMb = config.PREMIUM_MAX_FILE_MB;
    const defaultPlans = [
      {
        kode: 'free',
        nama: 'Gratis',
        deskripsi: 'Cocok untuk mencoba pemeriksaan awal proposal dan laporan tugas akhir.',
        harga: 0,
        durasi_hari: 0,
        kuota_bulanan: freeQuota,
        maks_ukuran_mb: freeMaxMb,
        fitur: [
          `${freeQuota}× pemeriksaan dokumen per bulan`,
          `Ukuran berkas maksimal ${freeMaxMb} MB`,
          'Detail analisis, bagian terindikasi & struktur dokumen lengkap',
          'Riwayat pemeriksaan tersimpan',
        ],
        unggulan: 0,
        urutan: 1,
        aktif: 1,
      },
      {
        kode: 'premium_bulanan',
        nama: 'Premium Bulanan',
        deskripsi: 'Pemeriksaan tanpa batas untuk pengerjaan intensif selama 30 hari.',
        harga: 25000,
        durasi_hari: 30,
        kuota_bulanan: null,
        maks_ukuran_mb: premMaxMb,
        fitur: [
          'Pemeriksaan dokumen tanpa batas (unlimited)',
          `Ukuran berkas maksimal ${premMaxMb} MB`,
          'Detail analisis, bagian terindikasi & struktur dokumen lengkap',
          'Riwayat pemeriksaan & unduh berkas asli',
          'Masa aktif 30 hari sejak pembayaran terkonfirmasi',
        ],
        unggulan: 1,
        urutan: 2,
        aktif: 1,
      },
      {
        kode: 'premium_semester',
        nama: 'Premium Semester',
        deskripsi: 'Hemat 33% untuk 1 semester penuh dari penyusunan proposal hingga sidang.',
        harga: 100000,
        durasi_hari: 180,
        kuota_bulanan: null,
        maks_ukuran_mb: premMaxMb,
        fitur: [
          'Semua keunggulan paket Premium Bulanan',
          'Hemat Rp50.000 dibanding perpanjangan bulanan',
          `Ukuran berkas maksimal ${premMaxMb} MB`,
          'Pemeriksaan tanpa batas selama 180 hari (1 semester)',
          'Prioritas verifikasi & dukungan penuh',
        ],
        unggulan: 0,
        urutan: 3,
        aktif: 1,
      },
    ];
    await withTransaction(async () => {
      for (const p of defaultPlans) {
        await execQuery(
          `INSERT INTO paket_langganan (
            kode, nama, deskripsi, harga, durasi_hari, kuota_bulanan, maks_ukuran_mb,
            fitur_json, unggulan, urutan, aktif
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          ON CONFLICT (kode) DO NOTHING`,
          [
            p.kode,
            p.nama,
            p.deskripsi,
            p.harga,
            p.durasi_hari,
            p.kuota_bulanan,
            p.maks_ukuran_mb,
            JSON.stringify(p.fitur),
            p.unggulan,
            p.urutan,
            p.aktif,
          ],
        );
      }
    });
  }

  let readyPromise = null;
  function ensureReady() {
    if (!readyPromise) {
      readyPromise = initSchemaAndSeed().catch((err) => {
        // Izinkan percobaan ulang bila cold-start gagal sementara (mis. jaringan DB).
        readyPromise = null;
        throw err;
      });
    }
    return readyPromise;
  }

  /* ---- Public Repository API (Async) ---- */
  async function listUsers() {
    const { rows } = await execQuery('SELECT * FROM pengguna');
    return rows.map(toPlainUser);
  }

  async function countUsers() {
    const { rows } = await execQuery('SELECT COUNT(*) AS total FROM pengguna');
    return Number(rows[0]?.total || 0);
  }

  async function findUserById(id) {
    if (!id) return null;
    const { rows } = await execQuery('SELECT * FROM pengguna WHERE id = $1', [String(id)]);
    return toPlainUser(rows[0]);
  }

  async function findUserByEmail(email) {
    const kunci = String(email || '').trim().toLowerCase();
    if (!kunci) return null;
    const { rows } = await execQuery('SELECT * FROM pengguna WHERE LOWER(email) = LOWER($1)', [kunci]);
    return toPlainUser(rows[0]);
  }

  async function createUser(user) {
    await execQuery(
      `INSERT INTO pengguna (id, nama, nim, email, password_hash, peran, status, email_verified, dibuat, terakhir_masuk)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        user.id,
        user.nama,
        user.nim || null,
        String(user.email).toLowerCase(),
        user.password_hash,
        user.peran,
        user.status,
        user.email_verified === false ? 0 : 1,
        user.dibuat,
        user.terakhir_masuk || null,
      ],
    );
    return (await findUserById(user.id)) || user;
  }

  async function updateLastLogin(id, isoTime) {
    await execQuery('UPDATE pengguna SET terakhir_masuk = $1 WHERE id = $2', [isoTime, id]);
  }

  async function updateUserProfile(id, { nama, nim }) {
    await execQuery('UPDATE pengguna SET nama = $1, nim = $2 WHERE id = $3', [nama, nim || null, id]);
    return findUserById(id);
  }

  async function updateUserPassword(id, passwordHash, tokenValidAfter = null) {
    const existing = await findUserById(id);
    const validAfter = tokenValidAfter !== null
      ? Number(tokenValidAfter)
      : Math.max(Date.now(), Number(existing?.token_valid_after) || 0) + 1;
    await execQuery(
      'UPDATE pengguna SET password_hash = $1, token_valid_after = $2 WHERE id = $3',
      [passwordHash, validAfter, id],
    );
    return findUserById(id);
  }

  async function updateUserStatus(id, status) {
    await execQuery('UPDATE pengguna SET status = $1 WHERE id = $2', [status, id]);
    return findUserById(id);
  }

  async function updateUserRole(id, peran) {
    await execQuery('UPDATE pengguna SET peran = $1 WHERE id = $2', [peran, id]);
    return findUserById(id);
  }

  async function updateUserSubscription(id, { paket, premium_berakhir }) {
    await execQuery(
      'UPDATE pengguna SET paket = $1, premium_berakhir = $2 WHERE id = $3',
      [paket || config.PAKET_GRATIS, premium_berakhir || null, id],
    );
    return findUserById(id);
  }

  async function listPlans() {
    const { rows } = await execQuery('SELECT * FROM paket_langganan WHERE aktif = 1 ORDER BY urutan ASC');
    return rows.map(toPlainPlan);
  }

  async function listAllPlans() {
    const { rows } = await execQuery('SELECT * FROM paket_langganan ORDER BY urutan ASC');
    return rows.map(toPlainPlan);
  }

  async function findPlanByKode(kode) {
    if (!kode) return null;
    const { rows } = await execQuery('SELECT * FROM paket_langganan WHERE kode = $1', [String(kode).trim()]);
    return toPlainPlan(rows[0]);
  }

  async function updatePlan(kode, fields) {
    await execQuery(
      `UPDATE paket_langganan
       SET nama = $1, deskripsi = $2, harga = $3, durasi_hari = $4, kuota_bulanan = $5,
           maks_ukuran_mb = $6, fitur_json = $7, unggulan = $8, aktif = $9
       WHERE kode = $10`,
      [
        fields.nama,
        fields.deskripsi ?? '',
        fields.harga,
        fields.durasi_hari,
        fields.kuota_bulanan ?? null,
        fields.maks_ukuran_mb,
        JSON.stringify(Array.isArray(fields.fitur) ? fields.fitur : []),
        fields.unggulan ? 1 : 0,
        fields.aktif ? 1 : 0,
        String(kode).trim(),
      ],
    );
    return findPlanByKode(kode);
  }

  async function getPaymentSettings() {
    const { rows } = await execQuery('SELECT * FROM payment_settings WHERE id = 1');
    const row = rows[0];
    if (!row) return null;
    return {
      manual_aktif: row.manual_aktif !== 0,
      bank_name: row.bank_name || '',
      bank_account: row.bank_account || '',
      bank_holder: row.bank_holder || '',
      ewallet_info: row.ewallet_info || '',
      expiry_hours: row.expiry_hours != null ? Number(row.expiry_hours) : null,
      diperbarui: row.diperbarui || null,
      diperbarui_oleh: row.diperbarui_oleh || null,
    };
  }

  async function savePaymentSettings(settings) {
    await execQuery(
      `INSERT INTO payment_settings (
        id, manual_aktif, bank_name, bank_account, bank_holder, ewallet_info,
        expiry_hours, diperbarui, diperbarui_oleh
      ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT(id) DO UPDATE SET
        manual_aktif = EXCLUDED.manual_aktif,
        bank_name = EXCLUDED.bank_name,
        bank_account = EXCLUDED.bank_account,
        bank_holder = EXCLUDED.bank_holder,
        ewallet_info = EXCLUDED.ewallet_info,
        expiry_hours = EXCLUDED.expiry_hours,
        diperbarui = EXCLUDED.diperbarui,
        diperbarui_oleh = EXCLUDED.diperbarui_oleh`,
      [
        settings.manual_aktif === false ? 0 : 1,
        settings.bank_name || '',
        settings.bank_account || '',
        settings.bank_holder || '',
        settings.ewallet_info || '',
        settings.expiry_hours ?? null,
        settings.diperbarui || new Date().toISOString(),
        settings.diperbarui_oleh || null,
      ],
    );
    return getPaymentSettings();
  }

  async function createAuditLog({
    id,
    actor_id = null,
    actor_email = null,
    aksi,
    target_type = null,
    target_id = null,
    detail = null,
    ip_address = null,
    created_at = new Date().toISOString(),
  }) {
    await execQuery(
      `INSERT INTO audit_logs (
        id, actor_id, actor_email, aksi, target_type, target_id, detail_json, ip_address, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        actor_id,
        actor_email,
        String(aksi),
        target_type,
        target_id,
        detail ? JSON.stringify(detail) : null,
        ip_address,
        created_at,
      ],
    );
    return {
      id,
      actor_id,
      actor_email,
      aksi: String(aksi),
      target_type,
      target_id,
      detail,
      ip_address,
      created_at,
    };
  }

  async function queryAuditLogs(query = {}) {
    const aksi      = ambilField(query, 'aksi', 'action');
    const kataKunci = ambilField(query, 'q').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), 200);
    const offset    = Math.max(parseInt(query.offset, 10) || 0, 0);

    const conditions = [];
    const params = [];

    if (aksi) {
      params.push(aksi);
      conditions.push(`UPPER(aksi) = UPPER($${params.length})`);
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      params.push(pola);
      const p = `$${params.length}`;
      conditions.push(
        `(LOWER(COALESCE(actor_email, '')) LIKE ${p} OR LOWER(COALESCE(aksi, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(target_type, '')) LIKE ${p} OR LOWER(COALESCE(target_id, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(detail_json, '')) LIKE ${p})`,
      );
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows: countRows } = await execQuery(
      `SELECT COUNT(*) AS total FROM audit_logs ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total || 0);

    const pageParams = [...params, limit, offset];
    const { rows } = await execQuery(
      `SELECT *
       FROM audit_logs
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      pageParams,
    );

    const { rows: aksiRows } = await execQuery('SELECT DISTINCT aksi FROM audit_logs ORDER BY aksi ASC');
    const aksiTersedia = aksiRows.map((r) => r.aksi);

    return {
      total,
      limit,
      offset,
      aksi_tersedia: aksiTersedia,
      data: rows.map((r) => ({
        id: r.id,
        actor_id: r.actor_id || null,
        actor_email: r.actor_email || null,
        aksi: r.aksi,
        target_type: r.target_type || null,
        target_id: r.target_id || null,
        detail: parseJsonOrNull(r.detail_json),
        ip_address: r.ip_address || null,
        created_at: r.created_at,
      })),
    };
  }

  async function findResultTextById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    const { rows } = await execQuery(
      `SELECT d.id, dt.teks_lengkap, dt.jumlah_kata, d.teks_cuplikan, d.teks_kata
       FROM dokumen d
       LEFT JOIN dokumen_teks dt ON dt.dokumen_id = d.id
       WHERE LOWER(d.id) = LOWER($1)`,
      [kunci],
    );
    const row = rows[0];
    if (!row) return null;
    const lengkap = row.teks_lengkap && String(row.teks_lengkap).trim().length > 0;
    return {
      id: row.id,
      teks_lengkap: lengkap ? String(row.teks_lengkap) : String(row.teks_cuplikan || ''),
      teks_penuh_tersedia: Boolean(lengkap),
      jumlah_kata: row.jumlah_kata ?? row.teks_kata ?? null,
    };
  }

  async function createTransaction(tx) {
    await execQuery(
      `INSERT INTO transaksi_pembayaran (
        id, user_id, paket_kode, paket_nama, nominal, durasi_hari, metode, status,
        snap_token, payment_url, midtrans_status, midtrans_type, external_id,
        bukti_nama_asli, bukti_tersimpan, bukti_mime, bukti_ukuran_byte,
        catatan_pengguna, catatan_admin, diverifikasi_oleh,
        dibayar_pada, kadaluarsa_pada, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
        $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24
      )`,
      [
        tx.id,
        tx.user_id,
        tx.paket_kode,
        tx.paket_nama,
        tx.nominal,
        tx.durasi_hari,
        tx.metode,
        tx.status,
        tx.snap_token || null,
        tx.payment_url || null,
        tx.midtrans_status || null,
        tx.midtrans_type || null,
        tx.external_id || null,
        tx.bukti_nama_asli || null,
        tx.bukti_tersimpan || null,
        tx.bukti_mime || null,
        tx.bukti_ukuran_byte ?? null,
        tx.catatan_pengguna || null,
        tx.catatan_admin || null,
        tx.diverifikasi_oleh || null,
        tx.dibayar_pada || null,
        tx.kadaluarsa_pada || null,
        tx.created_at,
        tx.updated_at,
      ],
    );
    return findTransactionById(tx.id);
  }

  async function findTransactionById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    const { rows } = await execQuery(
      `SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
       FROM transaksi_pembayaran t
       LEFT JOIN pengguna u ON u.id = t.user_id
       WHERE LOWER(t.id) = LOWER($1)`,
      [kunci],
    );
    return toPlainTransaction(rows[0]);
  }

  async function listTransactionsByUser(userId) {
    if (!userId) return [];
    const { rows } = await execQuery(
      `SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
       FROM transaksi_pembayaran t
       LEFT JOIN pengguna u ON u.id = t.user_id
       WHERE t.user_id = $1
       ORDER BY t.created_at DESC`,
      [String(userId)],
    );
    return rows.map(toPlainTransaction);
  }

  async function listAllTransactions() {
    const { rows } = await execQuery(
      `SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
       FROM transaksi_pembayaran t
       LEFT JOIN pengguna u ON u.id = t.user_id
       ORDER BY t.created_at DESC`,
    );
    return rows.map(toPlainTransaction);
  }

  async function updateTransactionSnap(id, { snap_token, payment_url, updated_at }) {
    await execQuery(
      `UPDATE transaksi_pembayaran
       SET snap_token = $1, payment_url = $2, updated_at = $3
       WHERE id = $4`,
      [snap_token || null, payment_url || null, updated_at, id],
    );
    return findTransactionById(id);
  }

  async function updateTransactionProof(id, {
    status,
    bukti_nama_asli,
    bukti_tersimpan,
    bukti_mime,
    bukti_ukuran_byte,
    catatan_pengguna,
    updated_at,
  }) {
    await execQuery(
      `UPDATE transaksi_pembayaran
       SET status = $1, bukti_nama_asli = $2, bukti_tersimpan = $3, bukti_mime = $4,
           bukti_ukuran_byte = $5, catatan_pengguna = $6, catatan_admin = NULL, updated_at = $7
       WHERE id = $8`,
      [
        status,
        bukti_nama_asli || null,
        bukti_tersimpan || null,
        bukti_mime || null,
        bukti_ukuran_byte ?? null,
        catatan_pengguna || null,
        updated_at,
        id,
      ],
    );
    return findTransactionById(id);
  }

  async function updateTransactionStatus(id, {
    status,
    midtrans_status = null,
    midtrans_type = null,
    external_id = null,
    catatan_admin = null,
    diverifikasi_oleh = null,
    dibayar_pada = null,
    updated_at,
  }) {
    await execQuery(
      `UPDATE transaksi_pembayaran
       SET status = $1,
           midtrans_status = COALESCE($2, midtrans_status),
           midtrans_type = COALESCE($3, midtrans_type),
           external_id = COALESCE($4, external_id),
           catatan_admin = COALESCE($5, catatan_admin),
           diverifikasi_oleh = COALESCE($6, diverifikasi_oleh),
           dibayar_pada = COALESCE($7, dibayar_pada),
           updated_at = $8
       WHERE id = $9`,
      [
        status,
        midtrans_status,
        midtrans_type,
        external_id,
        catatan_admin,
        diverifikasi_oleh,
        dibayar_pada,
        updated_at,
        id,
      ],
    );
    return findTransactionById(id);
  }

  async function expireOverdueTransactions({ nowIso = new Date().toISOString(), userId = null, txId = null } = {}) {
    if (txId) {
      const res = await execQuery(
        `UPDATE transaksi_pembayaran
         SET status = 'expired', updated_at = $1
         WHERE LOWER(id) = LOWER($2)
           AND status = 'pending'
           AND bukti_tersimpan IS NULL
           AND kadaluarsa_pada IS NOT NULL
           AND kadaluarsa_pada != ''
           AND CAST(kadaluarsa_pada AS TIMESTAMPTZ) <= CAST($3 AS TIMESTAMPTZ)`,
        [nowIso, String(txId).trim(), nowIso],
      );
      return Number(res.rowCount || 0);
    }
    if (userId) {
      const res = await execQuery(
        `UPDATE transaksi_pembayaran
         SET status = 'expired', updated_at = $1
         WHERE user_id = $2
           AND status = 'pending'
           AND bukti_tersimpan IS NULL
           AND kadaluarsa_pada IS NOT NULL
           AND kadaluarsa_pada != ''
           AND CAST(kadaluarsa_pada AS TIMESTAMPTZ) <= CAST($3 AS TIMESTAMPTZ)`,
        [nowIso, String(userId), nowIso],
      );
      return Number(res.rowCount || 0);
    }
    const res = await execQuery(
      `UPDATE transaksi_pembayaran
       SET status = 'expired', updated_at = $1
       WHERE status = 'pending'
         AND bukti_tersimpan IS NULL
         AND kadaluarsa_pada IS NOT NULL
         AND kadaluarsa_pada != ''
         AND CAST(kadaluarsa_pada AS TIMESTAMPTZ) <= CAST($2 AS TIMESTAMPTZ)`,
      [nowIso, nowIso],
    );
    return Number(res.rowCount || 0);
  }

  async function findActivePendingTransaction(userId, paketKode) {
    if (!userId || !paketKode) return null;
    const { rows } = await execQuery(
      `SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
       FROM transaksi_pembayaran t
       LEFT JOIN pengguna u ON u.id = t.user_id
       WHERE t.user_id = $1
         AND t.paket_kode = $2
         AND t.status = 'pending'
       ORDER BY t.created_at DESC
       LIMIT 1`,
      [String(userId), String(paketKode).trim().toLowerCase()],
    );
    return toPlainTransaction(rows[0]);
  }

  async function recordQuotaUsage(userId, dokumenId, periodeBulan, isoTime = new Date().toISOString()) {
    if (!userId) return;
    await execQuery(
      `INSERT INTO penggunaan_kuota (user_id, dokumen_id, periode_bulan, created_at)
       VALUES ($1, $2, $3, $4)`,
      [String(userId), dokumenId || null, String(periodeBulan), isoTime],
    );
  }

  async function countQuotaUsage(userId, periodeBulan) {
    if (!userId) return 0;
    const { rows } = await execQuery(
      `SELECT COUNT(*) AS total
       FROM penggunaan_kuota
       WHERE user_id = $1 AND periode_bulan = $2`,
      [String(userId), String(periodeBulan)],
    );
    return Number(rows[0]?.total || 0);
  }

  async function revokeToken(tokenHash, exp) {
    await execQuery('DELETE FROM revoked_tokens WHERE exp < $1', [Date.now()]);
    await execQuery(
      `INSERT INTO revoked_tokens (token_hash, exp)
       VALUES ($1, $2)
       ON CONFLICT (token_hash) DO UPDATE SET exp = EXCLUDED.exp`,
      [tokenHash, Number(exp) || Date.now()],
    );
  }

  async function isTokenRevoked(tokenHash) {
    const { rows } = await execQuery(
      'SELECT 1 AS ada FROM revoked_tokens WHERE token_hash = $1 AND exp >= $2',
      [tokenHash, Date.now()],
    );
    return rows.length > 0;
  }

  async function listResults() {
    const { rows } = await execQuery(
      `SELECT d.*, h.skor, h.klasifikasi, h.analysis_engine,
              h.llm_mode, h.llm_model, h.llm_endpoint_host, h.llm_json_mode,
              h.llm_percobaan, h.llm_durasi_ms, h.llm_kata_terkirim, h.llm_dipotong,
              h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json,
              h.external_refs_json
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       ORDER BY d.created_at DESC`,
    );
    if (!rows.length) return [];

    const [{ rows: strukturRows }, { rows: passageRows }] = await Promise.all([
      execQuery('SELECT dokumen_id, bagian, terdeteksi FROM struktur_dokumen'),
      execQuery('SELECT dokumen_id, teks, similarity_percentage, source_reference FROM flagged_passages ORDER BY dokumen_id, urutan ASC'),
    ]);

    const strukturMap = new Map();
    for (const s of strukturRows) {
      const list = strukturMap.get(s.dokumen_id) || [];
      list.push(s);
      strukturMap.set(s.dokumen_id, list);
    }

    const passageMap = new Map();
    for (const p of passageRows) {
      const list = passageMap.get(p.dokumen_id) || [];
      list.push(p);
      passageMap.set(p.dokumen_id, list);
    }

    return rows.map((row) => hydrateRecord(
      row,
      strukturMap.get(row.id) || [],
      passageMap.get(row.id) || [],
    ));
  }

  async function countResults() {
    const { rows } = await execQuery('SELECT COUNT(*) AS total FROM dokumen');
    return Number(rows[0]?.total || 0);
  }

  async function findResultById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    const { rows } = await execQuery(
      `SELECT d.*, h.skor, h.klasifikasi, h.analysis_engine,
              h.llm_mode, h.llm_model, h.llm_endpoint_host, h.llm_json_mode,
              h.llm_percobaan, h.llm_durasi_ms, h.llm_kata_terkirim, h.llm_dipotong,
              h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json,
              h.external_refs_json
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       WHERE LOWER(d.id) = LOWER($1)`,
      [kunci],
    );
    const row = rows[0];
    if (!row) return null;
    const [{ rows: strukturRows }, { rows: passageRows }] = await Promise.all([
      execQuery('SELECT bagian, terdeteksi FROM struktur_dokumen WHERE dokumen_id = $1', [row.id]),
      execQuery(
        'SELECT teks, similarity_percentage, source_reference FROM flagged_passages WHERE dokumen_id = $1 ORDER BY urutan ASC',
        [row.id],
      ),
    ]);
    return hydrateRecord(row, strukturRows, passageRows);
  }

  async function insertResult(rekaman) {
    await withTransaction(async () => {
      await insertResultRaw(rekaman);
    });
    corpusVersion += 1;
    return rekaman;
  }

  async function deleteResultById(id) {
    const existing = await findResultById(id);
    if (!existing) return null;
    await execQuery('DELETE FROM dokumen WHERE LOWER(id) = LOWER($1)', [existing.id]);
    corpusVersion += 1;
    return existing;
  }

  function getCorpusVersion() {
    return corpusVersion;
  }

  async function createJob(job) {
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    await execQuery(
      "DELETE FROM analisis_jobs WHERE status IN ('completed', 'failed') AND updated_at < $1",
      [cutoff],
    );

    const now = job.waktu_mulai || new Date().toISOString();
    await execQuery(
      `INSERT INTO analisis_jobs (
        id, user_id, status, progress, tahap, pesan_status,
        bagian_saat_ini, total_bagian, result_id, result_json,
        error_status, error_message, error_detail,
        waktu_mulai, waktu_selesai, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        job.id,
        String(job.user_id),
        job.status || 'queued',
        job.progress ?? 0,
        job.tahap || job.status || 'queued',
        job.pesan_status || null,
        job.bagian_saat_ini ?? null,
        job.total_bagian ?? null,
        job.result_id || null,
        job.result ? JSON.stringify(job.result) : null,
        job.error_status ?? null,
        job.error_message || null,
        job.error_detail ? JSON.stringify(job.error_detail) : null,
        now,
        job.waktu_selesai || null,
        now,
      ],
    );
    return findJobById(job.id);
  }

  async function findJobById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    const { rows } = await execQuery('SELECT * FROM analisis_jobs WHERE LOWER(id) = LOWER($1)', [kunci]);
    return toPlainJob(rows[0]);
  }

  async function updateJob(id, patch = {}) {
    const now = patch.updated_at || new Date().toISOString();
    await execQuery(
      `UPDATE analisis_jobs
       SET status = COALESCE($1, status),
           progress = COALESCE($2, progress),
           tahap = COALESCE($3, tahap),
           pesan_status = COALESCE($4, pesan_status),
           bagian_saat_ini = COALESCE($5, bagian_saat_ini),
           total_bagian = COALESCE($6, total_bagian),
           result_id = COALESCE($7, result_id),
           result_json = COALESCE($8, result_json),
           error_status = COALESCE($9, error_status),
           error_message = COALESCE($10, error_message),
           error_detail = COALESCE($11, error_detail),
           waktu_selesai = COALESCE($12, waktu_selesai),
           updated_at = $13
       WHERE id = $14`,
      [
        patch.status ?? null,
        patch.progress ?? null,
        patch.tahap ?? null,
        patch.pesan_status ?? null,
        patch.bagian_saat_ini ?? null,
        patch.total_bagian ?? null,
        patch.result_id ?? null,
        patch.result !== undefined ? (patch.result ? JSON.stringify(patch.result) : null) : null,
        patch.error_status ?? null,
        patch.error_message ?? null,
        patch.error_detail !== undefined ? (patch.error_detail ? JSON.stringify(patch.error_detail) : null) : null,
        patch.waktu_selesai ?? null,
        now,
        id,
      ],
    );
    return findJobById(id);
  }

  async function listCorpusDocuments(excludeDokumenId = null) {
    const exclude = String(excludeDokumenId || '').trim();
    const { rows } = exclude
      ? await execQuery(
          `SELECT d.id AS dokumen_id, d.user_id, d.user_email, d.judul, d.jenis_dokumen, d.created_at,
                  COALESCE(dt.teks_lengkap, d.teks_cuplikan) AS teks_lengkap,
                  dt.teks_hash,
                  COALESCE(dt.jumlah_kata, d.teks_kata) AS jumlah_kata
           FROM dokumen d
           LEFT JOIN dokumen_teks dt ON dt.dokumen_id = d.id
           WHERE LOWER(d.id) <> LOWER($1)
             AND COALESCE(dt.teks_lengkap, d.teks_cuplikan) IS NOT NULL
             AND LENGTH(TRIM(COALESCE(dt.teks_lengkap, d.teks_cuplikan))) > 0
           ORDER BY d.created_at DESC`,
          [exclude],
        )
      : await execQuery(
          `SELECT d.id AS dokumen_id, d.user_id, d.user_email, d.judul, d.jenis_dokumen, d.created_at,
                  COALESCE(dt.teks_lengkap, d.teks_cuplikan) AS teks_lengkap,
                  dt.teks_hash,
                  COALESCE(dt.jumlah_kata, d.teks_kata) AS jumlah_kata
           FROM dokumen d
           LEFT JOIN dokumen_teks dt ON dt.dokumen_id = d.id
           WHERE COALESCE(dt.teks_lengkap, d.teks_cuplikan) IS NOT NULL
             AND LENGTH(TRIM(COALESCE(dt.teks_lengkap, d.teks_cuplikan))) > 0
           ORDER BY d.created_at DESC`,
        );

    return rows.map((row) => ({
      dokumen_id: row.dokumen_id,
      user_id: row.user_id || null,
      user_email: row.user_email || null,
      judul: row.judul || '',
      jenis_dokumen: row.jenis_dokumen || '',
      created_at: row.created_at || null,
      teks_lengkap: row.teks_lengkap || '',
      teks_hash: row.teks_hash || '',
      jumlah_kata: row.jumlah_kata ?? null,
    }));
  }

  function buildResultsWhereClause(query = {}, pengguna = null) {
    const nim         = ambilField(query, 'nim');
    const klasifikasi = ambilField(query, 'classification_level', 'klasifikasi');
    const jenis       = ambilField(query, 'jenis_dokumen', 'jenis');
    const kataKunci   = ambilField(query, 'q').toLowerCase();
    const dari        = ambilField(query, 'dari', 'tanggal_dari');
    const sampai      = ambilField(query, 'sampai', 'tanggal_sampai');

    const conditions = [];
    const params = [];

    if (pengguna && pengguna.peran !== config.PERAN_ADMIN) {
      params.push(String(pengguna.id));
      conditions.push(`d.user_id = $${params.length}`);
    }
    if (nim) {
      params.push(nim);
      conditions.push(`d.nim = $${params.length}`);
    }
    if (jenis) {
      params.push(`%${jenis.toLowerCase()}%`);
      conditions.push(`LOWER(COALESCE(d.jenis_dokumen, '')) LIKE $${params.length}`);
    }
    if (klasifikasi) {
      params.push(klasifikasi);
      conditions.push(`LOWER(COALESCE(h.klasifikasi, '')) = LOWER($${params.length})`);
    }
    if (dari) {
      params.push(dari);
      conditions.push(`d.created_at >= $${params.length}`);
    }
    if (sampai) {
      const batas = /^\d{4}-\d{2}-\d{2}$/.test(sampai) ? `${sampai}T23:59:59.999Z` : sampai;
      params.push(batas);
      conditions.push(`d.created_at <= $${params.length}`);
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      params.push(pola);
      const p = `$${params.length}`;
      conditions.push(
        `(LOWER(COALESCE(d.judul, '')) LIKE ${p} OR LOWER(COALESCE(d.nama, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(d.nim, '')) LIKE ${p} OR LOWER(COALESCE(d.jenis_dokumen, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(d.berkas_nama_asli, '')) LIKE ${p})`,
      );
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return { whereSql, params };
  }

  async function hydratePageRows(rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);

    const [{ rows: strukturRows }, { rows: passageRows }] = await Promise.all([
      execQuery(
        'SELECT dokumen_id, bagian, terdeteksi FROM struktur_dokumen WHERE dokumen_id = ANY($1::text[])',
        [ids],
      ),
      execQuery(
        `SELECT dokumen_id, teks, similarity_percentage, source_reference
         FROM flagged_passages
         WHERE dokumen_id = ANY($1::text[])
         ORDER BY dokumen_id, urutan ASC`,
        [ids],
      ),
    ]);

    const strukturMap = new Map();
    for (const s of strukturRows) {
      const list = strukturMap.get(s.dokumen_id) || [];
      list.push(s);
      strukturMap.set(s.dokumen_id, list);
    }

    const passageMap = new Map();
    for (const p of passageRows) {
      const list = passageMap.get(p.dokumen_id) || [];
      list.push(p);
      passageMap.set(p.dokumen_id, list);
    }

    return rows.map((row) => hydrateRecord(
      row,
      strukturMap.get(row.id) || [],
      passageMap.get(row.id) || [],
    ));
  }

  async function queryResults(query = {}, pengguna = null) {
    const limit  = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
    const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
    const urut   = ambilField(query, 'urut', 'sort').toLowerCase();

    let orderSql = 'ORDER BY d.created_at DESC';
    if (urut === 'lama' || urut === 'terlama') {
      orderSql = 'ORDER BY d.created_at ASC';
    } else if (urut === 'skor-desc') {
      orderSql = 'ORDER BY COALESCE(h.skor, -1) DESC, d.created_at DESC';
    } else if (urut === 'skor-asc') {
      orderSql = 'ORDER BY COALESCE(h.skor, 999) ASC, d.created_at DESC';
    }

    const { whereSql, params } = buildResultsWhereClause(query, pengguna);
    const { rows: countRows } = await execQuery(
      `SELECT COUNT(*) AS total
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total || 0);

    const { rows } = await execQuery(
      `SELECT d.*, h.skor, h.klasifikasi, h.analysis_engine,
              h.llm_mode, h.llm_model, h.llm_endpoint_host, h.llm_json_mode,
              h.llm_percobaan, h.llm_durasi_ms, h.llm_kata_terkirim, h.llm_dipotong,
              h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json,
              h.external_refs_json
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       ${whereSql}
       ${orderSql}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    return {
      total,
      limit,
      offset,
      data: await hydratePageRows(rows),
    };
  }

  async function getHistorySummary(query = {}, pengguna = null) {
    const { whereSql, params } = buildResultsWhereClause(query, pengguna);
    const { rows } = await execQuery(
      `SELECT
         COUNT(*) AS total,
         COUNT(DISTINCT d.judul) AS dokumen_unik,
         SUM(CASE WHEN h.klasifikasi = 'Tinggi' THEN 1 ELSE 0 END) AS tinggi,
         SUM(CASE WHEN h.klasifikasi = 'Sedang' THEN 1 ELSE 0 END) AS sedang,
         SUM(CASE WHEN h.klasifikasi = 'Rendah' THEN 1 ELSE 0 END) AS rendah,
         AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS avg_skor
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       ${whereSql}`,
      params,
    );
    const row = rows[0];
    const avgSkor = row && row.avg_skor !== null && row.avg_skor !== undefined
      ? Math.round(Number(row.avg_skor))
      : null;

    return {
      total: Number(row?.total || 0),
      dokumen_unik: Number(row?.dokumen_unik || 0),
      ringkasan_klasifikasi: {
        Tinggi: Number(row?.tinggi || 0),
        Sedang: Number(row?.sedang || 0),
        Rendah: Number(row?.rendah || 0),
      },
      rata_rata_skor: avgSkor,
    };
  }

  async function getUserActivityStats() {
    const { rows } = await execQuery(
      `SELECT
         d.user_id,
         d.nim,
         COUNT(*) AS jumlah_dokumen,
         SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS jumlah_pemeriksaan,
         AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS rata_rata_skor,
         MAX(d.created_at) AS terakhir_memeriksa
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       GROUP BY d.user_id, d.nim`,
    );
    return rows.map((r) => ({
      user_id: r.user_id || null,
      nim: r.nim || null,
      jumlah_dokumen: Number(r.jumlah_dokumen || 0),
      jumlah_pemeriksaan: Number(r.jumlah_pemeriksaan || 0),
      rata_rata_skor: r.rata_rata_skor !== null && r.rata_rata_skor !== undefined
        ? Math.round(Number(r.rata_rata_skor))
        : null,
      terakhir_memeriksa: r.terakhir_memeriksa || null,
    }));
  }

  async function queryAdminDocuments(query = {}) {
    const kataKunci = ambilField(query, 'q').toLowerCase();
    const nim       = ambilField(query, 'nim');
    const jenis     = ambilField(query, 'jenis_dokumen', 'jenis').toLowerCase();
    const status    = ambilField(query, 'status').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
    const offset    = Math.max(parseInt(query.offset, 10) || 0, 0);

    const conditions = [];
    const params = [];

    if (nim) {
      params.push(nim);
      conditions.push(`d.nim = $${params.length}`);
    }
    if (jenis) {
      params.push(`%${jenis}%`);
      conditions.push(`LOWER(COALESCE(d.jenis_dokumen, '')) LIKE $${params.length}`);
    }
    if (status === 'diperiksa') {
      conditions.push('h.skor IS NOT NULL');
    } else if (status === 'belum') {
      conditions.push('h.skor IS NULL');
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      params.push(pola);
      const p = `$${params.length}`;
      conditions.push(
        `(LOWER(COALESCE(d.judul, '')) LIKE ${p} OR LOWER(COALESCE(d.nama, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(d.nim, '')) LIKE ${p} OR LOWER(COALESCE(d.jenis_dokumen, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(d.berkas_nama_asli, '')) LIKE ${p})`,
      );
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows: aggRows } = await execQuery(
      `SELECT
         COUNT(*) AS total,
         COALESCE(SUM(COALESCE(d.berkas_ukuran_byte, 0)), 0) AS total_bytes,
         SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS diperiksa,
         SUM(CASE WHEN h.skor IS NULL THEN 1 ELSE 0 END) AS belum_diperiksa,
         AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS avg_skor
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       ${whereSql}`,
      params,
    );
    const agg = aggRows[0];

    const { rows } = await execQuery(
      `SELECT
         d.id, d.nim, d.nama, d.judul, d.jenis_dokumen, d.created_at,
         d.berkas_nama_asli, d.berkas_ekstensi, d.berkas_mime, d.berkas_ukuran, d.berkas_ukuran_byte,
         h.skor, h.klasifikasi, h.analysis_engine,
         COALESCE(fp.jumlah_temuan, 0) AS jumlah_temuan
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
       LEFT JOIN (
         SELECT dokumen_id, COUNT(*) AS jumlah_temuan
         FROM flagged_passages
         GROUP BY dokumen_id
       ) fp ON fp.dokumen_id = d.id
       ${whereSql}
       ORDER BY d.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    const data = rows.map((r) => {
      const skorNum = toNumOrNull(r.skor);
      return {
        id: r.id || null,
        nim: r.nim || null,
        nama: r.nama || null,
        judul: r.judul || null,
        jenis_dokumen: r.jenis_dokumen || null,
        berkas: {
          nama_asli: r.berkas_nama_asli || null,
          ekstensi: r.berkas_ekstensi || null,
          mime_type: r.berkas_mime || null,
          ukuran: r.berkas_ukuran || null,
          ukuran_byte: toNumOrNull(r.berkas_ukuran_byte),
        },
        skor: skorNum,
        klasifikasi: r.klasifikasi || null,
        jumlah_temuan: Number(r.jumlah_temuan || 0),
        diunggah_pada: r.created_at || null,
        diperiksa: skorNum !== null,
        analysis_engine: r.analysis_engine || null,
      };
    });

    return {
      total: Number(agg?.total || 0),
      limit,
      offset,
      jumlah_byte_total: Number(agg?.total_bytes || 0),
      ringkasan: {
        diperiksa: Number(agg?.diperiksa || 0),
        belum_diperiksa: Number(agg?.belum_diperiksa || 0),
        rata_rata_skor: agg && agg.avg_skor !== null && agg.avg_skor !== undefined
          ? Math.round(Number(agg.avg_skor))
          : null,
      },
      data,
    };
  }

  async function queryAdminUsers(query = {}, nowIso = new Date().toISOString()) {
    const kataKunci = ambilField(query, 'q').toLowerCase();
    const peran     = ambilField(query, 'peran', 'role');
    const status    = ambilField(query, 'status');
    const urut      = ambilField(query, 'urut', 'sort').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
    const offset    = Math.max(parseInt(query.offset, 10) || 0, 0);

    const conditions = [];
    const params = [];

    if (peran) {
      params.push(peran);
      conditions.push(`LOWER(u.peran) = LOWER($${params.length})`);
    }
    if (status) {
      params.push(status);
      conditions.push(`LOWER(u.status) = LOWER($${params.length})`);
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      params.push(pola);
      const p = `$${params.length}`;
      conditions.push(
        `(LOWER(COALESCE(u.nama, '')) LIKE ${p} OR LOWER(COALESCE(u.email, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(u.nim, '')) LIKE ${p} OR LOWER(COALESCE(u.peran, '')) LIKE ${p} `
        + `OR LOWER(COALESCE(u.status, '')) LIKE ${p})`,
      );
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    let orderSql = "ORDER BY COALESCE(u.dibuat, '') DESC";
    if (urut === 'nama') {
      orderSql = 'ORDER BY LOWER(u.nama) ASC';
    } else if (urut === 'nama-desc') {
      orderSql = 'ORDER BY LOWER(u.nama) DESC';
    } else if (urut === 'dokumen') {
      orderSql = 'ORDER BY jumlah_dokumen DESC, LOWER(u.nama) ASC';
    } else if (urut === 'pemeriksaan') {
      orderSql = 'ORDER BY jumlah_pemeriksaan DESC, LOWER(u.nama) ASC';
    } else if (urut === 'terakhir' || urut === 'terbaru') {
      orderSql = "ORDER BY COALESCE(terakhir_memeriksa, '') DESC, LOWER(u.nama) ASC";
    }

    const { rows: totalRows } = await execQuery(
      `SELECT COUNT(*) AS total FROM pengguna u ${whereSql}`,
      params,
    );
    const total = Number(totalRows[0]?.total || 0);

    const { rows } = await execQuery(
      `WITH stats_uid AS (
         SELECT
           d.user_id,
           COUNT(*) AS jumlah_dokumen,
           SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS jumlah_pemeriksaan,
           SUM(CASE WHEN h.skor IS NOT NULL THEN h.skor ELSE 0 END) AS total_skor,
           MAX(d.created_at) AS terakhir_memeriksa
         FROM dokumen d
         LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
         WHERE d.user_id IS NOT NULL AND d.user_id != ''
         GROUP BY d.user_id
       ),
       stats_nim AS (
         SELECT
           d.nim,
           COUNT(*) AS jumlah_dokumen,
           SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS jumlah_pemeriksaan,
           SUM(CASE WHEN h.skor IS NOT NULL THEN h.skor ELSE 0 END) AS total_skor,
           MAX(d.created_at) AS terakhir_memeriksa
         FROM dokumen d
         LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
         WHERE (d.user_id IS NULL OR d.user_id = '') AND d.nim IS NOT NULL AND d.nim != ''
         GROUP BY d.nim
       )
       SELECT
         u.*,
         COALESCE(su.jumlah_dokumen, sn.jumlah_dokumen, 0) AS jumlah_dokumen,
         COALESCE(su.jumlah_pemeriksaan, sn.jumlah_pemeriksaan, 0) AS jumlah_pemeriksaan,
         COALESCE(su.total_skor, sn.total_skor, 0) AS total_skor,
         COALESCE(su.terakhir_memeriksa, sn.terakhir_memeriksa) AS terakhir_memeriksa
       FROM pengguna u
       LEFT JOIN stats_uid su ON su.user_id = u.id
       LEFT JOIN stats_nim sn ON sn.nim = u.nim
       ${whereSql}
       ${orderSql}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    const { rows: summaryRows } = await execQuery(
      `SELECT
         SUM(CASE WHEN peran = $1 THEN 1 ELSE 0 END) AS mahasiswa,
         SUM(CASE WHEN peran = $2 THEN 1 ELSE 0 END) AS administrator,
         SUM(CASE WHEN status = $3 THEN 1 ELSE 0 END) AS aktif,
         SUM(CASE WHEN paket = $4 AND premium_berakhir IS NOT NULL AND premium_berakhir != '' AND CAST(premium_berakhir AS TIMESTAMPTZ) > CAST($5 AS TIMESTAMPTZ) THEN 1 ELSE 0 END) AS premium
       FROM pengguna`,
      [config.PERAN_MAHASISWA, config.PERAN_ADMIN, config.STATUS_AKTIF, config.PAKET_PREMIUM, nowIso],
    );
    const summaryRow = summaryRows[0];

    const { rows: docSummaryRows } = await execQuery(
      `SELECT
         COUNT(*) AS total_dokumen,
         SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS total_pemeriksaan,
         AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS avg_skor
       FROM dokumen d
       LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id`,
    );
    const docSummaryRow = docSummaryRows[0];

    const data = rows.map((row) => {
      const user = toPlainUser(row);
      const jmlPemeriksaan = Number(row.jumlah_pemeriksaan || 0);
      return {
        user,
        jumlah_dokumen: Number(row.jumlah_dokumen || 0),
        jumlah_pemeriksaan: jmlPemeriksaan,
        rata_rata_skor: jmlPemeriksaan > 0 ? Math.round(Number(row.total_skor || 0) / jmlPemeriksaan) : null,
        terakhir_memeriksa: row.terakhir_memeriksa || null,
      };
    });

    return {
      total,
      limit,
      offset,
      ringkasan: {
        mahasiswa: Number(summaryRow?.mahasiswa || 0),
        administrator: Number(summaryRow?.administrator || 0),
        aktif: Number(summaryRow?.aktif || 0),
        premium: Number(summaryRow?.premium || 0),
        total_dokumen: Number(docSummaryRow?.total_dokumen || 0),
        total_pemeriksaan: Number(docSummaryRow?.total_pemeriksaan || 0),
        rata_rata_skor: docSummaryRow && docSummaryRow.avg_skor !== null && docSummaryRow.avg_skor !== undefined
          ? Math.round(Number(docSummaryRow.avg_skor))
          : null,
      },
      data,
    };
  }

  async function getAiConfig() {
    const { rows } = await execQuery('SELECT * FROM ai_config WHERE id = 1');
    return toPlainAiConfig(rows[0]);
  }

  async function hasAiConfig() {
    const { rows } = await execQuery('SELECT 1 AS ada FROM ai_config WHERE id = 1');
    return rows.length > 0;
  }

  async function saveAiConfig(cfg) {
    await execQuery(
      `INSERT INTO ai_config (
        id, aktif, penyedia, model, endpoint, api_key, suhu, max_token, timeout,
        ambang_tinggi, ambang_sedang, maks_ukuran, simpan_riwayat, tampil_sumber,
        koreksi_otomatis, diperbarui, diperbarui_oleh
      ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
      ON CONFLICT(id) DO UPDATE SET
        aktif = EXCLUDED.aktif,
        penyedia = EXCLUDED.penyedia,
        model = EXCLUDED.model,
        endpoint = EXCLUDED.endpoint,
        api_key = EXCLUDED.api_key,
        suhu = EXCLUDED.suhu,
        max_token = EXCLUDED.max_token,
        timeout = EXCLUDED.timeout,
        ambang_tinggi = EXCLUDED.ambang_tinggi,
        ambang_sedang = EXCLUDED.ambang_sedang,
        maks_ukuran = EXCLUDED.maks_ukuran,
        simpan_riwayat = EXCLUDED.simpan_riwayat,
        tampil_sumber = EXCLUDED.tampil_sumber,
        koreksi_otomatis = EXCLUDED.koreksi_otomatis,
        diperbarui = EXCLUDED.diperbarui,
        diperbarui_oleh = EXCLUDED.diperbarui_oleh`,
      [
        cfg.aktif ? 1 : 0,
        cfg.penyedia || '',
        cfg.model || '',
        cfg.endpoint || '',
        cfg.apiKey || '',
        cfg.suhu,
        cfg.maxToken,
        cfg.timeout,
        cfg.ambangTinggi,
        cfg.ambangSedang,
        cfg.maksUkuran,
        cfg.simpanRiwayat === false ? 0 : 1,
        cfg.tampilSumber === false ? 0 : 1,
        cfg.koreksiOtomatis ? 1 : 0,
        cfg.diperbarui || null,
        cfg.diperbarui_oleh || null,
      ],
    );
    return true;
  }

  async function saveFileBlob({
    kategori,
    nama_tersimpan,
    mime_type = null,
    ukuran_byte = null,
    konten,
    created_at = new Date().toISOString(),
  }) {
    if (!kategori || !nama_tersimpan || !konten) return false;
    const buf = Buffer.isBuffer(konten) ? konten : Buffer.from(konten);
    await execQuery(
      `INSERT INTO file_blobs (kategori, nama_tersimpan, mime_type, ukuran_byte, konten, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (kategori, nama_tersimpan) DO UPDATE SET
         mime_type = EXCLUDED.mime_type,
         ukuran_byte = EXCLUDED.ukuran_byte,
         konten = EXCLUDED.konten,
         created_at = EXCLUDED.created_at`,
      [
        String(kategori),
        String(nama_tersimpan),
        mime_type || null,
        ukuran_byte ?? buf.length,
        buf,
        created_at,
      ],
    );
    return true;
  }

  async function getFileBlob(kategori, namaTersimpan) {
    if (!kategori || !namaTersimpan) return null;
    const { rows } = await execQuery(
      `SELECT kategori, nama_tersimpan, mime_type, ukuran_byte, konten, created_at
       FROM file_blobs
       WHERE kategori = $1 AND nama_tersimpan = $2`,
      [String(kategori), String(namaTersimpan)],
    );
    const row = rows[0];
    if (!row || !row.konten) return null;
    const konten = Buffer.isBuffer(row.konten) ? row.konten : Buffer.from(row.konten);
    return {
      kategori: row.kategori,
      nama_tersimpan: row.nama_tersimpan,
      mime_type: row.mime_type || null,
      ukuran_byte: toNumOrNull(row.ukuran_byte) ?? konten.length,
      konten,
      created_at: row.created_at || null,
    };
  }

  async function deleteFileBlob(kategori, namaTersimpan) {
    if (!kategori || !namaTersimpan) return false;
    const res = await execQuery(
      'DELETE FROM file_blobs WHERE kategori = $1 AND nama_tersimpan = $2',
      [String(kategori), String(namaTersimpan)],
    );
    return Number(res.rowCount || 0) > 0;
  }

  function close() {
    return pool.end().catch(() => {});
  }

  // Mulai inisialisasi segera (tetap dapat ditunggu via `await db.ready`).
  const ready = ensureReady();

  return {
    driver: 'postgres',
    isPersistent: true,
    storageMode: 'postgres-persistent',
    get ready() {
      return ensureReady();
    },
    dbPath: 'postgresql',
    dbRelPath: 'postgresql (DATABASE_URL)',
    listUsers,
    countUsers,
    findUserById,
    findUserByEmail,
    createUser,
    updateLastLogin,
    updateUserProfile,
    updateUserPassword,
    updateUserStatus,
    updateUserRole,
    updateUserSubscription,
    withTransaction,
    listPlans,
    listAllPlans,
    findPlanByKode,
    updatePlan,
    getPaymentSettings,
    savePaymentSettings,
    createAuditLog,
    queryAuditLogs,
    findResultTextById,
    createTransaction,
    findTransactionById,
    listTransactionsByUser,
    listAllTransactions,
    updateTransactionSnap,
    updateTransactionProof,
    updateTransactionStatus,
    expireOverdueTransactions,
    findActivePendingTransaction,
    recordQuotaUsage,
    countQuotaUsage,
    revokeToken,
    isTokenRevoked,
    listResults,
    countResults,
    findResultById,
    insertResult,
    deleteResultById,
    getCorpusVersion,
    listCorpusDocuments,
    queryResults,
    getHistorySummary,
    getUserActivityStats,
    queryAdminDocuments,
    queryAdminUsers,
    createJob,
    findJobById,
    updateJob,
    getAiConfig,
    hasAiConfig,
    saveAiConfig,
    saveFileBlob,
    getFileBlob,
    deleteFileBlob,
    close,
    _initPromise: ready,
  };
}

module.exports = { createPostgresDatabase };
