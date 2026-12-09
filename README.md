# Aplikasi Deteksi Plagiarisme Proposal & Laporan Tugas Akhir

Backend REST API + frontend untuk memeriksa indikasi plagiarisme pada dokumen
proposal/laporan tugas akhir. Teks diekstraksi nyata dari berkas PDF/DOCX,
lalu dianalisis oleh LLM (OpenAI / Gemini / penyedia kompatibel) melalui REST
API dengan **JSON mode / structured output**.

> Basis: SRS/SDD Aplikasi Deteksi Plagiarisme (NIM 11241002).

---

## Fitur Utama

- **Ekstraksi teks nyata** — PDF via `pdf-parse`, DOCX via `mammoth` (dengan validasi *magic bytes* berkas).
- **Analisis LLM + Korpus Internal (Hybrid)** — kirim teks dokumen ke LLM (balas JSON terstruktur: skor kemiripan, klasifikasi, bagian bermasalah, dan struktur adaptif **Proposal Tugas Akhir 5 bagian** vs **Laporan Tugas Akhir 8 bagian**) sekaligus bandingkan terhadap dokumen lain di SQLite menggunakan *n-gram shingling* (Containment + Jaccard) dan **deteksi parafrase ringan** antar-kalimat dengan cache token/shingle, tanpa menaikkan skor palsu untuk revisi milik akun sendiri.
- **Opsi pengecualian Daftar Pustaka & kutipan langsung** — filter pra-pemrosesan opsional untuk mengurangi *false positive* dari daftar referensi maupun kutipan bertanda petik.
- **Cek referensi akademik terbuka (Crossref / OpenAlex)** — pencocokan publikasi nyata (DOI, penulis, tahun, relevansi) secara *non-blocking* dengan timeout singkat sehingga tidak pernah menggagalkan analisis saat offline.
- **Unggah & analisis asinkron real-time** — mendukung mode sinkron (`POST /api/upload`) maupun asinkron (`POST /api/upload/async` + polling `GET /api/jobs/:id`) dengan indikator progres tahap demi tahap di UI.
- **Pratinjau teks ber-highlight, perbandingan side-by-side & ekspor** — tab pratinjau teks dokumen lengkap yang menandai segmen terindikasi secara aman (tanpa `v-html`), modal perbandingan kutipan *side-by-side*, tata letak cetak formal A4, serta ekspor **JSON** dan **CSV**.
- **Autentikasi & keamanan akun** — daftar/masuk akun mahasiswa & Administrator dengan cookie `HttpOnly` (`ippl_session`) + dukungan `Bearer` HMAC-SHA256, hash kata sandi `scrypt`, alur **lupa & reset password** (mencabut seluruh sesi lama), **verifikasi email opsional**, serta hardening seed akun admin.
- **Riwayat pemeriksaan** — daftar/detail/hapus hasil dengan filter NIM, klasifikasi, pencarian `q`, rentang tanggal, serta paginasi langsung di SQLite.
- **Panel Admin lengkap** — kelola pengguna, dokumen, riwayat, verifikasi pembayaran premium, **manajemen paket langganan & info rekening transfer manual**, konfigurasi penyedia AI (timeout 5–120 detik, ambang klasifikasi, batas ukuran), serta **Audit Log** otomatis seluruh aksi administratif.
- **Langganan & Pembayaran Premium (Hybrid)** — paket Gratis (3× cek/bulan, maks. 50 MB), Premium Bulanan Rp25.000 (30 hari, unlimited, maks. 100 MB), dan Premium Semester Rp100.000 (180 hari, unlimited, maks. 100 MB); mendukung **Midtrans Snap (Sandbox/Production + webhook SHA-512 & sync status)**, **Transfer Manual + unggah bukti & verifikasi Admin**, serta auto-expire transaksi `pending` melewati batas waktu.
- **Fallback simulasi & penanganan error rapi** — mode demo tanpa kunci API (`LLM_FALLBACK_SIMULASI=true`), dan kegagalan/timeout LLM dibalas HTTP 500 yang rapi tanpa mematikan proses Node.js.

## Teknologi

