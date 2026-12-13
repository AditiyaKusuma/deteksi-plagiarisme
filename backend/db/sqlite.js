'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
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
  token_valid_after INTEGER NOT NULL DEFAULT 0,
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
  berkas_ukuran_byte     INTEGER,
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
  suhu              REAL,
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
  exp         INTEGER NOT NULL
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
  bukti_ukuran_byte  INTEGER,
  catatan_pengguna   TEXT,
  catatan_admin      TEXT,
  diverifikasi_oleh  TEXT,
  dibayar_pada       TEXT,
  kadaluarsa_pada    TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS penggunaan_kuota (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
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
  ukuran_byte     INTEGER,
  konten          BLOB NOT NULL,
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

function bacaJsonAman(jalur, bawaan) {
  try {
    if (!fs.existsSync(jalur)) return bawaan;
    const isi = fs.readFileSync(jalur, 'utf8').trim();
    if (!isi) return bawaan;
    const parsed = JSON.parse(isi);
    return parsed === null || parsed === undefined ? bawaan : parsed;
  } catch {
    return bawaan;
  }
}

function parseJsonOrNull(str) {
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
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
          ukuran_byte: typeof row.bukti_ukuran_byte === 'number' ? row.bukti_ukuran_byte : null,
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
    suhu: row.suhu,
    maxToken: row.max_token,
    timeout: row.timeout,
    ambangTinggi: row.ambang_tinggi,
    ambangSedang: row.ambang_sedang,
    maksUkuran: row.maks_ukuran,
    simpanRiwayat: row.simpan_riwayat !== 0,
    tampilSumber: row.tampil_sumber !== 0,
    koreksiOtomatis: Boolean(row.koreksi_otomatis),
    diperbarui: row.diperbarui || null,
    diperbarui_oleh: row.diperbarui_oleh || null,
  };
}

