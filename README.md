# Aplikasi Deteksi Plagiarisme Proposal & Laporan Tugas Akhir

Backend REST API + frontend untuk memeriksa indikasi plagiarisme pada dokumen
proposal/laporan tugas akhir. Teks diekstraksi nyata dari berkas PDF/DOCX,
lalu dianalisis oleh LLM (OpenAI / Gemini / penyedia kompatibel) melalui REST
API dengan **JSON mode / structured output**.

> Basis: SRS/SDD Aplikasi Deteksi Plagiarisme (NIM 11241002).

---

## Fitur Utama

- **Ekstraksi teks nyata** — PDF via `pdf-parse`, DOCX via `mammoth`.
- **Analisis LLM + Korpus Internal (Hybrid)** — kirim teks dokumen ke LLM
  (balas JSON terstruktur: skor kemiripan, klasifikasi, bagian bermasalah,
  struktur dokumen) sekaligus bandingkan teks terhadap seluruh dokumen lain di
  database SQLite (*n-gram shingling* Containment + Jaccard) tanpa menaikkan
  skor palsu untuk revisi milik akun sendiri.
- **Autentikasi** — daftar/masuk akun mahasiswa & Administrator, token sesi
  HMAC-SHA256; kata sandi disimpan sebagai hash `scrypt` (bukan teks biasa).
- **Riwayat pemeriksaan** — daftar/detail/hapus hasil, filter NIM, klasifikasi,
  dan paging.
- **Panel Admin** — kelola pengguna, dokumen, riwayat, verifikasi pembayaran
  premium, serta konfigurasi penyedia AI (penyedia, model, ambang klasifikasi,
  batas ukuran berkas).
- **Langganan & Pembayaran Premium (Hybrid)** — paket Gratis (3× cek/bulan,
  maks. 50 MB), Premium Bulanan Rp25.000 (30 hari, unlimited, maks. 100 MB),
  dan Premium Semester Rp100.000 (180 hari, unlimited, maks. 100 MB); mendukung
  **Midtrans Snap (Sandbox/Production + webhook SHA-512 & sync status)** serta
  **Transfer Manual + unggah bukti & verifikasi Admin**.
- **Fallback simulasi** — mode demo tanpa kunci API (`LLM_FALLBACK_SIMULASI=true`).
- **Penanganan error rapi** — kegagalan/timeout LLM atau JSON tidak sah dibalas
  HTTP 500 tanpa mematikan proses Node.js.

## Teknologi

- Node.js (`^20.19.0` atau `>=22.12.0`), Express 4 (arsitektur modular di `backend/`)
- Database **SQLite** bawaan Node.js (`node:sqlite`, WAL mode, skema relasional ternormalisasi di `data/ippl.db`) dengan migrasi otomatis dari berkas JSON lama
- Keamanan HTTP: *security headers*, *rate limiting* login/unggah/API, hash `scrypt`, token HMAC-SHA256, dan kebijakan CORS ketat
- `multer` (unggah), `cors`, `dotenv`, `pdf-parse`, `mammoth`
- Frontend **Vue 3 + Vite SPA** dengan komponen `.vue`, `vue-router` 4 (history mode), **Tailwind CSS v4**, dan ikon `lucide-vue-next`
- Build Vite menghasilkan `dist/` yang disajikan langsung oleh Express

---

## Struktur Proyek

