'use strict';

const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.resolve(__dirname, '..', '..');

// Muat .env hanya bila belum ditolak secara eksplisit (mis. oleh suite uji).
const hasilDotenv = process.env.SKIP_DOTENV === 'true'
  ? { error: new Error('SKIP_DOTENV') }
  : require('dotenv').config({ path: path.join(ROOT_DIR, '.env'), quiet: true });

const DOTENV_TERMUAT = !hasilDotenv.error;

const PERAN_MAHASISWA = 'Mahasiswa';
const PERAN_ADMIN     = 'Administrator';
const STATUS_AKTIF    = 'Aktif';
const STATUS_NONAKTIF = 'Nonaktif';

const PENYEDIA_AI = ['openai', 'gemini', 'anthropic', 'mistral', 'ollama', 'lainnya'];
const ALLOWED_EXT = ['.pdf', '.docx'];
const RE_EMAIL    = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const MAX_FILE_SIZE         = 100 * 1024 * 1024;
const MAKS_UKURAN_MB        = 100;
const MAKS_UKURAN_BAWAAN_MB = 100;
const VERCEL_MAX_FILE_MB    = 4;
const MAX_PROOF_SIZE        = 5 * 1024 * 1024;
const ALLOWED_PROOF_EXT     = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];
const MIN_KATA_TEREKSTRAKSI = 10;
const TARGET_KATA_BAGIAN    = 4000;
const MAKS_BAGIAN_ANALISIS  = 5;

const PAKET_GRATIS  = 'Gratis';
const PAKET_PREMIUM = 'Premium';

const STRUKTUR_PROPOSAL = [
  'Cover / Halaman Judul',
  'Bab I Pendahuluan',
  'Bab II Tinjauan Pustaka',
  'Bab III Metodologi',
  'Daftar Pustaka',
];

const STRUKTUR_LAPORAN = [
  'Cover / Halaman Judul',
  'Abstrak',
  'Bab I Pendahuluan',
  'Bab II Tinjauan Pustaka',
  'Bab III Metodologi',
  'Bab IV Hasil dan Pembahasan',
  'Bab V Kesimpulan dan Saran',
  'Daftar Pustaka',
];

// Kompatibilitas mundur: default mengacu pada struktur Proposal Tugas Akhir.
const STRUKTUR_DOKUMEN = STRUKTUR_PROPOSAL;

const ALIAS_STRUKTUR = {
  'Cover / Halaman Judul': ['cover / halaman judul', 'cover', 'halaman judul', 'judul', 'sampul'],
  Abstrak: ['abstrak', 'abstract', 'intisari', 'ringkasan'],
  'Bab I Pendahuluan': ['bab i pendahuluan', 'bab 1 pendahuluan', 'pendahuluan', 'bab i'],
  'Bab II Tinjauan Pustaka': [
    'bab ii tinjauan pustaka', 'bab 2 tinjauan pustaka', 'tinjauan pustaka', 'landasan teori', 'bab ii',
  ],
  'Bab III Metodologi': [
    'bab iii metodologi', 'bab 3 metodologi', 'metodologi', 'metode penelitian', 'metodologi penelitian', 'bab iii',
  ],
  'Bab IV Hasil dan Pembahasan': [
    'bab iv hasil dan pembahasan', 'bab 4 hasil dan pembahasan',
    'hasil dan pembahasan', 'hasil penelitian', 'pembahasan', 'implementasi dan pengujian', 'bab iv',
  ],
  'Bab V Kesimpulan dan Saran': [
    'bab v kesimpulan dan saran', 'bab 5 kesimpulan dan saran',
    'bab v penutup', 'bab 5 penutup', 'kesimpulan dan saran', 'kesimpulan', 'simpulan dan saran', 'penutup', 'bab v',
  ],
  'Daftar Pustaka': ['daftar pustaka', 'referensi', 'daftar referensi', 'pustaka', 'bibliography', 'references'],
};

/**
 * Mengembalikan daftar struktur bab yang diharapkan sesuai jenis dokumen.
 * - Laporan Tugas Akhir / Skripsi: 8 bagian (termasuk Abstrak, Bab IV, Bab V, Daftar Pustaka).
 * - Proposal Tugas Akhir / lainnya: 5 bagian (Cover, Bab I-III, Daftar Pustaka).
 */