function createDatabase(config) {
  let dataDir = config.DATA_DIR;
  let uploadDir = config.UPLOAD_DIR;
  let proofDir = config.PROOF_DIR;
  let sqliteFile = config.SQLITE_FILE;

  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(uploadDir, { recursive: true });
    fs.mkdirSync(proofDir, { recursive: true });
  } catch (err) {
    // Di lingkungan serverless (Vercel), filesystem selain /tmp bersifat read-only.
    // Bila env DATA_DIR keliru mengarah ke jalur read-only, otomatis fallback ke /tmp.
    if (config.IS_VERCEL && (err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM')) {
      dataDir = path.join(os.tmpdir(), 'ippl-data');
      uploadDir = path.join(dataDir, 'uploads');
      proofDir = path.join(uploadDir, 'proofs');
      sqliteFile = path.join(dataDir, 'ippl.db');
      config.DATA_DIR = dataDir;
      config.UPLOAD_DIR = uploadDir;
      config.PROOF_DIR = proofDir;
      config.SQLITE_FILE = sqliteFile;
      fs.mkdirSync(dataDir, { recursive: true });
      fs.mkdirSync(uploadDir, { recursive: true });
      fs.mkdirSync(proofDir, { recursive: true });
    } else {
      throw err;
    }
  }

  const db = new DatabaseSync(sqliteFile);
  try {
    db.exec('PRAGMA journal_mode = WAL;');
  } catch {
    db.exec('PRAGMA journal_mode = DELETE;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA_SQL);

  // Migrasi kolom baru pada tabel pengguna untuk database yang sudah ada sebelumnya
  const userCols = new Set(db.prepare('PRAGMA table_info(pengguna)').all().map((c) => c.name));
  if (!userCols.has('paket')) {
    db.exec("ALTER TABLE pengguna ADD COLUMN paket TEXT NOT NULL DEFAULT 'Gratis'");
  }
  if (!userCols.has('premium_berakhir')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN premium_berakhir TEXT');
  }
  if (!userCols.has('token_valid_after')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN token_valid_after INTEGER NOT NULL DEFAULT 0');
  }
  if (!userCols.has('email_verified')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1');
  }

  // Migrasi kolom corpus_json & external_refs_json pada hasil_analisis untuk database yang sudah ada
  const hasilCols = new Set(db.prepare('PRAGMA table_info(hasil_analisis)').all().map((c) => c.name));
  if (!hasilCols.has('corpus_json')) {
    db.exec('ALTER TABLE hasil_analisis ADD COLUMN corpus_json TEXT');
  }
  if (!hasilCols.has('external_refs_json')) {
    db.exec('ALTER TABLE hasil_analisis ADD COLUMN external_refs_json TEXT');
  }

  function withTransaction(fn) {
    db.exec('BEGIN');
    try {
      const result = fn();
      if (result && typeof result.then === 'function') {
        return result.then(
          (val) => {
            db.exec('COMMIT');
            return val;
          },
          (err) => {
            try { db.exec('ROLLBACK'); } catch { /* ignore */ }
            throw err;
          },
        );
      }
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  /* ---- Statements ---- */
  const stmtInsertUser = db.prepare(`
    INSERT INTO pengguna (id, nama, nim, email, password_hash, peran, status, email_verified, dibuat, terakhir_masuk)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtInsertUserIgnore = db.prepare(`
    INSERT OR IGNORE INTO pengguna (id, nama, nim, email, password_hash, peran, status, dibuat, terakhir_masuk)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtListUsers = db.prepare('SELECT * FROM pengguna');
  const stmtCountUsers = db.prepare('SELECT COUNT(*) AS total FROM pengguna');
  const stmtFindUserById = db.prepare('SELECT * FROM pengguna WHERE id = ?');
  const stmtFindUserByEmail = db.prepare('SELECT * FROM pengguna WHERE LOWER(email) = LOWER(?)');
  const stmtUpdateLastLogin = db.prepare('UPDATE pengguna SET terakhir_masuk = ? WHERE id = ?');
  const stmtUpdateUserProfile = db.prepare('UPDATE pengguna SET nama = ?, nim = ? WHERE id = ?');
  const stmtUpdateUserPassword = db.prepare(
    'UPDATE pengguna SET password_hash = ?, token_valid_after = ? WHERE id = ?',
  );
  const stmtUpdateUserStatus = db.prepare('UPDATE pengguna SET status = ? WHERE id = ?');
  const stmtUpdateUserRole = db.prepare('UPDATE pengguna SET peran = ? WHERE id = ?');
  const stmtUpdateUserSubscription = db.prepare(
    'UPDATE pengguna SET paket = ?, premium_berakhir = ? WHERE id = ?',
  );

  const stmtInsertPlanIgnore = db.prepare(`
    INSERT OR IGNORE INTO paket_langganan (
      kode, nama, deskripsi, harga, durasi_hari, kuota_bulanan, maks_ukuran_mb,
      fitur_json, unggulan, urutan, aktif
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtUpdatePlan = db.prepare(`
    UPDATE paket_langganan
    SET nama = ?, deskripsi = ?, harga = ?, durasi_hari = ?, kuota_bulanan = ?,
        maks_ukuran_mb = ?, fitur_json = ?, unggulan = ?, aktif = ?
    WHERE kode = ?
  `);
  const stmtListPlans = db.prepare('SELECT * FROM paket_langganan WHERE aktif = 1 ORDER BY urutan ASC');
  const stmtListAllPlans = db.prepare('SELECT * FROM paket_langganan ORDER BY urutan ASC');
  const stmtFindPlanByKode = db.prepare('SELECT * FROM paket_langganan WHERE kode = ?');

  const stmtGetPaymentSettings = db.prepare('SELECT * FROM payment_settings WHERE id = 1');
  const stmtUpsertPaymentSettings = db.prepare(`
    INSERT INTO payment_settings (
      id, manual_aktif, bank_name, bank_account, bank_holder, ewallet_info,
      expiry_hours, diperbarui, diperbarui_oleh
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      manual_aktif = excluded.manual_aktif,
      bank_name = excluded.bank_name,
      bank_account = excluded.bank_account,
      bank_holder = excluded.bank_holder,
      ewallet_info = excluded.ewallet_info,
      expiry_hours = excluded.expiry_hours,
      diperbarui = excluded.diperbarui,
      diperbarui_oleh = excluded.diperbarui_oleh
  `);

  const stmtInsertAuditLog = db.prepare(`
    INSERT INTO audit_logs (
      id, actor_id, actor_email, aksi, target_type, target_id, detail_json, ip_address, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtListAuditActions = db.prepare('SELECT DISTINCT aksi FROM audit_logs ORDER BY aksi ASC');
  const stmtSelectDokumenTextById = db.prepare(`
    SELECT d.id, dt.teks_lengkap, dt.jumlah_kata, d.teks_cuplikan, d.teks_kata
    FROM dokumen d
    LEFT JOIN dokumen_teks dt ON dt.dokumen_id = d.id
    WHERE LOWER(d.id) = LOWER(?)
  `);

  const stmtInsertTx = db.prepare(`
    INSERT INTO transaksi_pembayaran (
      id, user_id, paket_kode, paket_nama, nominal, durasi_hari, metode, status,
      snap_token, payment_url, midtrans_status, midtrans_type, external_id,
      bukti_nama_asli, bukti_tersimpan, bukti_mime, bukti_ukuran_byte,
      catatan_pengguna, catatan_admin, diverifikasi_oleh,
      dibayar_pada, kadaluarsa_pada, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtFindTxById = db.prepare(`
    SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
    FROM transaksi_pembayaran t
    LEFT JOIN pengguna u ON u.id = t.user_id
    WHERE LOWER(t.id) = LOWER(?)
  `);
  const stmtListTxByUser = db.prepare(`
    SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
    FROM transaksi_pembayaran t
    LEFT JOIN pengguna u ON u.id = t.user_id
    WHERE t.user_id = ?
    ORDER BY t.created_at DESC
  `);
  const stmtListTxAll = db.prepare(`
    SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
    FROM transaksi_pembayaran t
    LEFT JOIN pengguna u ON u.id = t.user_id
    ORDER BY t.created_at DESC
  `);
  const stmtUpdateTxSnap = db.prepare(`
    UPDATE transaksi_pembayaran
    SET snap_token = ?, payment_url = ?, updated_at = ?
    WHERE id = ?
  `);
  const stmtUpdateTxProof = db.prepare(`
    UPDATE transaksi_pembayaran
    SET status = ?, bukti_nama_asli = ?, bukti_tersimpan = ?, bukti_mime = ?,
        bukti_ukuran_byte = ?, catatan_pengguna = ?, catatan_admin = NULL, updated_at = ?
    WHERE id = ?
  `);
  const stmtUpdateTxStatus = db.prepare(`
    UPDATE transaksi_pembayaran
    SET status = ?, midtrans_status = COALESCE(?, midtrans_status),
        midtrans_type = COALESCE(?, midtrans_type), external_id = COALESCE(?, external_id),
        catatan_admin = COALESCE(?, catatan_admin), diverifikasi_oleh = COALESCE(?, diverifikasi_oleh),
        dibayar_pada = COALESCE(?, dibayar_pada), updated_at = ?
    WHERE id = ?
  `);
  // Hanya transaksi 'pending' tanpa bukti bayar yang otomatis ditandai 'expired' saat lewat kadaluarsa_pada,
  // sehingga transaksi 'waiting_verification' yang sudah memiliki bukti tidak hangus mendadak.
  const stmtExpireOverdueTxAll = db.prepare(`
    UPDATE transaksi_pembayaran
    SET status = 'expired', updated_at = ?
    WHERE status = 'pending'
      AND bukti_tersimpan IS NULL
      AND kadaluarsa_pada IS NOT NULL
      AND kadaluarsa_pada != ''
      AND julianday(kadaluarsa_pada) <= julianday(?)
  `);
  const stmtExpireOverdueTxByUser = db.prepare(`
    UPDATE transaksi_pembayaran
    SET status = 'expired', updated_at = ?
    WHERE user_id = ?
      AND status = 'pending'
      AND bukti_tersimpan IS NULL
      AND kadaluarsa_pada IS NOT NULL
      AND kadaluarsa_pada != ''
      AND julianday(kadaluarsa_pada) <= julianday(?)
  `);
  const stmtExpireOverdueTxById = db.prepare(`
    UPDATE transaksi_pembayaran
    SET status = 'expired', updated_at = ?
    WHERE LOWER(id) = LOWER(?)
      AND status = 'pending'
      AND bukti_tersimpan IS NULL
      AND kadaluarsa_pada IS NOT NULL
      AND kadaluarsa_pada != ''
      AND julianday(kadaluarsa_pada) <= julianday(?)
  `);
  const stmtFindActivePendingTx = db.prepare(`
    SELECT t.*, u.nama AS user_nama, u.email AS user_email, u.nim AS user_nim
    FROM transaksi_pembayaran t
    LEFT JOIN pengguna u ON u.id = t.user_id
    WHERE t.user_id = ?
      AND t.paket_kode = ?
      AND t.status = 'pending'
    ORDER BY t.created_at DESC
    LIMIT 1
  `);

  const stmtInsertQuotaUsage = db.prepare(`
    INSERT INTO penggunaan_kuota (user_id, dokumen_id, periode_bulan, created_at)
    VALUES (?, ?, ?, ?)
  `);
  const stmtCountQuotaUsage = db.prepare(`
    SELECT COUNT(*) AS total
    FROM penggunaan_kuota
    WHERE user_id = ? AND periode_bulan = ?
  `);

  const stmtInsertJob = db.prepare(`
    INSERT INTO analisis_jobs (
      id, user_id, status, progress, tahap, pesan_status,
      bagian_saat_ini, total_bagian, result_id, result_json,
      error_status, error_message, error_detail,
      waktu_mulai, waktu_selesai, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtFindJobById = db.prepare('SELECT * FROM analisis_jobs WHERE LOWER(id) = LOWER(?)');
  const stmtUpdateJob = db.prepare(`
    UPDATE analisis_jobs
    SET status = COALESCE(?, status),
        progress = COALESCE(?, progress),
        tahap = COALESCE(?, tahap),
        pesan_status = COALESCE(?, pesan_status),
        bagian_saat_ini = COALESCE(?, bagian_saat_ini),
        total_bagian = COALESCE(?, total_bagian),
        result_id = COALESCE(?, result_id),
        result_json = COALESCE(?, result_json),
        error_status = COALESCE(?, error_status),
        error_message = COALESCE(?, error_message),
        error_detail = COALESCE(?, error_detail),
        waktu_selesai = COALESCE(?, waktu_selesai),
        updated_at = ?
    WHERE id = ?
  `);
  const stmtPruneOldJobs = db.prepare(`
    DELETE FROM analisis_jobs
    WHERE status IN ('completed', 'failed') AND updated_at < ?
  `);

  let corpusVersion = 0;

  const stmtRevokeToken = db.prepare('INSERT OR REPLACE INTO revoked_tokens (token_hash, exp) VALUES (?, ?)');
  const stmtIsTokenRevoked = db.prepare('SELECT 1 AS ada FROM revoked_tokens WHERE token_hash = ? AND exp >= ?');
  const stmtPruneRevokedTokens = db.prepare('DELETE FROM revoked_tokens WHERE exp < ?');

  const stmtInsertDokumen = db.prepare(`
    INSERT OR IGNORE INTO dokumen (
      id, created_at, status_pemeriksaan, pesan_status, waktu_mulai, waktu_selesai,
      user_id, user_email, nim, nama, judul, jenis_dokumen,
      berkas_nama_asli, berkas_nama_tersimpan, berkas_ekstensi, berkas_mime,
      berkas_ukuran_byte, berkas_ukuran,
      teks_format, teks_karakter, teks_kata, teks_halaman, teks_cuplikan
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const stmtInsertHasil = db.prepare(`
    INSERT OR IGNORE INTO hasil_analisis (
      dokumen_id, skor, klasifikasi, analysis_engine,
      llm_mode, llm_model, llm_endpoint_host, llm_json_mode,
      llm_percobaan, llm_durasi_ms, llm_kata_terkirim, llm_dipotong,
      llm_bagian, llm_koreksi, llm_token_json, llm_peringatan, corpus_json, external_refs_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const stmtInsertStruktur = db.prepare(`
    INSERT OR IGNORE INTO struktur_dokumen (dokumen_id, bagian, terdeteksi)
    VALUES (?, ?, ?)
  `);

  const stmtInsertPassage = db.prepare(`
    INSERT OR IGNORE INTO flagged_passages (dokumen_id, urutan, teks, similarity_percentage, source_reference)
    VALUES (?, ?, ?, ?, ?)
  `);

  const stmtInsertDokumenTeks = db.prepare(`
    INSERT OR REPLACE INTO dokumen_teks (dokumen_id, teks_lengkap, teks_hash, jumlah_kata)
    VALUES (?, ?, ?, ?)
  `);

  const stmtSelectDokumenAll = db.prepare(`
    SELECT d.*, h.skor, h.klasifikasi, h.analysis_engine,
           h.llm_mode, h.llm_model, h.llm_endpoint_host, h.llm_json_mode,
           h.llm_percobaan, h.llm_durasi_ms, h.llm_kata_terkirim, h.llm_dipotong,
           h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json,
           h.external_refs_json
    FROM dokumen d
    LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
    ORDER BY d.created_at DESC
  `);

  const stmtSelectDokumenById = db.prepare(`
    SELECT d.*, h.skor, h.klasifikasi, h.analysis_engine,
           h.llm_mode, h.llm_model, h.llm_endpoint_host, h.llm_json_mode,
           h.llm_percobaan, h.llm_durasi_ms, h.llm_kata_terkirim, h.llm_dipotong,
           h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json,
           h.external_refs_json
    FROM dokumen d
    LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
    WHERE LOWER(d.id) = LOWER(?)
  `);

  const stmtListCorpusAll = db.prepare(`
    SELECT d.id AS dokumen_id, d.user_id, d.user_email, d.judul, d.jenis_dokumen, d.created_at,
           COALESCE(dt.teks_lengkap, d.teks_cuplikan) AS teks_lengkap,
           dt.teks_hash,
           COALESCE(dt.jumlah_kata, d.teks_kata) AS jumlah_kata
    FROM dokumen d
    LEFT JOIN dokumen_teks dt ON dt.dokumen_id = d.id
    WHERE COALESCE(dt.teks_lengkap, d.teks_cuplikan) IS NOT NULL
      AND LENGTH(TRIM(COALESCE(dt.teks_lengkap, d.teks_cuplikan))) > 0
    ORDER BY d.created_at DESC
  `);

  const stmtListCorpusExcept = db.prepare(`
    SELECT d.id AS dokumen_id, d.user_id, d.user_email, d.judul, d.jenis_dokumen, d.created_at,
           COALESCE(dt.teks_lengkap, d.teks_cuplikan) AS teks_lengkap,
           dt.teks_hash,
           COALESCE(dt.jumlah_kata, d.teks_kata) AS jumlah_kata
    FROM dokumen d
    LEFT JOIN dokumen_teks dt ON dt.dokumen_id = d.id
    WHERE LOWER(d.id) <> LOWER(?)
      AND COALESCE(dt.teks_lengkap, d.teks_cuplikan) IS NOT NULL
      AND LENGTH(TRIM(COALESCE(dt.teks_lengkap, d.teks_cuplikan))) > 0
    ORDER BY d.created_at DESC
  `);

  const stmtCountDokumen = db.prepare('SELECT COUNT(*) AS total FROM dokumen');
  const stmtDeleteDokumen = db.prepare('DELETE FROM dokumen WHERE LOWER(id) = LOWER(?)');
  const stmtSelectStrukturByDoc = db.prepare(
    'SELECT bagian, terdeteksi FROM struktur_dokumen WHERE dokumen_id = ?',
  );
  const stmtSelectPassagesByDoc = db.prepare(
    'SELECT teks, similarity_percentage, source_reference FROM flagged_passages WHERE dokumen_id = ? ORDER BY urutan ASC',
  );
  const stmtSelectAllStruktur = db.prepare('SELECT dokumen_id, bagian, terdeteksi FROM struktur_dokumen');
  const stmtSelectAllPassages = db.prepare(
    'SELECT dokumen_id, teks, similarity_percentage, source_reference FROM flagged_passages ORDER BY dokumen_id, urutan ASC',
  );

  const stmtGetAiConfig = db.prepare('SELECT * FROM ai_config WHERE id = 1');
  const stmtUpsertFileBlob = db.prepare(`
    INSERT INTO file_blobs (kategori, nama_tersimpan, mime_type, ukuran_byte, konten, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(kategori, nama_tersimpan) DO UPDATE SET
      mime_type = excluded.mime_type,
      ukuran_byte = excluded.ukuran_byte,
      konten = excluded.konten,
      created_at = excluded.created_at
  `);
  const stmtGetFileBlob = db.prepare(`
    SELECT kategori, nama_tersimpan, mime_type, ukuran_byte, konten, created_at
    FROM file_blobs
    WHERE kategori = ? AND nama_tersimpan = ?
  `);
  const stmtDeleteFileBlob = db.prepare(`
    DELETE FROM file_blobs
    WHERE kategori = ? AND nama_tersimpan = ?
  `);
  const stmtUpsertAiConfig = db.prepare(`
    INSERT INTO ai_config (
      id, aktif, penyedia, model, endpoint, api_key, suhu, max_token, timeout,
      ambang_tinggi, ambang_sedang, maks_ukuran, simpan_riwayat, tampil_sumber,
      koreksi_otomatis, diperbarui, diperbarui_oleh
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      aktif = excluded.aktif,
      penyedia = excluded.penyedia,
      model = excluded.model,
      endpoint = excluded.endpoint,
      api_key = excluded.api_key,
      suhu = excluded.suhu,
      max_token = excluded.max_token,
      timeout = excluded.timeout,
      ambang_tinggi = excluded.ambang_tinggi,
      ambang_sedang = excluded.ambang_sedang,
      maks_ukuran = excluded.maks_ukuran,
      simpan_riwayat = excluded.simpan_riwayat,
      tampil_sumber = excluded.tampil_sumber,
      koreksi_otomatis = excluded.koreksi_otomatis,
      diperbarui = excluded.diperbarui,
      diperbarui_oleh = excluded.diperbarui_oleh
  `);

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
      overall_similarity_score: typeof row.skor === 'number' ? row.skor : 0,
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
        ukuran_byte: typeof row.berkas_ukuran_byte === 'number' ? row.berkas_ukuran_byte : null,
        ukuran: row.berkas_ukuran || null,
      },
    };
  }

  function insertResultRaw(rekaman) {
    const meta = rekaman.document_metadata || {};
    const berkas = rekaman.berkas || {};
    const teks = rekaman.teks_dokumen || {};
    const llm = rekaman.llm || {};

    stmtInsertDokumen.run(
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
    );

    stmtInsertHasil.run(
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
    );

    const struktur = rekaman.structure_analysis || {};
    Object.entries(struktur).forEach(([bagian, ada]) => {
      stmtInsertStruktur.run(rekaman.id, bagian, ada ? 1 : 0);
    });

    const passages = Array.isArray(rekaman.flagged_passages) ? rekaman.flagged_passages : [];
    passages.forEach((p, idx) => {
      stmtInsertPassage.run(
        rekaman.id,
        idx,
        String(p.text || ''),
        typeof p.similarity_percentage === 'number' ? p.similarity_percentage : 0,
        p.source_reference === undefined ? null : p.source_reference,
      );
    });

    if (rekaman._corpus_teks && rekaman._corpus_teks.teks_lengkap) {
      stmtInsertDokumenTeks.run(
        rekaman.id,
        String(rekaman._corpus_teks.teks_lengkap),
        String(rekaman._corpus_teks.teks_hash || ''),
        rekaman._corpus_teks.jumlah_kata ?? teks.jumlah_kata ?? null,
      );
    }
  }

  /* ---- Migrasi otomatis dari berkas JSON lama + seed bawaan ---- */
  function migrateAndSeed() {
    // 1. Migrasi pengguna dari users.json (idempotent)
    const legacyUsers = bacaJsonAman(config.LEGACY_USERS_FILE, null);
    if (Array.isArray(legacyUsers) && legacyUsers.length) {
      withTransaction(() => {
        for (const u of legacyUsers) {
          if (!u || !u.id || !u.email || !u.password_hash) continue;
          stmtInsertUserIgnore.run(
            u.id,
            u.nama || 'Pengguna',
            u.nim || null,
            String(u.email).toLowerCase(),
            u.password_hash,
            u.peran || config.PERAN_MAHASISWA,
            u.status || config.STATUS_AKTIF,
            u.dibuat || new Date().toISOString(),
            u.terakhir_masuk || null,
          );
        }
      });
    }

    // Seed akun bawaan bila tabel pengguna masih kosong
    const userCount = Number(stmtCountUsers.get().total || 0);
    if (userCount === 0) {
      const sekarang = new Date().toISOString();
      const adminEmail = String(config.SEED_ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase();
      const adminPassword = String(config.SEED_ADMIN_PASSWORD || 'admin123');
      withTransaction(() => {
        if (config.SEED_DEMO_USERS !== false) {
          stmtInsertUser.run(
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
          );
        }
        stmtInsertUser.run(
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
        );
      });
    }

    // 2. Migrasi hasil analisis dari hasil-analisis.json (idempotent)
    const legacyResults = bacaJsonAman(config.LEGACY_DB_FILE, null);
    if (Array.isArray(legacyResults) && legacyResults.length) {
      withTransaction(() => {
        for (const r of legacyResults) {
          if (!r || !r.id) continue;
          insertResultRaw(r);
        }
      });
    }

    // 3. Migrasi konfigurasi AI dari ai-config.json bila belum ada di tabel ai_config
    const existingCfg = stmtGetAiConfig.get();
    if (!existingCfg) {
      const legacyCfg = bacaJsonAman(config.LEGACY_AI_CONFIG_FILE, null);
      if (legacyCfg && typeof legacyCfg === 'object' && !Array.isArray(legacyCfg)) {
        saveAiConfig(legacyCfg);
      }
    }

    // 4. Seed & sinkron paket langganan bawaan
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
    withTransaction(() => {
      for (const p of defaultPlans) {
        stmtInsertPlanIgnore.run(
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
        );
      }
    });
  }

  /* ---- Public Repository API ---- */
  function listUsers() {
    return stmtListUsers.all().map(toPlainUser);
  }

  function countUsers() {
    return Number(stmtCountUsers.get().total || 0);
  }

  function findUserById(id) {
    if (!id) return null;
    return toPlainUser(stmtFindUserById.get(String(id)));
  }

  function findUserByEmail(email) {
    const kunci = String(email || '').trim().toLowerCase();
    if (!kunci) return null;
    return toPlainUser(stmtFindUserByEmail.get(kunci));
  }

  function createUser(user) {
    stmtInsertUser.run(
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
    );
    return findUserById(user.id) || user;
  }

  function updateLastLogin(id, isoTime) {
    stmtUpdateLastLogin.run(isoTime, id);
  }

  function updateUserProfile(id, { nama, nim }) {
    stmtUpdateUserProfile.run(nama, nim || null, id);
    return findUserById(id);
  }

  function updateUserPassword(id, passwordHash, tokenValidAfter = null) {
    const existing = findUserById(id);
    const validAfter = tokenValidAfter !== null
      ? Number(tokenValidAfter)
      : Math.max(Date.now(), Number(existing?.token_valid_after) || 0) + 1;
    stmtUpdateUserPassword.run(passwordHash, validAfter, id);
    return findUserById(id);
  }

  function updateUserStatus(id, status) {
    stmtUpdateUserStatus.run(status, id);
    return findUserById(id);
  }

  function updateUserRole(id, peran) {
    stmtUpdateUserRole.run(peran, id);
    return findUserById(id);
  }

  function updateUserSubscription(id, { paket, premium_berakhir }) {
    stmtUpdateUserSubscription.run(paket || config.PAKET_GRATIS, premium_berakhir || null, id);
    return findUserById(id);
  }

  function listPlans() {
    return stmtListPlans.all().map(toPlainPlan);
  }

  function listAllPlans() {
    return stmtListAllPlans.all().map(toPlainPlan);
  }

  function findPlanByKode(kode) {
    if (!kode) return null;
    return toPlainPlan(stmtFindPlanByKode.get(String(kode).trim()));
  }

  function updatePlan(kode, fields) {
    stmtUpdatePlan.run(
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
    );
    return findPlanByKode(kode);
  }

  function getPaymentSettings() {
    const row = stmtGetPaymentSettings.get();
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

  function savePaymentSettings(settings) {
    stmtUpsertPaymentSettings.run(
      settings.manual_aktif === false ? 0 : 1,
      settings.bank_name || '',
      settings.bank_account || '',
      settings.bank_holder || '',
      settings.ewallet_info || '',
      settings.expiry_hours ?? null,
      settings.diperbarui || new Date().toISOString(),
      settings.diperbarui_oleh || null,
    );
    return getPaymentSettings();
  }

  function createAuditLog({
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
    stmtInsertAuditLog.run(
      id,
      actor_id,
      actor_email,
      String(aksi),
      target_type,
      target_id,
      detail ? JSON.stringify(detail) : null,
      ip_address,
      created_at,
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

  function queryAuditLogs(query = {}) {
    const aksi      = ambilField(query, 'aksi', 'action');
    const kataKunci = ambilField(query, 'q').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), 200);
    const offset    = Math.max(parseInt(query.offset, 10) || 0, 0);

    const conditions = [];
    const params = [];

    if (aksi) {
      conditions.push('UPPER(aksi) = UPPER(?)');
      params.push(aksi);
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      conditions.push(
        "(LOWER(COALESCE(actor_email, '')) LIKE ? OR LOWER(COALESCE(aksi, '')) LIKE ? "
        + "OR LOWER(COALESCE(target_type, '')) LIKE ? OR LOWER(COALESCE(target_id, '')) LIKE ? "
        + "OR LOWER(COALESCE(detail_json, '')) LIKE ?)",
      );
      params.push(pola, pola, pola, pola, pola);
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = db.prepare(`SELECT COUNT(*) AS total FROM audit_logs ${whereSql}`).get(...params);
    const total = Number(countRow?.total || 0);

    const rows = db.prepare(`
      SELECT *
      FROM audit_logs
      ${whereSql}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    const aksiTersedia = stmtListAuditActions.all().map((r) => r.aksi);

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

  function findResultTextById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    const row = stmtSelectDokumenTextById.get(kunci);
    if (!row) return null;
    const lengkap = row.teks_lengkap && String(row.teks_lengkap).trim().length > 0;
    return {
      id: row.id,
      teks_lengkap: lengkap ? String(row.teks_lengkap) : String(row.teks_cuplikan || ''),
      teks_penuh_tersedia: Boolean(lengkap),
      jumlah_kata: row.jumlah_kata ?? row.teks_kata ?? null,
    };
  }

  function createTransaction(tx) {
    stmtInsertTx.run(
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
    );
    return findTransactionById(tx.id);
  }

  function findTransactionById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    return toPlainTransaction(stmtFindTxById.get(kunci));
  }

  function listTransactionsByUser(userId) {
    if (!userId) return [];
    return stmtListTxByUser.all(String(userId)).map(toPlainTransaction);
  }

  function listAllTransactions() {
    return stmtListTxAll.all().map(toPlainTransaction);
  }

  function updateTransactionSnap(id, { snap_token, payment_url, updated_at }) {
    stmtUpdateTxSnap.run(snap_token || null, payment_url || null, updated_at, id);
    return findTransactionById(id);
  }

  function updateTransactionProof(id, {
    status,
    bukti_nama_asli,
    bukti_tersimpan,
    bukti_mime,
    bukti_ukuran_byte,
    catatan_pengguna,
    updated_at,
  }) {
    stmtUpdateTxProof.run(
      status,
      bukti_nama_asli || null,
      bukti_tersimpan || null,
      bukti_mime || null,
      bukti_ukuran_byte ?? null,
      catatan_pengguna || null,
      updated_at,
      id,
    );
    return findTransactionById(id);
  }

  function updateTransactionStatus(id, {
    status,
    midtrans_status = null,
    midtrans_type = null,
    external_id = null,
    catatan_admin = null,
    diverifikasi_oleh = null,
    dibayar_pada = null,
    updated_at,
  }) {
    stmtUpdateTxStatus.run(
      status,
      midtrans_status,
      midtrans_type,
      external_id,
      catatan_admin,
      diverifikasi_oleh,
      dibayar_pada,
      updated_at,
      id,
    );
    return findTransactionById(id);
  }

  function expireOverdueTransactions({ nowIso = new Date().toISOString(), userId = null, txId = null } = {}) {
    if (txId) {
      const info = stmtExpireOverdueTxById.run(nowIso, String(txId).trim(), nowIso);
      return Number(info.changes || 0);
    }
    if (userId) {
      const info = stmtExpireOverdueTxByUser.run(nowIso, String(userId), nowIso);
      return Number(info.changes || 0);
    }
    const info = stmtExpireOverdueTxAll.run(nowIso, nowIso);
    return Number(info.changes || 0);
  }

  function findActivePendingTransaction(userId, paketKode) {
    if (!userId || !paketKode) return null;
    return toPlainTransaction(stmtFindActivePendingTx.get(String(userId), String(paketKode).trim().toLowerCase()));
  }

  function recordQuotaUsage(userId, dokumenId, periodeBulan, isoTime = new Date().toISOString()) {
    if (!userId) return;
    stmtInsertQuotaUsage.run(String(userId), dokumenId || null, String(periodeBulan), isoTime);
  }

  function countQuotaUsage(userId, periodeBulan) {
    if (!userId) return 0;
    return Number(stmtCountQuotaUsage.get(String(userId), String(periodeBulan)).total || 0);
  }

  function revokeToken(tokenHash, exp) {
    stmtPruneRevokedTokens.run(Date.now());
    stmtRevokeToken.run(tokenHash, Number(exp) || Date.now());
  }

  function isTokenRevoked(tokenHash) {
    return Boolean(stmtIsTokenRevoked.get(tokenHash, Date.now()));
  }

  function listResults() {
    const rows = stmtSelectDokumenAll.all();
    if (!rows.length) return [];

    const strukturMap = new Map();
    for (const s of stmtSelectAllStruktur.all()) {
      const list = strukturMap.get(s.dokumen_id) || [];
      list.push(s);
      strukturMap.set(s.dokumen_id, list);
    }

    const passageMap = new Map();
    for (const p of stmtSelectAllPassages.all()) {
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

  function countResults() {
    return Number(stmtCountDokumen.get().total || 0);
  }

  function findResultById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    const row = stmtSelectDokumenById.get(kunci);
    if (!row) return null;
    return hydrateRecord(
      row,
      stmtSelectStrukturByDoc.all(row.id),
      stmtSelectPassagesByDoc.all(row.id),
    );
  }

  function insertResult(rekaman) {
    withTransaction(() => {
      insertResultRaw(rekaman);
    });
    corpusVersion += 1;
    return rekaman;
  }

  function deleteResultById(id) {
    const existing = findResultById(id);
    if (!existing) return null;
    stmtDeleteDokumen.run(existing.id);
    corpusVersion += 1;
    return existing;
  }

  function getCorpusVersion() {
    return corpusVersion;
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

  function createJob(job) {
    // Bersihkan job selesai/gagal yang lebih lama dari 24 jam
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    stmtPruneOldJobs.run(cutoff);

    const now = job.waktu_mulai || new Date().toISOString();
    stmtInsertJob.run(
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
    );
    return findJobById(job.id);
  }

  function findJobById(id) {
    const kunci = String(id || '').trim();
    if (!kunci) return null;
    return toPlainJob(stmtFindJobById.get(kunci));
  }

  function updateJob(id, patch = {}) {
    const now = patch.updated_at || new Date().toISOString();
    stmtUpdateJob.run(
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
    );
    return findJobById(id);
  }

  function listCorpusDocuments(excludeDokumenId = null) {
    const exclude = String(excludeDokumenId || '').trim();
    const rows = exclude ? stmtListCorpusExcept.all(exclude) : stmtListCorpusAll.all();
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
      conditions.push('d.user_id = ?');
      params.push(String(pengguna.id));
    }
    if (nim) {
      conditions.push('d.nim = ?');
      params.push(nim);
    }
    if (jenis) {
      conditions.push("LOWER(COALESCE(d.jenis_dokumen, '')) LIKE ?");
      params.push(`%${jenis.toLowerCase()}%`);
    }
    if (klasifikasi) {
      conditions.push("LOWER(COALESCE(h.klasifikasi, '')) = LOWER(?)");
      params.push(klasifikasi);
    }
    if (dari) {
      conditions.push('d.created_at >= ?');
      params.push(dari);
    }
    if (sampai) {
      const batas = /^\d{4}-\d{2}-\d{2}$/.test(sampai) ? `${sampai}T23:59:59.999Z` : sampai;
      conditions.push('d.created_at <= ?');
      params.push(batas);
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      conditions.push(
        "(LOWER(COALESCE(d.judul, '')) LIKE ? OR LOWER(COALESCE(d.nama, '')) LIKE ? "
        + "OR LOWER(COALESCE(d.nim, '')) LIKE ? OR LOWER(COALESCE(d.jenis_dokumen, '')) LIKE ? "
        + "OR LOWER(COALESCE(d.berkas_nama_asli, '')) LIKE ?)",
      );
      params.push(pola, pola, pola, pola, pola);
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return { whereSql, params };
  }

  function hydratePageRows(rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(', ');

    const strukturMap = new Map();
    const strukturRows = db.prepare(
      `SELECT dokumen_id, bagian, terdeteksi FROM struktur_dokumen WHERE dokumen_id IN (${placeholders})`,
    ).all(...ids);
    for (const s of strukturRows) {
      const list = strukturMap.get(s.dokumen_id) || [];
      list.push(s);
      strukturMap.set(s.dokumen_id, list);
    }

    const passageMap = new Map();
    const passageRows = db.prepare(
      `SELECT dokumen_id, teks, similarity_percentage, source_reference
       FROM flagged_passages
       WHERE dokumen_id IN (${placeholders})
       ORDER BY dokumen_id, urutan ASC`,
    ).all(...ids);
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

  /**
   * Filter, sort & paging langsung di SQLite (tanpa full-table load ke RAM).
   * Isolasi data diterapkan ketat: pengguna non-admin hanya dapat melihat miliknya sendiri.
   */
  function queryResults(query = {}, pengguna = null) {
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

    const countRow = db.prepare(`
      SELECT COUNT(*) AS total
      FROM dokumen d
      LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
      ${whereSql}
    `).get(...params);
    const total = Number(countRow?.total || 0);

    const rows = db.prepare(`
      SELECT d.*, h.skor, h.klasifikasi, h.analysis_engine,
             h.llm_mode, h.llm_model, h.llm_endpoint_host, h.llm_json_mode,
             h.llm_percobaan, h.llm_durasi_ms, h.llm_kata_terkirim, h.llm_dipotong,
             h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json,
             h.external_refs_json
      FROM dokumen d
      LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
      ${whereSql}
      ${orderSql}
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    return {
      total,
      limit,
      offset,
      data: hydratePageRows(rows),
    };
  }

  /**
   * Agregasi ringkasan klasifikasi & rata-rata skor langsung di SQLite.
   */
  function getHistorySummary(query = {}, pengguna = null) {
    const { whereSql, params } = buildResultsWhereClause(query, pengguna);
    const row = db.prepare(`
      SELECT
        COUNT(*) AS total,
        COUNT(DISTINCT d.judul) AS dokumen_unik,
        SUM(CASE WHEN h.klasifikasi = 'Tinggi' THEN 1 ELSE 0 END) AS tinggi,
        SUM(CASE WHEN h.klasifikasi = 'Sedang' THEN 1 ELSE 0 END) AS sedang,
        SUM(CASE WHEN h.klasifikasi = 'Rendah' THEN 1 ELSE 0 END) AS rendah,
        AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS avg_skor
      FROM dokumen d
      LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
      ${whereSql}
    `).get(...params);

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

  /**
   * Agregasi aktivitas dokumen per pengguna di SQLite.
   */
  function getUserActivityStats() {
    return db.prepare(`
      SELECT
        d.user_id,
        d.nim,
        COUNT(*) AS jumlah_dokumen,
        SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS jumlah_pemeriksaan,
        AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS rata_rata_skor,
        MAX(d.created_at) AS terakhir_memeriksa
      FROM dokumen d
      LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
      GROUP BY d.user_id, d.nim
    `).all().map((r) => ({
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

  /**
   * Query & agregasi dokumen untuk Panel Admin langsung di SQLite.
   */
  function queryAdminDocuments(query = {}) {
    const kataKunci = ambilField(query, 'q').toLowerCase();
    const nim       = ambilField(query, 'nim');
    const jenis     = ambilField(query, 'jenis_dokumen', 'jenis').toLowerCase();
    const status    = ambilField(query, 'status').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
    const offset    = Math.max(parseInt(query.offset, 10) || 0, 0);

    const conditions = [];
    const params = [];

    if (nim) {
      conditions.push('d.nim = ?');
      params.push(nim);
    }
    if (jenis) {
      conditions.push("LOWER(COALESCE(d.jenis_dokumen, '')) LIKE ?");
      params.push(`%${jenis}%`);
    }
    if (status === 'diperiksa') {
      conditions.push('h.skor IS NOT NULL');
    } else if (status === 'belum') {
      conditions.push('h.skor IS NULL');
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      conditions.push(
        "(LOWER(COALESCE(d.judul, '')) LIKE ? OR LOWER(COALESCE(d.nama, '')) LIKE ? "
        + "OR LOWER(COALESCE(d.nim, '')) LIKE ? OR LOWER(COALESCE(d.jenis_dokumen, '')) LIKE ? "
        + "OR LOWER(COALESCE(d.berkas_nama_asli, '')) LIKE ?)",
      );
      params.push(pola, pola, pola, pola, pola);
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const agg = db.prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(COALESCE(d.berkas_ukuran_byte, 0)), 0) AS total_bytes,
        SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS diperiksa,
        SUM(CASE WHEN h.skor IS NULL THEN 1 ELSE 0 END) AS belum_diperiksa,
        AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS avg_skor
      FROM dokumen d
      LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
      ${whereSql}
    `).get(...params);

    const rows = db.prepare(`
      SELECT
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
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    const data = rows.map((r) => ({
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
        ukuran_byte: typeof r.berkas_ukuran_byte === 'number' ? r.berkas_ukuran_byte : null,
      },
      skor: typeof r.skor === 'number' ? r.skor : null,
      klasifikasi: r.klasifikasi || null,
      jumlah_temuan: Number(r.jumlah_temuan || 0),
      diunggah_pada: r.created_at || null,
      diperiksa: typeof r.skor === 'number',
      analysis_engine: r.analysis_engine || null,
    }));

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

  /**
   * Query, agregasi aktivitas & pagination pengguna untuk Panel Admin langsung di SQLite.
   */
  function queryAdminUsers(query = {}, nowIso = new Date().toISOString()) {
    const kataKunci = ambilField(query, 'q').toLowerCase();
    const peran     = ambilField(query, 'peran', 'role');
    const status    = ambilField(query, 'status');
    const urut      = ambilField(query, 'urut', 'sort').toLowerCase();
    const limit     = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
    const offset    = Math.max(parseInt(query.offset, 10) || 0, 0);

    const conditions = [];
    const params = [];

    if (peran) {
      conditions.push('LOWER(u.peran) = LOWER(?)');
      params.push(peran);
    }
    if (status) {
      conditions.push('LOWER(u.status) = LOWER(?)');
      params.push(status);
    }
    if (kataKunci) {
      const pola = `%${kataKunci}%`;
      conditions.push(
        "(LOWER(COALESCE(u.nama, '')) LIKE ? OR LOWER(COALESCE(u.email, '')) LIKE ? "
        + "OR LOWER(COALESCE(u.nim, '')) LIKE ? OR LOWER(COALESCE(u.peran, '')) LIKE ? "
        + "OR LOWER(COALESCE(u.status, '')) LIKE ?)",
      );
      params.push(pola, pola, pola, pola, pola);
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

    const totalRow = db.prepare(`SELECT COUNT(*) AS total FROM pengguna u ${whereSql}`).get(...params);
    const total = Number(totalRow?.total || 0);

    const rows = db.prepare(`
      WITH stats_uid AS (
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
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    const summaryRow = db.prepare(`
      SELECT
        SUM(CASE WHEN peran = ? THEN 1 ELSE 0 END) AS mahasiswa,
        SUM(CASE WHEN peran = ? THEN 1 ELSE 0 END) AS administrator,
        SUM(CASE WHEN status = ? THEN 1 ELSE 0 END) AS aktif,
        SUM(CASE WHEN paket = ? AND premium_berakhir IS NOT NULL AND julianday(premium_berakhir) > julianday(?) THEN 1 ELSE 0 END) AS premium
      FROM pengguna
    `).get(config.PERAN_MAHASISWA, config.PERAN_ADMIN, config.STATUS_AKTIF, config.PAKET_PREMIUM, nowIso);

    const docSummaryRow = db.prepare(`
      SELECT
        COUNT(*) AS total_dokumen,
        SUM(CASE WHEN h.skor IS NOT NULL THEN 1 ELSE 0 END) AS total_pemeriksaan,
        AVG(CASE WHEN h.skor IS NOT NULL THEN h.skor END) AS avg_skor
      FROM dokumen d
      LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
    `).get();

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

  function getAiConfig() {
    return toPlainAiConfig(stmtGetAiConfig.get());
  }

  function hasAiConfig() {
    return Boolean(stmtGetAiConfig.get());
  }

  function saveAiConfig(cfg) {
    stmtUpsertAiConfig.run(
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
    );
    return true;
  }

  function saveFileBlob({
    kategori,
    nama_tersimpan,
    mime_type = null,
    ukuran_byte = null,
    konten,
    created_at = new Date().toISOString(),
  }) {
    if (!kategori || !nama_tersimpan || !konten) return false;
    const buf = Buffer.isBuffer(konten) ? konten : Buffer.from(konten);
    stmtUpsertFileBlob.run(
      String(kategori),
      String(nama_tersimpan),
      mime_type || null,
      ukuran_byte ?? buf.length,
      buf,
      created_at,
    );
    return true;
  }

  function getFileBlob(kategori, namaTersimpan) {
    if (!kategori || !namaTersimpan) return null;
    const row = stmtGetFileBlob.get(String(kategori), String(namaTersimpan));
    if (!row || !row.konten) return null;
    return {
      kategori: row.kategori,
      nama_tersimpan: row.nama_tersimpan,
      mime_type: row.mime_type || null,
      ukuran_byte: row.ukuran_byte != null ? Number(row.ukuran_byte) : row.konten.length,
      konten: Buffer.from(row.konten),
      created_at: row.created_at || null,
    };
  }

  function deleteFileBlob(kategori, namaTersimpan) {
    if (!kategori || !namaTersimpan) return false;
    const info = stmtDeleteFileBlob.run(String(kategori), String(namaTersimpan));
    return Number(info.changes || 0) > 0;
  }

  function close() {
    try {
      db.close();
    } catch {
      /* sudah ditutup */
    }
  }

  migrateAndSeed();

  return {
    driver: 'sqlite',
    isPersistent: !config.IS_VERCEL,
    storageMode: config.STORAGE_MODE || (config.IS_VERCEL ? 'ephemeral-tmp' : 'persistent-disk'),
    ready: Promise.resolve(),
    dbPath: config.SQLITE_FILE,
    dbRelPath: path.relative(config.ROOT_DIR, config.SQLITE_FILE) || config.SQLITE_FILE,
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
  };
}

module.exports = { createDatabase };