```
.
├─ server.js              # Entry point server produksi + graceful shutdown
├─ backend/               # Backend modular Express + SQLite
│  ├─ app.js              # Factory createApp() (mudah diuji secara terisolasi)
│  ├─ config/             # Pembacaan .env & konstanta konfigurasi
│  ├─ db/                 # Repository SQLite (node:sqlite) + migrasi JSON lama
│  ├─ middlewares/        # Auth, upload multer, security headers, rate limiter, error handler
│  ├─ services/           # Ekstraksi PDF/DOCX, konfigurasi AI, orkestrasi LLM
│  ├─ routes/             # Endpoint /api/health, /auth, /upload, /history, /results, /admin/*
│  └─ utils/              # AppError, helpers, scrypt & HMAC token
├─ vite.config.mjs        # Konfigurasi Vite (root frontend/, output dist/, proxy /api)
├─ package.json
├─ .env.example           # Templat konfigurasi (salin ke .env)
├─ frontend/              # Sumber SPA Vue 3 + Vite
│  ├─ index.html          # Entry HTML Vite
│  └─ src/
│     ├─ main.js
│     ├─ App.vue
│     ├─ style.css        # Tailwind v4 + tema
│     ├─ router/          # Rute SPA + guard login/admin
│     ├─ stores/          # State sesi reaktif
│     ├─ lib/             # Klien API, format, kelas UI
│     ├─ layouts/         # UserLayout, AdminLayout, AuthShell
│     ├─ components/      # Navbar, stat card, modal, alert, dll.
│     └─ views/           # Beranda, unggah, hasil, riwayat, login, admin/*
├─ dist/                  # Hasil "npm run build" (disajikan server)
├─ data/                  # Runtime: ippl.db (SQLite) & uploads/
├─ tests/                 # Automated API & security tests (node:test)
└─ docs/                  # SRS/SDD proyek
```

> `data/ippl.db`, `data/uploads/`, dan `.env` tidak pernah disajikan lewat HTTP
> (diblokir oleh middleware jalur internal) dan tidak di-commit.
> Folder `dist/` juga diabaikan git karena dapat dibuat ulang dengan `npm run build`.

---

## Prasyarat

- Node.js `^20.19.0` atau `>=22.12.0`
- npm

## Instalasi

```powershell
npm install
```

## Konfigurasi

Salin templat lalu isi nilainya:

```powershell
Copy-Item .env.example .env
```

Variabel penting:

| Variabel | Keterangan |
| --- | --- |
| `LLM_API_KEY` | Kunci API penyedia LLM (hanya dibaca backend, tidak pernah dikirim ke frontend). |
| `LLM_PROVIDER` | `auto` \| `openai` \| `gemini`. |
| `LLM_MODEL_NAME` | Mis. `gemini-2.0-flash`, `gpt-4o-mini`, `deepseek-chat`. |
| `LLM_BASE_URL` | Alamat REST API penyedia (tanpa garis miring di akhir). |
| `LLM_TIMEOUT_MS` | Batas waktu 1 panggilan (1000–30000 ms). |
| `LLM_MAX_KATA` | Jumlah kata yang dikirim ke LLM (200–8000, ambil awal). |
| `LLM_TEMPERATURE` | Kreativitas keluaran (0 = paling konsisten). |
| `LLM_JSON_MODE` | `auto` \| `on` \| `off`. |
| `LLM_FALLBACK_SIMULASI` | `true` = pakai data mock saat LLM gagal (demo tanpa kunci). |
| `AUTH_SECRET` | Kunci penandatangan token sesi. Kosong = acak per proses (sesi hangus saat restart). |
| `AUTH_TTL_JAM` | Masa berlaku token (1–168, bawaan 12). |
| `PORT` / `HOST` | Bawaan `3000` / `0.0.0.0`. |
| `CORS_ORIGIN` | Origin frontend diizinkan, `*` untuk semua. |
| `DATA_DIR` | Lokasi penyimpanan data; kosong = folder `data` di proyek. |
| `FREE_QUOTA_PER_MONTH` | Kuota pemeriksaan bulanan akun Gratis (bawaan `3`). |
| `FREE_MAX_FILE_MB` / `PREMIUM_MAX_FILE_MB` | Batas ukuran berkas akun Gratis (`50` MB) dan Premium (`100` MB). |
| `MIDTRANS_IS_PRODUCTION` | `false` untuk Sandbox, `true` untuk Production (uang asli). |
| `MIDTRANS_SERVER_KEY` / `MIDTRANS_CLIENT_KEY` | Kunci API Midtrans; kosong = metode Midtrans nonaktif (Transfer Manual tetap aktif). |
| `PAYMENT_MANUAL_ENABLED` | Aktifkan metode Transfer Manual + Verifikasi Admin (bawaan `true`). |
| `PAYMENT_BANK_NAME` / `ACCOUNT` / `HOLDER` | Info rekening tujuan untuk Transfer Manual. |

Contoh base URL penyedia:

```
OpenAI       : https://api.openai.com/v1
Gemini       : https://generativelanguage.googleapis.com/v1beta
DeepSeek     : https://api.deepseek.com/v1
Groq         : https://api.groq.com/openai/v1
OpenRouter   : https://openrouter.ai/api/v1
Ollama lokal : http://localhost:11434/v1   (LLM_API_KEY boleh diisi "ollama")
```

## Menjalankan

Mode produksi (backend menyajikan hasil build `dist/`):

```powershell
npm run build    # build SPA ke dist/
npm start        # jalankan server Express
```

Mode pengembangan (hot reload frontend + backend watch):

```powershell
npm run dev      # terminal 1: backend Express (auto-restart)
npm run dev:web  # terminal 2: Vite dev server di http://localhost:5173
```

Vite mem-proxy seluruh permintaan `/api` ke `http://localhost:3000`, sehingga
login, unggah, dan panel admin tetap memakai backend yang sama.

Alamat setelah server produksi jalan:

- Beranda: `http://localhost:3000/`
- Unggah: `http://localhost:3000/upload`
- Riwayat: `http://localhost:3000/riwayat`
- Hasil: `http://localhost:3000/hasil/<id>`
- Login admin: `http://localhost:3000/login-admin`
- Panel admin: `http://localhost:3000/admin/pengguna`
- Health: `http://localhost:3000/api/health`

> Pastikan `npm run build` sudah dijalankan sebelum menjalankan `npm start`
> agar `dist/index.html` tersedia.

### Pengujian Otomatis

```powershell
npm test
```

Menjalankan suite uji integrasi API & keamanan (`tests/api.test.js`) pada
database SQLite sementara menggunakan runner bawaan `node:test`.

---

## Frontend Vue 3 + Vite SPA

Seluruh antarmuka berada di `frontend/src` sebagai komponen Single File
Component (`.vue`) dengan vue-router (history mode) dan Tailwind CSS v4.

- **Rute pengguna:** `/`, `/upload`, `/riwayat`, `/hasil/:id`, `/profil`, `/langganan`.
- **Rute auth:** `/login` (masuk/daftar mahasiswa), `/login-admin`.
- **Rute admin:** `/admin/pengguna`, `/admin/dokumen`, `/admin/riwayat`, `/admin/pembayaran`, `/admin/ai`.
- **Guard rute:** halaman pengguna memerlukan sesi; halaman admin memerlukan
  peran `Administrator`; akun yang sudah masuk diarahkan menjauh dari halaman login.
- **Kompatibilitas tautan lama:** `/upload.html`, `/result.html?id=...`,
  `/admin-riwayat.html`, dan sejenisnya dialihkan oleh router ke rute SPA baru.
- **Klien API** (`src/lib/api.js`) memakai `sessionStorage` dengan kunci yang sama
  seperti frontend lama (`ipplToken`, `sesiPengguna`, `sesiAdmin`) sehingga sesi
  yang sudah ada tetap dikenali.
- **Tema** didefinisikan di `src/style.css` dengan `@import "tailwindcss"` dan
  token warna `brand-*`; tidak ada lagi Bootstrap atau Vue CDN.

Perintah frontend:

```powershell
npm run dev:web   # Vite dev server (proxy /api)
npm run build     # build produksi ke dist/
npm run preview   # pratinjau hasil build
```

---

## Endpoint API