- Node.js (`^20.19.0` atau `>=22.12.0`), Express 4 (arsitektur modular di `backend/`)
- Database **SQLite** bawaan Node.js (`node:sqlite`, WAL mode, skema relasional ternormalisasi + query filter/agregasi/paginasi SQL langsung di `data/ippl.db`) dengan migrasi otomatis dari berkas JSON lama
- Keamanan HTTP: *security headers* termasuk **`Content-Security-Policy` (CSP)**, *rate limiting* login/unggah/API, hash `scrypt`, token HMAC-SHA256 dalam cookie `HttpOnly`, dan kebijakan CORS ketat
- `multer` (unggah), `cors`, `dotenv`, `pdf-parse`, `mammoth`
- Frontend **Vue 3 + Vite SPA** dengan komponen `.vue`, `vue-router` 4 (history mode), **Tailwind CSS v4**, dan ikon `lucide-vue-next`
- Pengujian & kualitas kode: `node:test` (white-box, black-box, integrasi API), **Vitest + `@vue/test-utils` (`happy-dom`)** untuk frontend, dan **ESLint + `eslint-plugin-vue`** (termasuk aturan `vue/no-v-html`)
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
│  ├─ services/           # Ekstraksi PDF/DOCX, konfigurasi AI, orkestrasi LLM, korpus, pembayaran,
│  │                      # externalReferences.js (Crossref/OpenAlex), mailer.js (reset/verifikasi)
│  ├─ routes/             # Endpoint /api/health, /auth, /upload, /jobs, /history, /results, /payments, /admin/*
│  └─ utils/              # AppError, helpers, scrypt & HMAC token
├─ vite.config.mjs        # Konfigurasi Vite (root frontend/, output dist/, proxy /api)
├─ vitest.config.mjs      # Konfigurasi Vitest + happy-dom untuk pengujian frontend
├─ eslint.config.mjs      # Konfigurasi ESLint flat config (Node + Vue 3)
├─ package.json
├─ .env.example           # Templat konfigurasi (salin ke .env)
├─ frontend/              # Sumber SPA Vue 3 + Vite
│  ├─ index.html          # Entry HTML Vite
│  └─ src/
│     ├─ main.js
│     ├─ App.vue
│     ├─ style.css        # Tailwind v4 + tema + aturan cetak A4
│     ├─ router/          # Rute SPA + guard login/admin
│     ├─ stores/          # State sesi reaktif (berbasis HttpOnly cookie)
│     ├─ lib/             # Klien API, format, highlight aman & ekspor CSV/JSON, kelas UI
│     ├─ layouts/         # UserLayout, AdminLayout, AuthShell
│     ├─ components/      # Navbar, stat card, modal, alert, similarity badge, dll.
│     └─ views/           # Beranda, unggah, hasil, riwayat, login, reset/verifikasi, admin/*
├─ dist/                  # Hasil "npm run build" (disajikan server)
├─ data/                  # Runtime: ippl.db (SQLite) & uploads/
├─ tests/                 # Automated tests: whitebox.test.js, blackbox.test.js, api.test.js (node:test)
│  └─ frontend/           # Unit & component tests frontend (Vitest + @vue/test-utils)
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
| `LLM_TIMEOUT_MS` | Batas waktu 1 panggilan LLM (1000–120000 ms, bawaan `60000`). |
| `LLM_MAX_KATA` | Jumlah kata yang dikirim ke LLM (200–8000, ambil awal). |
| `LLM_TEMPERATURE` | Kreativitas keluaran (0 = paling konsisten). |
| `LLM_JSON_MODE` | `auto` \| `on` \| `off`. |
| `LLM_FALLBACK_SIMULASI` | `true` = pakai data mock saat LLM gagal (demo tanpa kunci). |
| `AUTH_SECRET` | Kunci penandatangan token sesi. Kosong = acak per proses (sesi hangus saat restart). |
| `AUTH_TTL_JAM` | Masa berlaku token (1–168, bawaan `12`). |
| `APP_PUBLIC_URL` | URL publik aplikasi untuk tautan reset password & verifikasi email (bawaan `http://localhost:3000`). |
| `EMAIL_VERIFICATION_REQUIRED` | Wajibkan verifikasi email sebelum mahasiswa masuk (`false` bawaan, `true` aktif). |
| `PASSWORD_RESET_TTL_MIN` / `EMAIL_VERIFY_TTL_HOURS` | Masa berlaku token reset password (`30` menit) dan token verifikasi email (`24` jam). |
| `MAIL_WEBHOOK_URL` / `RESEND_API_KEY` / `MAIL_FROM` | Konfigurasi pengiriman email transaksional opsional (kosong = dicatat ke log console di mode dev). |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Kredensial akun Administrator awal saat tabel pengguna masih kosong (**wajib diganti di produksi**). |
| `SEED_DEMO_USERS` | Buat akun mahasiswa demo (`aditiya@example.com`) otomatis saat seed awal (`false` direkomendasikan di produksi). |
| `PORT` / `HOST` | Bawaan `3000` / `0.0.0.0`. |
| `CORS_ORIGIN` | Origin frontend diizinkan (pisahkan koma), `*` untuk semua. |
| `TRUST_PROXY` | Setel `true` saat berjalan di belakang reverse proxy (Nginx / Cloudflare / Render). |
| `RATE_LIMIT_DISABLED` / `RATE_LIMIT_*` | Kontrol batas permintaan login (`20`), unggah (`15`), dan API (`300`) per jendela `15` menit. |
| `DATA_DIR` | Lokasi penyimpanan data; kosong = folder `data` di proyek. |
| `FREE_QUOTA_PER_MONTH` | Kuota pemeriksaan bulanan akun Gratis (bawaan `3`). |
| `FREE_MAX_FILE_MB` / `PREMIUM_MAX_FILE_MB` | Batas ukuran berkas akun Gratis (`50` MB) dan Premium (`100` MB). |
| `MIDTRANS_IS_PRODUCTION` | `false` untuk Sandbox, `true` untuk Production (uang asli). |
| `MIDTRANS_SERVER_KEY` / `MIDTRANS_CLIENT_KEY` | Kunci API Midtrans; kosong = metode Midtrans nonaktif (Transfer Manual tetap aktif). |
| `PAYMENT_MANUAL_ENABLED` | Aktifkan metode Transfer Manual + Verifikasi Admin (bawaan `true`). |
| `PAYMENT_BANK_NAME` / `ACCOUNT` / `HOLDER` | Info rekening tujuan untuk Transfer Manual. |
| `EXTERNAL_REF_CHECK_ENABLED` | Aktifkan cek referensi akademik terbuka Crossref/OpenAlex non-blocking (bawaan `true` di luar test). |
| `EXTERNAL_REF_PROVIDER` | Penyedia referensi eksternal: `crossref` \| `openalex` \| `auto`. |
| `EXTERNAL_REF_TIMEOUT_MS` | Batas waktu pencarian referensi eksternal (500–15000 ms, bawaan `4500`). |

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

