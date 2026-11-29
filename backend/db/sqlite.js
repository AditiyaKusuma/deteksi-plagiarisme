'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('../utils/security');
const { buatIdPengguna, ambilField } = require('../utils/helpers');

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
  google_id         TEXT,
  avatar_url        TEXT,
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
  corpus_json        TEXT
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

CREATE INDEX IF NOT EXISTS idx_dokumen_user_id ON dokumen(user_id);
CREATE INDEX IF NOT EXISTS idx_dokumen_created_at ON dokumen(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dokumen_nim ON dokumen(nim);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_exp ON revoked_tokens(exp);
CREATE INDEX IF NOT EXISTS idx_transaksi_user_id ON transaksi_pembayaran(user_id);
CREATE INDEX IF NOT EXISTS idx_transaksi_status ON transaksi_pembayaran(status);
CREATE INDEX IF NOT EXISTS idx_transaksi_created_at ON transaksi_pembayaran(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_penggunaan_kuota_user_periode ON penggunaan_kuota(user_id, periode_bulan);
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
    google_id: row.google_id || null,
    avatar_url: row.avatar_url || null,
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
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  fs.mkdirSync(config.UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(config.PROOF_DIR, { recursive: true });

  const db = new DatabaseSync(config.SQLITE_FILE);
  db.exec('PRAGMA journal_mode = WAL;');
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
  if (!userCols.has('google_id')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN google_id TEXT');
  }
  if (!userCols.has('avatar_url')) {
    db.exec('ALTER TABLE pengguna ADD COLUMN avatar_url TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_pengguna_google_id ON pengguna(google_id)');

  // Migrasi kolom corpus_json pada hasil_analisis untuk database yang sudah ada
  const hasilCols = new Set(db.prepare('PRAGMA table_info(hasil_analisis)').all().map((c) => c.name));
  if (!hasilCols.has('corpus_json')) {
    db.exec('ALTER TABLE hasil_analisis ADD COLUMN corpus_json TEXT');
  }

  function withTransaction(fn) {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  /* ---- Statements ---- */
  const stmtInsertUser = db.prepare(`
    INSERT INTO pengguna (id, nama, nim, email, password_hash, peran, status, google_id, avatar_url, dibuat, terakhir_masuk)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtInsertUserIgnore = db.prepare(`
    INSERT OR IGNORE INTO pengguna (id, nama, nim, email, password_hash, peran, status, dibuat, terakhir_masuk)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtListUsers = db.prepare('SELECT * FROM pengguna');
  const stmtCountUsers = db.prepare('SELECT COUNT(*) AS total FROM pengguna');
  const stmtFindUserById = db.prepare('SELECT * FROM pengguna WHERE id = ?');
  const stmtFindUserByEmail = db.prepare('SELECT * FROM pengguna WHERE LOWER(email) = LOWER(?)');
  const stmtFindUserByGoogleId = db.prepare('SELECT * FROM pengguna WHERE google_id = ?');
  const stmtUpdateLastLogin = db.prepare('UPDATE pengguna SET terakhir_masuk = ? WHERE id = ?');
  const stmtUpdateUserProfile = db.prepare('UPDATE pengguna SET nama = ?, nim = ? WHERE id = ?');
  const stmtUpdateUserPassword = db.prepare('UPDATE pengguna SET password_hash = ? WHERE id = ?');
  const stmtLinkUserGoogle = db.prepare('UPDATE pengguna SET google_id = ?, avatar_url = COALESCE(?, avatar_url) WHERE id = ?');
  const stmtUpdateUserStatus = db.prepare('UPDATE pengguna SET status = ? WHERE id = ?');
  const stmtUpdateUserRole = db.prepare('UPDATE pengguna SET peran = ? WHERE id = ?');
  const stmtUpdateUserSubscription = db.prepare(
    'UPDATE pengguna SET paket = ?, premium_berakhir = ? WHERE id = ?',
  );

  const stmtUpsertPlan = db.prepare(`
    INSERT INTO paket_langganan (
      kode, nama, deskripsi, harga, durasi_hari, kuota_bulanan, maks_ukuran_mb,
      fitur_json, unggulan, urutan, aktif
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(kode) DO UPDATE SET
      nama = excluded.nama,
      deskripsi = excluded.deskripsi,
      harga = excluded.harga,
      durasi_hari = excluded.durasi_hari,
      kuota_bulanan = excluded.kuota_bulanan,
      maks_ukuran_mb = excluded.maks_ukuran_mb,
      fitur_json = excluded.fitur_json,
      unggulan = excluded.unggulan,
      urutan = excluded.urutan,
      aktif = excluded.aktif
  `);
  const stmtListPlans = db.prepare('SELECT * FROM paket_langganan WHERE aktif = 1 ORDER BY urutan ASC');
  const stmtFindPlanByKode = db.prepare('SELECT * FROM paket_langganan WHERE kode = ?');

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

  const stmtInsertQuotaUsage = db.prepare(`
    INSERT INTO penggunaan_kuota (user_id, dokumen_id, periode_bulan, created_at)
    VALUES (?, ?, ?, ?)
  `);
  const stmtCountQuotaUsage = db.prepare(`
    SELECT COUNT(*) AS total
    FROM penggunaan_kuota
    WHERE user_id = ? AND periode_bulan = ?
  `);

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
      llm_bagian, llm_koreksi, llm_token_json, llm_peringatan, corpus_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
           h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json
    FROM dokumen d
    LEFT JOIN hasil_analisis h ON h.dokumen_id = d.id
    ORDER BY d.created_at DESC
  `);

  const stmtSelectDokumenById = db.prepare(`
    SELECT d.*, h.skor, h.klasifikasi, h.analysis_engine,
           h.llm_mode, h.llm_model, h.llm_endpoint_host, h.llm_json_mode,
           h.llm_percobaan, h.llm_durasi_ms, h.llm_kata_terkirim, h.llm_dipotong,
           h.llm_bagian, h.llm_koreksi, h.llm_token_json, h.llm_peringatan, h.corpus_json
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

    return {
      status: 'success',
      id: row.id,
      created_at: row.created_at,
      overall_similarity_score: typeof row.skor === 'number' ? row.skor : 0,
      classification_level: row.klasifikasi || 'Rendah',
      analysis_engine: row.analysis_engine || null,
      structure_analysis,
      flagged_passages,
      corpus_similarity: parseJsonOrNull(row.corpus_json),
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
      withTransaction(() => {
        stmtInsertUser.run(
          buatIdPengguna(),
          'Aditiya Kusuma',
          '11241002',
          'aditiya@example.com',
          hashPassword('aditiya123'),
          config.PERAN_MAHASISWA,
          config.STATUS_AKTIF,
          null,
          null,
          sekarang,
          null,
        );
        stmtInsertUser.run(
          buatIdPengguna(),
          'Administrator Sistem',
          null,
          'admin@example.com',
          hashPassword('admin123'),
          config.PERAN_ADMIN,
          config.STATUS_AKTIF,
          null,
          null,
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
        stmtUpsertPlan.run(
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

  function findUserByGoogleId(googleId) {
    const kunci = String(googleId || '').trim();
    if (!kunci) return null;
    return toPlainUser(stmtFindUserByGoogleId.get(kunci));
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
      user.google_id || null,
      user.avatar_url || null,
      user.dibuat,
      user.terakhir_masuk || null,
    );
    return findUserById(user.id) || user;
  }

  function linkUserGoogle(id, { google_id, avatar_url = null }) {
    stmtLinkUserGoogle.run(String(google_id || '').trim() || null, avatar_url || null, id);
    return findUserById(id);
  }

  function updateLastLogin(id, isoTime) {
    stmtUpdateLastLogin.run(isoTime, id);
  }

  function updateUserProfile(id, { nama, nim }) {
    stmtUpdateUserProfile.run(nama, nim || null, id);
    return findUserById(id);
  }

  function updateUserPassword(id, passwordHash) {
    stmtUpdateUserPassword.run(passwordHash, id);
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

  function findPlanByKode(kode) {
    if (!kode) return null;
    return toPlainPlan(stmtFindPlanByKode.get(String(kode).trim()));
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
    return rekaman;
  }

  function deleteResultById(id) {
    const existing = findResultById(id);
    if (!existing) return null;
    stmtDeleteDokumen.run(existing.id);
    return existing;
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

  /**
   * Filter & paging konsisten untuk /api/history, /api/results, dan /api/admin/histories.
   * Isolasi data diterapkan ketat: pengguna non-admin hanya dapat melihat miliknya sendiri,
   * namun tetap bisa memakai semua filter (klasifikasi, q, dari, sampai, limit, offset).
   */
  function queryResults(query = {}, pengguna = null) {
    const nim         = ambilField(query, 'nim');
    const klasifikasi = ambilField(query, 'classification_level', 'klasifikasi');
    const kataKunci   = ambilField(query, 'q').toLowerCase();
    const dari        = ambilField(query, 'dari', 'tanggal_dari');
    const sampai      = ambilField(query, 'sampai', 'tanggal_sampai');
    const limit       = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
    const offset      = Math.max(parseInt(query.offset, 10) || 0, 0);

    let data = listResults();

    if (pengguna && pengguna.peran !== config.PERAN_ADMIN) {
      const pemilik = pengguna.id;
      data = data.filter((r) => r.document_metadata && r.document_metadata.user_id === pemilik);
    }

    if (nim) {
      data = data.filter((r) => r.document_metadata && r.document_metadata.nim === nim);
    }
    if (klasifikasi) {
      data = data.filter((r) => (r.classification_level || '').toLowerCase() === klasifikasi.toLowerCase());
    }
    if (dari) {
      data = data.filter((r) => String(r.created_at || '') >= dari);
    }
    if (sampai) {
      const batas = /^\d{4}-\d{2}-\d{2}$/.test(sampai) ? `${sampai}T23:59:59.999Z` : sampai;
      data = data.filter((r) => String(r.created_at || '') <= batas);
    }
    if (kataKunci) {
      data = data.filter((r) => {
        const meta = r.document_metadata || {};
        return [meta.judul, meta.nama, meta.nim, meta.jenis_dokumen]
          .some((nilai) => String(nilai || '').toLowerCase().includes(kataKunci));
      });
    }

    return {
      total: data.length,
      limit,
      offset,
      data: data.slice(offset, offset + limit),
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

  function close() {
    try {
      db.close();
    } catch {
      /* sudah ditutup */
    }
  }

  migrateAndSeed();

  return {
    dbPath: config.SQLITE_FILE,
    dbRelPath: path.relative(config.ROOT_DIR, config.SQLITE_FILE) || config.SQLITE_FILE,
    listUsers,
    countUsers,
    findUserById,
    findUserByEmail,
    findUserByGoogleId,
    createUser,
    linkUserGoogle,
    updateLastLogin,
    updateUserProfile,
    updateUserPassword,
    updateUserStatus,
    updateUserRole,
    updateUserSubscription,
    withTransaction,
    listPlans,
    findPlanByKode,
    createTransaction,
    findTransactionById,
    listTransactionsByUser,
    listAllTransactions,
    updateTransactionSnap,
    updateTransactionProof,
    updateTransactionStatus,
    recordQuotaUsage,
    countQuotaUsage,
    revokeToken,
    isTokenRevoked,
    listResults,
    countResults,
    findResultById,
    insertResult,
    deleteResultById,
    listCorpusDocuments,
    queryResults,
    getAiConfig,
    hasAiConfig,
    saveAiConfig,
    close,
  };
}

module.exports = { createDatabase };