| Method | Rute | Keterangan |
| --- | --- | --- |
| GET | `/api/health` | Status layanan. |
| POST | `/api/upload` | Unggah berkas (FormData: `judul`, `jenis_dokumen`, `file`), ekstraksi, analisis LLM. |
| POST | `/api/documents` | Alias `/api/upload`. |
| POST | `/api/documents/analyze` | Alias `/api/upload`. |
| GET | `/api/results` | Daftar hasil analisis. |
| GET | `/api/results/:id` | Detail satu hasil. |
| GET | `/api/results/:id/file` | Unduh berkas asli PDF/DOCX (hanya pemilik/admin). |
| DELETE | `/api/results/:id` | Hapus satu hasil. |
| GET | `/api/history` | Riwayat (filter `nim`, `klasifikasi`, `q`, tanggal, paging; perlu login). |
| POST | `/api/auth/register` | Daftar akun mahasiswa (UC-01). |
| POST | `/api/auth/login` | Masuk mahasiswa & admin (UC-02) → token sesi + HttpOnly cookie. |
| POST | `/api/auth/logout` | Keluar sesi (cabut token di server + hapus cookie). |
| GET | `/api/auth/me` | Baca profil akun yang sedang masuk. |
| PATCH | `/api/auth/profile` | Ubah nama & NIM akun sendiri. |
| PATCH | `/api/auth/password` | Ganti kata sandi akun sendiri (cabut token lama). |
| GET | `/api/plans` | Daftar paket Gratis & Premium beserta konfigurasi metode bayar. |
| GET | `/api/subscription/me` | Status langganan aktif, sisa kuota bulanan, dan batas ukuran berkas. |
| POST | `/api/payments/checkout` | Buat transaksi pembayaran Premium (`midtrans` atau `manual`). |
| GET | `/api/payments/history` | Riwayat transaksi & invoice milik pengguna sendiri. |
| POST | `/api/payments/:id/proof` | Unggah bukti transfer manual (JPG/PNG/WEBP/PDF, maks. 5 MB). |
| GET | `/api/payments/:id/proof` | Lihat berkas bukti transfer (hanya pemilik/admin). |
| POST | `/api/payments/:id/sync` | Sinkronisasi status pembayaran langsung ke Midtrans API. |
| POST | `/api/payments/:id/cancel` | Batalkan transaksi yang belum dibayar. |
| POST | `/api/payments/webhook` | Webhook callback Midtrans (verifikasi SHA-512 `signature_key`). |
| GET | `/api/admin/users` | Daftar pengguna (UC-09) [admin]. |
| PATCH | `/api/admin/users/:id/status` | Aktifkan / nonaktifkan akun pengguna [admin]. |
| PATCH | `/api/admin/users/:id/role` | Ubah peran pengguna (Mahasiswa / Administrator) [admin]. |
| PATCH | `/api/admin/users/:id/subscription` | Ubah status paket Premium / Gratis pengguna secara manual [admin]. |
| GET | `/api/admin/payments` | Daftar seluruh transaksi pembayaran & ringkasan pendapatan [admin]. |
| PATCH | `/api/admin/payments/:id/verify` | Setujui / tolak pembayaran Transfer Manual [admin]. |
| GET | `/api/admin/documents` | Seluruh dokumen diunggah (UC-10) [admin]. |
| GET | `/api/admin/histories` | Seluruh riwayat (UC-11) [admin]. |
| GET | `/api/admin/ai-config` | Baca konfigurasi AI (UC-12) [admin]. |
| POST | `/api/admin/ai-config` | Simpan konfigurasi AI (UC-13) [admin]. |
| POST | `/api/admin/ai-config/test` | Uji koneksi penyedia AI [admin]. |

Rute bertanda **[admin]** butuh header `Authorization: Bearer <token>` dari akun
berperan Administrator.

### Format unggah

- Format diterima: `.pdf`, `.doc`, `.docx` (`.doc` Word 97-2003 ditolak saat
  ekstraksi — konversi ke PDF/DOCX).
- Minimal 10 kata berhasil diekstraksi (berkas hasil pemindaian/gambar ditolak).
- Batas ukuran berkas sesuai paket & konfigurasi panel (Gratis hingga 50 MB, Premium hingga 100 MB).

### Klasifikasi

Ambang batas tingkat indikasi (skor kemiripan) dapat diatur Admin pada panel
Pengaturan AI (`ambangSedang` / `ambangTinggi`).

---

## Deployment (Docker, Render & CI)

Build dan jalankan container produksi (dengan volume persisten untuk SQLite dan berkas unggahan):

```powershell
docker build -t deteksi-plagiarisme .
docker run -d --name deteksi-plagiarisme -p 3000:3000 `
  -v "${PWD}/data:/app/data" `
  --env-file .env `
  deteksi-plagiarisme
```

Untuk deploy cepat di **Render.com** (Docker), gunakan Blueprint `render.yaml` yang tersedia di root repo, isi environment variable rahasia (`LLM_API_KEY`, `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`, `CORS_ORIGIN`), lalu arahkan *Payment Notification URL* Midtrans ke `https://<domain-render>/api/payments/webhook`.

Workflow CI di `.github/workflows/ci.yml` otomatis menjalankan `npm test` dan `npm run build` pada setiap push/PR.

---

## Lisensi

MIT.