### Pengujian Otomatis & Linting

```powershell
npm test         # Backend tests (node:test): tests/whitebox.test.js, tests/blackbox.test.js, tests/api.test.js
npm run test:web # Frontend unit & component tests (Vitest + @vue/test-utils): tests/frontend/
npm run lint     # Pemeriksaan kualitas & keamanan kode (ESLint: backend, frontend/src, tests)
```

- `npm test` menjalankan seluruh pengujian white-box, black-box, dan integrasi API & keamanan pada database SQLite sementara menggunakan runner bawaan `node:test`.
- `npm run test:web` menjalankan unit & component tests Vue 3 (utilitas format/highlight bebas XSS, store autentikasi & router guard, `SimilarityBadge.vue`, serta `ResultView.vue`) dengan **Vitest** (`happy-dom`).
- `npm run lint` memverifikasi kode backend, frontend Vue 3, dan test menggunakan **ESLint** (termasuk pencegahan penggunaan `v-html`).

---

## Frontend Vue 3 + Vite SPA

Seluruh antarmuka berada di `frontend/src` sebagai komponen Single File
Component (`.vue`) dengan vue-router (history mode) dan Tailwind CSS v4.

- **Rute pengguna:** `/`, `/upload`, `/riwayat`, `/hasil/:id`, `/profil`, `/langganan`.
- **Rute auth:** `/login` (masuk/daftar mahasiswa & lupa password), `/login-admin`, `/reset-password`, `/verifikasi-email`.
- **Rute admin:** `/admin/pengguna`, `/admin/dokumen`, `/admin/riwayat`, `/admin/pembayaran`, `/admin/paket`, `/admin/ai`, `/admin/audit-log`.
- **Guard rute:** halaman pengguna memerlukan sesi; halaman admin memerlukan
  peran `Administrator`; akun yang sudah masuk diarahkan menjauh dari halaman login.