function strukturUntukJenis(jenisDokumen) {
  const teks = String(jenisDokumen || '').toLowerCase();
  if (
    teks.includes('laporan')
    || teks.includes('skripsi')
    || (teks.includes('tugas akhir') && !teks.includes('proposal'))
  ) {
    return [...STRUKTUR_LAPORAN];
  }
  return [...STRUKTUR_PROPOSAL];
}

/**
 * Membaca konfigurasi runtime dari environment (dengan override opsional untuk uji).
 * Dipanggil saat createApp() sehingga tes dapat memakai DATA_DIR / opsi terisolasi.
 */
function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };

  const IS_VERCEL = Boolean(env.VERCEL);
  const PORT = Number(env.PORT) || 3000;
  const HOST = env.HOST || '0.0.0.0';
  const DIST_DIR = path.join(ROOT_DIR, 'dist');
  const DATA_DIR = env.DATA_DIR
    ? path.resolve(env.DATA_DIR)
    : (IS_VERCEL ? path.join(os.tmpdir(), 'ippl-data') : path.join(ROOT_DIR, 'data'));
  const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
  const PROOF_DIR = path.join(UPLOAD_DIR, 'proofs');
  const SQLITE_FILE = path.join(DATA_DIR, 'ippl.db');

  // Database persisten (PostgreSQL via DATABASE_URL/POSTGRES_URL) vs SQLite lokal.
  const DATABASE_URL = String(
    env.DATABASE_URL || env.POSTGRES_URL || env.POSTGRES_PRISMA_URL || '',
  ).trim();
  const isLocalPgUrl = /^postgres(?:ql)?:\/\/[^/]*@(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//i.test(DATABASE_URL)
    || /sslmode=disable/i.test(DATABASE_URL);
  const DATABASE_SSL = env.DATABASE_SSL !== undefined && String(env.DATABASE_SSL).trim() !== ''
    ? String(env.DATABASE_SSL).trim().toLowerCase() === 'true'
    : (Boolean(DATABASE_URL) && !isLocalPgUrl);
  const DB_DRIVER = DATABASE_URL ? 'postgres' : 'sqlite';
  const STORAGE_PERSISTENT = DB_DRIVER === 'postgres' || !IS_VERCEL;
  const STORAGE_MODE = DB_DRIVER === 'postgres'
    ? 'postgres-persistent'
    : (IS_VERCEL ? 'ephemeral-tmp' : 'persistent-disk');

  // Legacy JSON paths (dipakai hanya untuk migrasi satu kali ke SQLite).
  const LEGACY_DB_FILE        = path.join(DATA_DIR, 'hasil-analisis.json');
  const LEGACY_USERS_FILE     = path.join(DATA_DIR, 'users.json');
  const LEGACY_AI_CONFIG_FILE = path.join(DATA_DIR, 'ai-config.json');

  // Default CORS: origin lokal yang aman (+ domain otomatis Vercel bila berjalan di Vercel).
  const originList = [
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ];
  const vercelOrigins = [];
  if (IS_VERCEL) {
    if (env.VERCEL_URL) {
      vercelOrigins.push(`https://${String(env.VERCEL_URL).replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`);
    }
    if (env.VERCEL_BRANCH_URL) {
      vercelOrigins.push(`https://${String(env.VERCEL_BRANCH_URL).replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`);
    }
    if (env.VERCEL_PROJECT_PRODUCTION_URL) {
      vercelOrigins.push(`https://${String(env.VERCEL_PROJECT_PRODUCTION_URL).replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`);
    }
  }
  const rawCors = String(env.CORS_ORIGIN || '').trim();
  const CORS_ORIGIN = rawCors === '*'
    ? '*'
    : Array.from(new Set([
        ...(rawCors ? rawCors.split(',') : originList)
          .map((o) => o.trim().replace(/\/+$/, ''))
          .filter(Boolean),
        ...vercelOrigins,
      ])).join(',');

  const LLM_API_KEY     = String(env.LLM_API_KEY || env.OPENAI_API_KEY || '').trim();
  const LLM_BASE_URL    = String(env.LLM_BASE_URL || 'https://api.openai.com/v1')
    .trim().replace(/\/+$/, '');
  const LLM_MODEL_NAME  = String(env.LLM_MODEL_NAME || env.LLM_MODEL || 'gpt-4o-mini').trim();
  const LLM_PROVIDER    = String(env.LLM_PROVIDER || 'auto').trim().toLowerCase();
  const defaultLlmTimeoutMs = IS_VERCEL ? 45000 : 60000;
  const LLM_TIMEOUT_MS  = Math.min(Math.max(Number(env.LLM_TIMEOUT_MS) || defaultLlmTimeoutMs, 1000), 120000);
  const LLM_MAX_KATA    = Math.min(Math.max(Number(env.LLM_MAX_KATA) || 8000, 200), 8000);
  const LLM_TEMPERATURE = Number.isFinite(Number(env.LLM_TEMPERATURE))
    ? Number(env.LLM_TEMPERATURE) : 0.2;
  const LLM_JSON_MODE   = String(env.LLM_JSON_MODE || 'auto').trim().toLowerCase();
  const LLM_FALLBACK_SIMULASI =
    String(env.LLM_FALLBACK_SIMULASI || 'false').trim().toLowerCase() === 'true';

  const AUTH_SECRET_RAW = String(env.AUTH_SECRET || '').trim();
  const AUTH_SECRET = AUTH_SECRET_RAW || crypto.randomBytes(32).toString('hex');
  const AUTH_SECRET_DARI_ENV = AUTH_SECRET_RAW.length > 0;
  const AUTH_TTL_MS = Math.min(Math.max(Number(env.AUTH_TTL_JAM) || 12, 1), 168) * 3600 * 1000;
  const APP_PUBLIC_URL = String(env.APP_PUBLIC_URL || `http://localhost:${PORT}`).trim().replace(/\/+$/, '');

  // Hardening seed akun bawaan
  const SEED_ADMIN_EMAIL = String(env.SEED_ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase();
  const SEED_ADMIN_PASSWORD = String(env.SEED_ADMIN_PASSWORD || 'admin123');
  const SEED_DEMO_USERS = env.SEED_DEMO_USERS !== undefined && String(env.SEED_DEMO_USERS).trim() !== ''
    ? String(env.SEED_DEMO_USERS).trim().toLowerCase() !== 'false'
    : true;

  // Rate limiting (dapat disesuaikan via env)
  const RATE_LIMIT_DISABLED     = String(env.RATE_LIMIT_DISABLED || 'false').trim().toLowerCase() === 'true';
  const RATE_LIMIT_WINDOW_MS    = Math.max(Number(env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, 1000);
  const RATE_LIMIT_AUTH_MAX     = Math.max(Number(env.RATE_LIMIT_AUTH_MAX) || 20, 1);
  const RATE_LIMIT_REGISTER_MAX = Math.max(Number(env.RATE_LIMIT_REGISTER_MAX) || 30, 1);
  const RATE_LIMIT_UPLOAD_MAX   = Math.max(Number(env.RATE_LIMIT_UPLOAD_MAX) || 15, 1);
  const RATE_LIMIT_API_MAX      = Math.max(Number(env.RATE_LIMIT_API_MAX) || 300, 1);

  const TRUST_PROXY = env.TRUST_PROXY !== undefined
    ? String(env.TRUST_PROXY).trim().toLowerCase() === 'true'
    : IS_VERCEL;

  // ---- Pembayaran & Langganan Premium ----
  const FREE_QUOTA_PER_MONTH = Math.max(Number(env.FREE_QUOTA_PER_MONTH) || 3, 1);
  const FREE_MAX_FILE_MB     = Math.min(Math.max(Number(env.FREE_MAX_FILE_MB) || 50, 1), MAKS_UKURAN_MB);
  const PREMIUM_MAX_FILE_MB  = Math.min(Math.max(Number(env.PREMIUM_MAX_FILE_MB) || 100, FREE_MAX_FILE_MB), MAKS_UKURAN_MB);

  // Batas efektif unggahan: selaras dengan batas payload Vercel Serverless (~4.5 MB -> aman di 4 MB).
  const EFFECTIVE_FREE_MAX_FILE_MB    = IS_VERCEL ? Math.min(FREE_MAX_FILE_MB, VERCEL_MAX_FILE_MB) : FREE_MAX_FILE_MB;
  const EFFECTIVE_PREMIUM_MAX_FILE_MB = IS_VERCEL ? Math.min(PREMIUM_MAX_FILE_MB, VERCEL_MAX_FILE_MB) : PREMIUM_MAX_FILE_MB;
  const EFFECTIVE_MAX_FILE_MB         = IS_VERCEL ? VERCEL_MAX_FILE_MB : MAKS_UKURAN_MB;
  const EFFECTIVE_MAX_FILE_SIZE       = EFFECTIVE_MAX_FILE_MB * 1024 * 1024;
  const EFFECTIVE_MAX_PROOF_SIZE      = IS_VERCEL
    ? Math.min(MAX_PROOF_SIZE, VERCEL_MAX_FILE_MB * 1024 * 1024)
    : MAX_PROOF_SIZE;

  const MIDTRANS_IS_PRODUCTION = String(env.MIDTRANS_IS_PRODUCTION || 'false').trim().toLowerCase() === 'true';
  const MIDTRANS_SERVER_KEY    = String(env.MIDTRANS_SERVER_KEY || '').trim();
  const MIDTRANS_CLIENT_KEY    = String(env.MIDTRANS_CLIENT_KEY || '').trim();
  const MIDTRANS_SNAP_URL      = String(env.MIDTRANS_SNAP_URL || '').trim().replace(/\/+$/, '')
    || (MIDTRANS_IS_PRODUCTION ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com');
  const MIDTRANS_API_URL       = String(env.MIDTRANS_API_URL || '').trim().replace(/\/+$/, '')
    || (MIDTRANS_IS_PRODUCTION ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com');

  const PAYMENT_MANUAL_ENABLED = String(env.PAYMENT_MANUAL_ENABLED || 'true').trim().toLowerCase() !== 'false';
  const PAYMENT_BANK_NAME      = String(env.PAYMENT_BANK_NAME || 'Bank BCA').trim();
  const PAYMENT_BANK_ACCOUNT   = String(env.PAYMENT_BANK_ACCOUNT || '1234567890').trim();
  const PAYMENT_BANK_HOLDER    = String(env.PAYMENT_BANK_HOLDER || 'Deteksi Plagiarisme TA').trim();
  const PAYMENT_EWALLET_INFO   = String(env.PAYMENT_EWALLET_INFO || 'QRIS / DANA / GoPay: 0812-3456-7890').trim();
  const PAYMENT_EXPIRY_HOURS   = Math.min(Math.max(Number(env.PAYMENT_EXPIRY_HOURS) || 24, 1), 168);

  // ---- Cek Referensi Akademik Terbuka (Crossref / OpenAlex) ----
  const EXTERNAL_REF_CHECK_ENABLED = env.EXTERNAL_REF_CHECK_ENABLED !== undefined
    && String(env.EXTERNAL_REF_CHECK_ENABLED).trim() !== ''
    ? String(env.EXTERNAL_REF_CHECK_ENABLED).trim().toLowerCase() === 'true'
    : env.NODE_ENV !== 'test';
  const EXTERNAL_REF_PROVIDER = String(env.EXTERNAL_REF_PROVIDER || 'crossref').trim().toLowerCase();
  const EXTERNAL_REF_TIMEOUT_MS = Math.min(Math.max(Number(env.EXTERNAL_REF_TIMEOUT_MS) || 4500, 500), 15000);
  const EXTERNAL_REF_CROSSREF_URL = String(env.EXTERNAL_REF_CROSSREF_URL || 'https://api.crossref.org/works')
    .trim().replace(/\/+$/, '');
  const EXTERNAL_REF_OPENALEX_URL = String(env.EXTERNAL_REF_OPENALEX_URL || 'https://api.openalex.org/works')
    .trim().replace(/\/+$/, '');

  function providerAktif() {
    if (LLM_PROVIDER === 'openai' || LLM_PROVIDER === 'gemini') return LLM_PROVIDER;
    const dasar = LLM_BASE_URL.toLowerCase();
    if (dasar.includes('generativelanguage') || dasar.includes('gemini')) return 'gemini';
    if (/^gemini/i.test(LLM_MODEL_NAME)) return 'gemini';
    return 'openai';
  }

  return {
    ROOT_DIR,
    IS_VERCEL,
    DIST_DIR,
    DATA_DIR,
    UPLOAD_DIR,
    PROOF_DIR,
    SQLITE_FILE,
    DATABASE_URL,
    DATABASE_SSL,
    DB_DRIVER,
    STORAGE_PERSISTENT,
    STORAGE_MODE,
    LEGACY_DB_FILE,
    LEGACY_USERS_FILE,
    LEGACY_AI_CONFIG_FILE,
    DOTENV_TERMUAT,
    PORT,
    HOST,
    CORS_ORIGIN,
    LLM_API_KEY,
    LLM_BASE_URL,
    LLM_MODEL_NAME,
    LLM_PROVIDER,
    LLM_TIMEOUT_MS,
    LLM_MAX_KATA,
    LLM_TEMPERATURE,
    LLM_JSON_MODE,
    LLM_FALLBACK_SIMULASI,
    AUTH_SECRET,
    AUTH_SECRET_DARI_ENV,
    AUTH_TTL_MS,
    APP_PUBLIC_URL,
    SEED_ADMIN_EMAIL,
    SEED_ADMIN_PASSWORD,
    SEED_DEMO_USERS,
    RATE_LIMIT_DISABLED,
    RATE_LIMIT_WINDOW_MS,
    RATE_LIMIT_AUTH_MAX,
    RATE_LIMIT_REGISTER_MAX,
    RATE_LIMIT_UPLOAD_MAX,
    RATE_LIMIT_API_MAX,
    TRUST_PROXY,
    MAX_FILE_SIZE,
    MAKS_UKURAN_MB,
    MAKS_UKURAN_BAWAAN_MB,
    VERCEL_MAX_FILE_MB,
    EFFECTIVE_MAX_FILE_MB,
    EFFECTIVE_MAX_FILE_SIZE,
    EFFECTIVE_FREE_MAX_FILE_MB,
    EFFECTIVE_PREMIUM_MAX_FILE_MB,
    MAX_PROOF_SIZE,
    EFFECTIVE_MAX_PROOF_SIZE,
    ALLOWED_PROOF_EXT,
    MIN_KATA_TEREKSTRAKSI,
    TARGET_KATA_BAGIAN,
    MAKS_BAGIAN_ANALISIS,
    ALLOWED_EXT,
    PENYEDIA_AI,
    STRUKTUR_PROPOSAL,
    STRUKTUR_LAPORAN,
    STRUKTUR_DOKUMEN,
    ALIAS_STRUKTUR,
    strukturUntukJenis,
    PERAN_MAHASISWA,
    PERAN_ADMIN,
    STATUS_AKTIF,
    STATUS_NONAKTIF,
    PAKET_GRATIS,
    PAKET_PREMIUM,
    FREE_QUOTA_PER_MONTH,
    FREE_MAX_FILE_MB,
    PREMIUM_MAX_FILE_MB,
    MIDTRANS_IS_PRODUCTION,
    MIDTRANS_SERVER_KEY,
    MIDTRANS_CLIENT_KEY,
    MIDTRANS_SNAP_URL,
    MIDTRANS_API_URL,
    PAYMENT_MANUAL_ENABLED,
    PAYMENT_BANK_NAME,
    PAYMENT_BANK_ACCOUNT,
    PAYMENT_BANK_HOLDER,
    PAYMENT_EWALLET_INFO,
    PAYMENT_EXPIRY_HOURS,
    EXTERNAL_REF_CHECK_ENABLED,
    EXTERNAL_REF_PROVIDER,
    EXTERNAL_REF_TIMEOUT_MS,
    EXTERNAL_REF_CROSSREF_URL,
    EXTERNAL_REF_OPENALEX_URL,
    RE_EMAIL,
    providerAktif,
  };
}

module.exports = {
  ROOT_DIR,
  PERAN_MAHASISWA,
  PERAN_ADMIN,
  STATUS_AKTIF,
  STATUS_NONAKTIF,
  PAKET_GRATIS,
  PAKET_PREMIUM,
  PENYEDIA_AI,
  ALLOWED_EXT,
  ALLOWED_PROOF_EXT,
  RE_EMAIL,
  MAX_FILE_SIZE,
  MAKS_UKURAN_MB,
  MAKS_UKURAN_BAWAAN_MB,
  VERCEL_MAX_FILE_MB,
  MAX_PROOF_SIZE,
  MIN_KATA_TEREKSTRAKSI,
  TARGET_KATA_BAGIAN,
  MAKS_BAGIAN_ANALISIS,
  STRUKTUR_PROPOSAL,
  STRUKTUR_LAPORAN,
  STRUKTUR_DOKUMEN,
  ALIAS_STRUKTUR,
  strukturUntukJenis,
  loadConfig,
};