- **Kompatibilitas tautan lama:** `/upload.html`, `/result.html?id=...`,
  `/admin-riwayat.html`, dan sejenisnya dialihkan oleh router ke rute SPA baru.
- **Klien API & Store Auth** (`src/lib/api.js`, `src/stores/auth.js`): autentikasi browser mengutamakan cookie **`HttpOnly`** (`ippl_session`) dan hidrasi sesi otomatis melalui `GET /api/auth/me` saat inisialisasi router (token sesi mentah `ipplToken` tidak lagi disimpan di `sessionStorage`/`localStorage`; hanya profil ringkas non-sensitif yang di-cache di `localStorage`). Di sisi backend, header `Authorization: Bearer <token>` tetap didukung penuh untuk klien API/CLI dan pengujian otomatis.
- **Tema** didefinisikan di `src/style.css` dengan `@import "tailwindcss"`, token warna `brand-*`, dan aturan `@media print` A4; tidak ada lagi Bootstrap atau Vue CDN.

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
| POST | `/api/upload` | Unggah berkas sinkron (FormData: `judul`, `jenis_dokumen`, `file`, opsional `abaikan_daftar_pustaka`, `abaikan_kutipan`; tambah `?async=true` untuk mode asinkron). |
| POST | `/api/upload/async` | Unggah berkas asinkron → balas HTTP `202 Accepted` berisi `job_id` dan `poll_url`. |
| GET | `/api/jobs/:id` | Polling status & progres real-time job analisis asinkron (hanya pemilik/admin). |
| POST | `/api/documents` | Alias `/api/upload`. |
| POST | `/api/documents/analyze` | Alias `/api/upload`. |
| GET | `/api/results` | Daftar hasil analisis. |
| GET | `/api/results/:id` | Detail satu hasil. |
| GET | `/api/results/:id/text` | Teks lengkap dokumen & segmen highlight untuk pratinjau (hanya pemilik/admin, menghormati `tampilSumber`). |
| GET | `/api/results/:id/file` | Unduh berkas asli PDF/DOCX (hanya pemilik/admin). |
| DELETE | `/api/results/:id` | Hapus satu hasil. |
| GET | `/api/history` | Riwayat (filter `nim`, `klasifikasi`, `q`, tanggal, paging; perlu login). |
| POST | `/api/auth/register` | Daftar akun mahasiswa (UC-01). |
| POST | `/api/auth/login` | Masuk mahasiswa & admin (UC-02) → token sesi + HttpOnly cookie. |
| POST | `/api/auth/logout` | Keluar sesi (cabut token di server + hapus cookie). |
| GET | `/api/auth/me` | Baca profil akun yang sedang masuk (termasuk `default_password_warning`). |
| PATCH | `/api/auth/profile` | Ubah nama & NIM akun sendiri. |
| PATCH | `/api/auth/password` | Ganti kata sandi akun sendiri (cabut token lama). |
| POST | `/api/auth/forgot-password` | Minta tautan/token reset password sekali pakai (respons generik anti-enumerasi). |
| POST | `/api/auth/reset-password` | Atur ulang kata sandi menggunakan token reset dan cabut seluruh sesi lama. |
| POST | `/api/auth/verify-email` | Konfirmasi token verifikasi email akun baru. |
| POST | `/api/auth/resend-verification` | Kirim ulang token verifikasi email untuk akun yang belum terverifikasi. |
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
| GET | `/api/admin/plans` | Daftar seluruh paket langganan beserta status aktif/nonaktif [admin]. |
| PATCH | `/api/admin/plans/:kode` | Ubah harga, durasi, kuota, batas ukuran berkas, fitur, dan status paket [admin]. |
| GET | `/api/admin/payment-settings` | Baca pengaturan rekening & batas waktu Transfer Manual [admin]. |
| PATCH | `/api/admin/payment-settings` | Perbarui info rekening, e-wallet, batas waktu, & toggle Transfer Manual [admin]. |
| GET | `/api/admin/documents` | Seluruh dokumen diunggah (UC-10) [admin]. |
| GET | `/api/admin/histories` | Seluruh riwayat (UC-11) [admin]. |
| GET | `/api/admin/ai-config` | Baca konfigurasi AI (UC-12) [admin]. |
| POST | `/api/admin/ai-config` | Simpan konfigurasi AI (UC-13) [admin]. |
| POST | `/api/admin/ai-config/test` | Uji koneksi penyedia AI [admin]. |
| GET | `/api/admin/audit-logs` | Daftar audit log aktivitas Admin dengan filter `aksi`, pencarian `q`, dan paginasi [admin]. |

Rute bertanda **[admin]** memerlukan sesi akun berperan Administrator (melalui cookie `HttpOnly` `ippl_session` atau header `Authorization: Bearer <token>`).

### Format unggah

- Format diterima: `.pdf`, `.doc`, `.docx` (`.doc` Word 97-2003 ditolak saat
  ekstraksi — konversi ke PDF/DOCX).
- Minimal 10 kata berhasil diekstraksi (berkas hasil pemindaian/gambar ditolak).
- Batas ukuran berkas sesuai paket & konfigurasi panel (Gratis hingga 50 MB, Premium hingga 100 MB).

### Klasifikasi

Ambang batas tingkat indikasi (skor kemiripan) dapat diatur Admin pada panel
Pengaturan AI (`ambangSedang` / `ambangTinggi`).

---

## Deployment (Docker, Render, VPS & Catatan Vercel)

> **Penting — Persyaratan Penyimpanan Persisten:**
> Aplikasi ini menyimpan database SQLite (`data/ippl.db`), berkas unggahan (`data/uploads/`), dan bukti pembayaran (`data/uploads/proofs/`) pada filesystem lokal (`DATA_DIR`).
> - **Produksi Penuh (Direkomendasikan):** Gunakan lingkungan dengan *persistent disk/volume* seperti **Docker (`-v`)**, **Render.com (`render.yaml` dengan Persistent Disk)**, atau **VPS (Linux/Windows Server)**. Endpoint `GET /api/health` akan melaporkan `"storage_persistent": true`.
> - **Vercel Serverless (`vercel.json` — Hanya untuk Demo Sementara):** Di Vercel, `DATA_DIR` otomatis diarahkan ke `/tmp` yang bersifat **sementara (*ephemeral*)** sehingga data SQLite, akun baru, riwayat, dan berkas unggahan dapat hilang sewaktu *cold start*, *scaling*, atau *redeploy*. Selain itu fungsi serverless memiliki batas durasi eksekusi (`maxDuration: 60` detik) yang membatasi job latar belakang. Vercel hanya cocok untuk demo/pratinjau sementara kecuali database dan penyimpanan berkas dipindahkan ke layanan eksternal (mis. PostgreSQL/Turso + S3/R2). Endpoint `GET /api/health` otomatis melaporkan `"storage_persistent": false` beserta `peringatan_penyimpanan` saat berjalan di Vercel.

Build dan jalankan container produksi (dengan volume persisten untuk SQLite dan berkas unggahan):

```powershell
docker build -t deteksi-plagiarisme .
docker run -d --name deteksi-plagiarisme -p 3000:3000 `
  -v "${PWD}/data:/app/data" `
  --env-file .env `
  deteksi-plagiarisme
```

Untuk deploy cepat di **Render.com** (Docker), gunakan Blueprint `render.yaml` yang tersedia di root repo, isi environment variable rahasia (`APP_PUBLIC_URL`, `SEED_ADMIN_PASSWORD`, `CORS_ORIGIN`, `LLM_API_KEY`, `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`), lalu arahkan *Payment Notification URL* Midtrans ke `https://<domain-render>/api/payments/webhook`.

Workflow CI di `.github/workflows/ci.yml` otomatis menjalankan `npm test`, `npm run test:web`, `npm run lint`, dan `npm run build` pada setiap push/PR.

---

## Lisensi

MIT.
