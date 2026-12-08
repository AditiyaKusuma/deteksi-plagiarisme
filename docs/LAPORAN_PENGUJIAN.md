# Laporan Pengujian Perangkat Lunak (Black Box & White Box Testing)

**Proyek:** Aplikasi Deteksi Plagiarisme Proposal & Laporan Tugas Akhir (`deteksi-plagiarisme-api` v0.7.0)  
**Tanggal Pengujian:** 6 Desember 2026  
**Ruang Lingkup:** Backend REST API (Express 4 + SQLite `node:sqlite`) — Modul Autentikasi, Ekstraksi & Deteksi Plagiarisme Hybrid (LLM + Korpus Internal), Riwayat, Langganan & Pembayaran Premium, dan Panel Administrator.  
**Suite Otomatis:** `tests/whitebox.test.js`, `tests/blackbox.test.js`, dan `tests/api.test.js` (dijalankan dengan `node:test`).

---

## 1. Ringkasan Eksekutif

Pengujian dilakukan menggunakan dua pendekatan komplementer sesuai standar pengujian perangkat lunak:

1. **Black Box Testing** — menguji fungsionalitas antarmuka HTTP REST API dari sudut pandang pengguna tanpa melihat implementasi internal, menggunakan teknik *Equivalence Partitioning (EP)*, *Boundary Value Analysis (BVA)*, *Decision Table Testing*, dan *State Transition Testing*.
2. **White Box Testing** — menguji struktur internal kode sumber secara langsung (unit test pada utilitas, layanan, dan middleware) menggunakan *Control Flow Graph (CFG)*, perhitungan *Cyclomatic Complexity* $V(G)$, *Basis Path Testing*, serta pengukuran *Code Coverage* (Line, Branch, Function).

### Hasil Eksekusi Keseluruhan

| Metrik | Hasil |
| --- | --- |
| Total Suite Pengujian | **17 suite** |
| Total Kasus Uji Otomatis | **52 test** |
| Lulus (*Pass*) | **52 (100%)** |
| Gagal (*Fail*) | **0 (0%)** |
| Total Durasi Eksekusi | **4,27 detik** |
| Cakupan Baris (*Line Coverage*) Keseluruhan | **88,91%** |
| Cakupan Cabang (*Branch Coverage*) Keseluruhan | **72,11%** |
| Cakupan Fungsi (*Function Coverage*) Keseluruhan | **86,43%** |

### Cara Menjalankan Ulang Pengujian

```powershell
# Menjalankan seluruh pengujian (White Box + Black Box + Integration)
node --test tests/whitebox.test.js tests/blackbox.test.js tests/api.test.js

# Menjalankan White Box saja
node --test tests/whitebox.test.js

# Menjalankan Black Box saja
node --test tests/blackbox.test.js

# Menjalankan seluruh pengujian disertai laporan Code Coverage
node --test --experimental-test-coverage tests/whitebox.test.js tests/blackbox.test.js tests/api.test.js
```

---

## 2. Pengujian Black Box (Functional Testing)

Seluruh skenario Black Box diimplementasikan dan diverifikasi secara otomatis pada berkas `tests/blackbox.test.js`.

### 2.1 Modul Autentikasi & Profil (`BB-AUTH`)

#### A. Equivalence Partitioning & Boundary Value Analysis Registrasi (`POST /api/auth/register`)

| ID | Field | Teknik | Partisi / Batas Uji | Input Uji | Expected HTTP & Respons | Actual | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BB-AUTH-01a | `nama` | BVA | Di bawah batas min (2 char) | `"Ab"` | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-01b | `nama` | BVA | Batas min valid (3 char) | `"Ali"` | `201 Created` | `201` | **PASS** |
| BB-AUTH-01c | `nama` | BVA | Batas maks valid (60 char) | `"A" * 60` | `201 Created` | `201` | **PASS** |
| BB-AUTH-01d | `nama` | BVA | Di atas batas maks (61 char) | `"A" * 61` | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-02a | `email` | EP | Format tidak valid | `"bukan-email"` | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-02b | `email` | EP | Duplikat email terdaftar | `"bb_mhs1@example.com"` | `409 Conflict` | `409` | **PASS** |
| BB-AUTH-02c | `password` | BVA | Di bawah min (7 char) | `"1234567"` | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-02d | `password` | BVA | Batas min valid (8 char) | `"12345678"` | `201 Created` | `201` | **PASS** |
| BB-AUTH-02e | `nim` | BVA | 7 digit (invalid) | `"1234567"` | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-02f | `nim` | BVA | 8 digit (valid min) | `"12345678"` | `201 Created` | `201` | **PASS** |
| BB-AUTH-02g | `nim` | BVA | 12 digit (valid maks) | `"123456789012"` | `201 Created` | `201` | **PASS** |
| BB-AUTH-02h | `nim` | BVA | 13 digit (invalid) | `"1234567890123"` | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-02i | `nim` | EP | Karakter non-angka | `"1124ABCD"` | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-02j | `peran` | EP | Daftar langsung sebagai Admin | `"Administrator"` | `400 Bad Request` | `400` | **PASS** |

#### B. Decision Table Testing Login (`POST /api/auth/login` — `BB-AUTH-03`)

| Kondisi / Aksi | R1 | R2 | R3 | R4 | R5 |
| --- | :-: | :-: | :-: | :-: | :-: |
| Email & Password terisi | Tidak | Ya | Ya | Ya | Ya |
| Kredensial cocok di database | - | Tidak | Ya | Ya | Ya |
| Status akun `Aktif` | - | - | Ya | Ya | Ya |
| Peran sesuai gerbang login | - | - | Tidak (Mhs→Adm) | Tidak (Adm→Mhs) | Ya |
| **Expected HTTP Status** | **400** | **401** | **403** | **403** | **200 + Token & HttpOnly Cookie** |
| **Actual & Status** | **400 (PASS)** | **401 (PASS)** | **403 (PASS)** | **403 (PASS)** | **200 (PASS)** |

#### C. Profil & Ganti Password (`PATCH /api/auth/profile`, `PATCH /api/auth/password` — `BB-AUTH-04`)

| ID | Skenario | Expected | Actual | Status |
| --- | --- | --- | --- | --- |
| BB-AUTH-04a | Update profil dengan `nama` < 3 karakter & `nim` 3 digit | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-04b | Update profil dengan `nama` & `nim` valid | `200 OK`, nama terbarui | `200` | **PASS** |
| BB-AUTH-04c | Ganti password dengan `current_password` salah | `401 Unauthorized` | `401` | **PASS** |
| BB-AUTH-04d | Ganti password dengan `new_password` 7 karakter | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-04e | Ganti password sama dengan password lama | `400 Bad Request` | `400` | **PASS** |
| BB-AUTH-04f | Ganti password valid -> token lama dicabut (blacklist) & token baru aktif | `200 OK`; token lama → `401`; token baru → `200` | Sesuai | **PASS** |

---

### 2.2 Modul Unggah Dokumen, Ekstraksi, Kuota & Riwayat (`BB-UPL`)

| ID | Teknik | Skenario & Input Uji | Expected | Actual | Status |
| --- | --- | --- | --- | --- | --- |
| BB-UPL-01a | EP | `POST /api/upload` tanpa token autentikasi | `401 Unauthorized` | `401` | **PASS** |
| BB-UPL-01b | EP | Unggah tanpa field berkas `file` | `400 Bad Request` | `400` | **PASS** |
| BB-UPL-01c | BVA | Unggah berkas PDF berukuran 0 byte | `400 Bad Request` | `400` | **PASS** |
| BB-UPL-01d | EP | Unggah ekstensi `.doc` (Word 97-2003 tidak didukung) | `400 Bad Request` | `400` | **PASS** |
| BB-UPL-01e | EP | Unggah ekstensi `.txt` (ditolak filter Multer) | `400 Bad Request` | `400` | **PASS** |
| BB-UPL-01f | EP | Unggah berkas `.pdf` palsu (isi HTML tanpa magic bytes `%PDF-`) | `400 Bad Request` | `400` | **PASS** |
| BB-UPL-02a | BVA | Metadata `judul` 4 karakter (`"Abcd"`) | `400 Bad Request` | `400` | **PASS** |
| BB-UPL-02b | BVA | Jumlah kata terekstraksi 9 token (< min 10) | `400 Bad Request` | `400` | **PASS** |
| BB-UPL-02c | BVA | `judul` tepat 5 karakter (`"Abcde"`) & teks tepat 10 token | `201 Created`, `jumlah_kata = 10` | `201` | **PASS** |
| BB-UPL-03a | BVA | Pemeriksaan ke-2 & ke-3 pada paket Gratis (batas = 3×/bulan) | `201 Created` | `201` | **PASS** |
| BB-UPL-03b | BVA | Pemeriksaan ke-4 pada paket Gratis (melebihi batas kuota) | `402 Payment Required` (`QUOTA_EXCEEDED`) | `402` | **PASS** |
| BB-UPL-04a | EP | Filter riwayat `GET /api/history?limit=2&offset=0&q=Cek` | `200 OK`, `total=2`, header `X-Total-Count: 2` | `200` | **PASS** |
| BB-UPL-04b | EP | Akses detail hasil ID tidak ditemukan (`PLG-TIDAK-ADA`) | `404 Not Found` | `404` | **PASS** |
| BB-UPL-04c | Security/EP | Mahasiswa B mengakses/menghapus hasil milik Mahasiswa A (IDOR) | `403 Forbidden` | `403` | **PASS** |

---

### 2.3 Modul Pembayaran & Langganan Premium (`BB-PAY`)

#### Diagram Transisi Status Transaksi (*State Transition Testing*)

```mermaid
stateDiagram-v2
    [*] --> pending : Checkout Manual (201)
    pending --> pending : Upload bukti palsu (400 ditolak)
    pending --> waiting_verification : Upload bukti PNG/PDF valid (200)
    pending --> cancelled : Pengguna batalkan invoice (200)
    waiting_verification --> rejected : Admin Reject (200)
    rejected --> waiting_verification : Upload ulang bukti valid (200)
    waiting_verification --> paid : Admin Approve -> Premium Aktif (200)
    paid --> paid : Coba Cancel / Verifikasi Ulang (400 ditolak)
```

| ID | Teknik | Skenario & Transisi Uji | Expected | Actual | Status |
| --- | --- | --- | --- | --- | --- |
| BB-PAY-01a | EP | Checkout kode paket tidak ada (`"tidak_ada"`) | `404 Not Found` | `404` | **PASS** |
| BB-PAY-01b | EP | Checkout paket gratis (`"free"`) | `400 Bad Request` | `400` | **PASS** |
| BB-PAY-01c | EP | Checkout metode invalid (`"crypto"`) | `400 Bad Request` | `400` | **PASS** |
| BB-PAY-01d | EP | Checkout metode `midtrans` saat kunci Midtrans belum dikonfigurasi | `400 Bad Request` | `400` | **PASS** |
| BB-PAY-02a | State | Checkout `premium_bulanan` (`manual`) → state `pending` | `201 Created`, `status="pending"` | `201` | **PASS** |
| BB-PAY-02b | State | Unggah bukti PNG palsu pada `pending` | `400 Bad Request` | `400` | **PASS** |
| BB-PAY-02c | State | Unggah bukti PNG valid → state `waiting_verification` | `200 OK`, `status="waiting_verification"` | `200` | **PASS** |
| BB-PAY-02d | State | Admin menolak (`reject`) → state `rejected` | `200 OK`, `status="rejected"` | `200` | **PASS** |
| BB-PAY-02e | State | Unggah ulang bukti valid dari `rejected` → `waiting_verification` | `200 OK`, `status="waiting_verification"` | `200` | **PASS** |
| BB-PAY-02f | State | Admin menyetujui (`approve`) → `paid` & `user.is_premium = true` | `200 OK`, `status="paid"` | `200` | **PASS** |
| BB-PAY-02g | State | Transisi ilegal dari `paid` (cancel & approve ulang) | `400 Bad Request` | `400` | **PASS** |
| BB-PAY-02h | State | Pembatalan invoice `pending` → `cancelled` | `200 OK`, `status="cancelled"` | `200` | **PASS** |

---

### 2.4 Modul Panel Administrator & Konfigurasi AI (`BB-ADM`)

| ID | Teknik | Skenario & Batas Uji | Expected | Actual | Status |
| --- | --- | --- | --- | --- | --- |
| BB-ADM-01 | RBAC | Mahasiswa mengakses 5 endpoint `/api/admin/*` | `403 Forbidden` pada seluruh endpoint | `403` | **PASS** |
| BB-ADM-02a | BVA | `suhu`: `-0.1` (invalid), `1.1` (invalid), `0` & `1` (valid) | `400`, `400`, `200`, `200` | Sesuai | **PASS** |
| BB-ADM-02b | BVA | `maxToken`: `255` (invalid), `32001` (invalid), `256` & `32000` (valid) | `400`, `400`, `200`, `200` | Sesuai | **PASS** |
| BB-ADM-02c | BVA | `timeout`: `4` (invalid), `121` (invalid), `5` & `120` (valid) | `400`, `400`, `200`, `200` | Sesuai | **PASS** |
| BB-ADM-02d | BVA | `ambangTinggi <= ambangSedang` (`50 <= 50`) vs valid (`55 > 25`) | `400` lalu `200` | Sesuai | **PASS** |
| BB-ADM-02e | BVA | `apiKey`: 7 char (invalid) vs 8 char (valid & tersamar `********5678`) | `400` lalu `200` (masked) | Sesuai | **PASS** |
| BB-ADM-03a | EP | Ubah status pengguna menjadi nilai tidak valid (`"Diblokir"`) | `400 Bad Request` | `400` | **PASS** |
| BB-ADM-03b | EP | Admin menonaktifkan atau menurunkan peran akunnya sendiri | `400 Bad Request` | `400` | **PASS** |
| BB-ADM-03c | EP | Ubah status ID pengguna yang tidak ada (`USR-NONE`) | `404 Not Found` | `404` | **PASS** |

---

## 3. Pengujian White Box (Structural Testing)

Pengujian White Box menargetkan jalur eksekusi internal kode sumber pada `backend/utils/*`, `backend/services/*`, dan `backend/middlewares/*` melalui `tests/whitebox.test.js`.

### 3.1 Analisis Control Flow Graph (CFG), Cyclomatic Complexity & Basis Path

#### A. Fungsi `klasifikasiIndikasi(skor)` — `backend/services/aiConfig.js`

```mermaid
flowchart TD
    N1["N1: Ambil ambang dari konfigLlm()"] --> N2{"N2: skor >= ambangTinggi?"}
    N2 -- Ya --> N3["N3: return 'Tinggi'"]
    N2 -- Tidak --> N4{"N4: skor >= ambangSedang?"}
    N4 -- Ya --> N5["N5: return 'Sedang'"]
    N4 -- Tidak --> N6["N6: return 'Rendah'"]
    N3 --> N7["N7: Selesai"]
    N5 --> N7
    N6 --> N7
```

- **Node ($N$):** 7 | **Edge ($E$):** 8 | **Predicate Node ($P$):** 2 (`N2`, `N4`)
- **Cyclomatic Complexity:** $V(G) = E - N + 2 = 8 - 7 + 2 = \mathbf{3}$ (setara $P + 1 = 2 + 1 = 3$)
- **Basis Path & Kasus Uji (`WB-04.1`, default `ambangSedang=20`, `ambangTinggi=50`):**
  1. `N1 → N2(Ya) → N3 → N7` — Input `skor = 50` → `'Tinggi'` (**PASS**)
  2. `N1 → N2(Tidak) → N4(Ya) → N5 → N7` — Input `skor = 20` → `'Sedang'` (**PASS**)
  3. `N1 → N2(Tidak) → N4(Tidak) → N6 → N7` — Input `skor = 19` → `'Rendah'` (**PASS**)

---

#### B. Fungsi `isUserPremium(user, sekarang)` — `backend/services/payment.js`

```mermaid
flowchart TD
    N1{"N1: !user?"} -- Ya --> N7["N7: return false"]
    N1 -- Tidak --> N2{"N2: paket !== 'Premium'?"}
    N2 -- Ya --> N7
    N2 -- Tidak --> N3{"N3: !premium_berakhir?"}
    N3 -- Ya --> N7
    N3 -- Tidak --> N4{"N4: isNaN(Date)?"}
    N4 -- Ya --> N7
    N4 -- Tidak --> N5{"N5: berakhir > sekarang?"}
    N5 -- Tidak --> N7
    N5 -- Ya --> N6["N6: return true"]
    N6 --> N8["N8: Selesai"]
    N7 --> N8
```

- **Node ($N$):** 8 | **Edge ($E$):** 12 | **Predicate Node ($P$):** 5 (`N1`–`N5`)
- **Cyclomatic Complexity:** $V(G) = 12 - 8 + 2 = \mathbf{6}$ (setara $P + 1 = 6$)
- **Basis Path & Kasus Uji (`WB-06.1`):**
  1. `user = null` → `false` (**PASS**)
  2. `paket = 'Gratis'` → `false` (**PASS**)
  3. `paket = 'Premium'`, `premium_berakhir = null` → `false` (**PASS**)
  4. `paket = 'Premium'`, `premium_berakhir = 'bukan-tanggal'` → `false` (**PASS**)
  5. `paket = 'Premium'`, `premium_berakhir < sekarang` (kedaluwarsa) → `false` (**PASS**)
  6. `paket = 'Premium'`, `premium_berakhir > sekarang` (aktif) → `true` (**PASS**)

---

#### C. Fungsi `bacaTokenSesi(token)` — `backend/utils/security.js`

```mermaid
flowchart TD
    N1{"N1: 2 bagian & non-empty?"} -- Tidak --> N7["N7: return null"]
    N1 -- Ya --> N2{"N2: HMAC timingSafeEqual?"}
    N2 -- Tidak --> N7
    N2 -- Ya --> N3{"N3: JSON.parse berhasil?"}
    N3 -- Tidak/Catch --> N7
    N3 -- Ya --> N4{"N4: payload adalah object?"}
    N4 -- Tidak --> N7
    N4 -- Ya --> N5{"N5: exp valid & >= now?"}
    N5 -- Tidak --> N7
    N5 -- Ya --> N6["N6: return payload"]
    N6 --> N8["N8: Selesai"]
    N7 --> N8
```

- **Node ($N$):** 8 | **Edge ($E$):** 12 | **Predicate Node ($P$):** 5 (`N1`–`N5`)
- **Cyclomatic Complexity:** $V(G) = 12 - 8 + 2 = \mathbf{6}$
- **Seluruh 6 basis path** (token valid, format salah, signature salah/dipalsukan, JSON rusak pada catch, non-object, dan token kedaluwarsa) diuji dan lulus pada `WB-02.3` dengan **98,51% line coverage** & **94,00% branch coverage**.

---

#### D. Fungsi `analisisKemiripanKorpus(...)` — `backend/services/corpusSimilarity.js`

```mermaid
flowchart TD
    S["Start: potong, tokenisasi & hash target"] --> D1{"targetTokens kosong / korpus kosong?"}
    D1 -- Ya --> R0["Return skor_korpus = 0"]
    D1 -- Tidak --> L["Loop setiap dokumen kandidat"]
    L --> D2{"Teks kosong atau < 4 kata?"}
    D2 -- Ya --> L
    D2 -- Tidak --> D3{"candHash === targetHash?"}
    D3 -- Ya --> M1["containment=1, jaccard=1 (Exact Match)"]
    D3 -- Tidak --> M2["Hitung irisan n-gram shingling (k=3..5)"]
    M2 --> D4{"irisan === 0 atau persentase < 5%?"}
    D4 -- Ya --> L
    D4 -- Tidak --> D5{"isSameUser (userId / email)?"}
    M1 --> D5
    D5 -- Ya --> P1["Masukkan ke revisi_sendiri (tidak naikkan skor_korpus)"]
    D5 -- Tidak --> P2["Masukkan ke dokumen_cocok & agregasi shingle"]
    P1 --> L
    P2 --> L
    L -- Selesai Loop --> END["Hitung skor_korpus = max(single, aggregate) & return"]
```

- Seluruh jalur (korpus kosong, kandidat kosong/<4 kata, exact match milik sendiri vs orang lain, kecocokan parsial n-gram shingling, kandidat berbeda total, dan fallback pencocokan `userEmail`) telah diuji pada `WB-03.2` dan `WB-03.3` (**97,87% line coverage**).

---

### 3.2 Ringkasan Eksekusi Unit Test White Box (`tests/whitebox.test.js`)

| Suite ID | Modul Target | Jumlah Test | Fokus Cabang & Jalur Internal | Status |
| --- | --- | :-: | --- | :-: |
| `WB-01` | `backend/utils/helpers.js` | 4 | `ambilField`, `ukuranTerbaca` (B–GB), 4 jalur `normalisasiJenisDokumen`, `keAngka`, `batasiAngka`, `keBoolean`, ID generator | **PASS (4/4)** |
| `WB-02` | `backend/utils/security.js` | 3 | `hashPassword`/`periksaPassword` (scrypt + timingSafeEqual), `samarkanKunci`, `parseCookies` (termasuk malformed URI), 6 jalur `bacaTokenSesi` | **PASS (3/3)** |
| `WB-03` | `backend/services/corpusSimilarity.js` | 3 | `normalisasiTeks`, `potongTeksKorpus` (>200k char), semua jalur `analisisKemiripanKorpus`, hybrid merge + `tampilSumber=false` + deduplikasi | **PASS (3/3)** |
| `WB-04` | `backend/services/aiConfig.js` | 2 | 3 cabang `klasifikasiIndikasi`, seluruh validasi `updateKonfigAi` (provider, model, endpoint, apiKey, ollama bypass, masking, ambang) | **PASS (2/2)** |
| `WB-05` | `backend/services/extractor.js` | 2 | `rapikanTeks`, `hitungKata`, format tidak didukung, magic bytes PDF/DOCX palsu, PDF rusak (catch), jumlah kata < minimum, PDF valid | **PASS (2/2)** |
| `WB-06` | `backend/services/payment.js` | 4 | 6 cabang `isUserPremium`, SHA-512 `verifyMidtransSignature`, semua status webhook Midtrans + idempotency + gross mismatch, `adminUpdateUserSubscription` | **PASS (4/4)** |
| `WB-07` | `backend/middlewares/auth.js` & `rateLimit.js` | 3 | Prioritas token (Bearer > x-auth-token > Cookie), semua cabang `wajibLogin`/`wajibAdmin`, `createRateLimiter` (disabled, max, 429, reset) | **PASS (3/3)** |

---

### 3.3 Hasil Pengukuran Code Coverage Aktual

Diperoleh langsung dari eksekusi `node --test --experimental-test-coverage`:

| Berkas Backend | Line % | Branch % | Function % | Keterangan |
| --- | :-: | :-: | :-: | --- |
| `backend/middlewares/auth.js` | **100,00%** | **100,00%** | **100,00%** | Cakupan penuh seluruh baris & cabang |
| `backend/utils/errors.js` | **100,00%** | **100,00%** | **100,00%** | Cakupan penuh |
| `backend/routes/index.js` | **100,00%** | **100,00%** | **100,00%** | Cakupan penuh |
| `backend/routes/health.js` | **100,00%** | 37,50% | **100,00%** | Cabang env optional |
| `backend/services/aiConfig.js` | **99,20%** | **90,20%** | **100,00%** | Hampir penuh |
| `backend/utils/security.js` | **98,51%** | **94,00%** | **100,00%** | Hampir penuh |
| `backend/services/extractor.js` | **98,08%** | **81,82%** | **87,50%** | Belum mencakup cabang DOCX valid (`mammoth`) |
| `backend/services/corpusSimilarity.js` | **97,87%** | **77,27%** | **94,44%** | Hampir penuh |
| `backend/routes/auth.js` | **97,79%** | **74,71%** | **100,00%** | Hampir penuh |
| `backend/utils/helpers.js` | **97,22%** | **97,83%** | **85,71%** | Hampir penuh |
| `backend/config/index.js` | **97,18%** | **79,55%** | **100,00%** | Cabang khusus deploy `VERCEL` tidak aktif di lokal |
| `backend/middlewares/upload.js` | **95,65%** | **88,89%** | **100,00%** | Hampir penuh |
| `backend/db/sqlite.js` | **95,65%** | 40,52% | **90,77%** | Cabang migrasi JSON legacy |
| `backend/middlewares/rateLimit.js` | **93,55%** | **81,25%** | **83,33%** | Interval GC timer tidak ditunggu di unit test |
| `backend/middlewares/securityHeaders.js` | **91,67%** | 66,67% | **100,00%** | Cabang HSTS HTTPS |
| `backend/routes/documents.js` | **90,16%** | 66,67% | 77,78% | Baik |
| `backend/services/payment.js` | **89,44%** | **75,00%** | 68,97% | Cabang network error Midtrans |
| `backend/app.js` | **88,61%** | 70,59% | 70,00% | Cabang static SPA fallback |
| `backend/routes/payments.js` | **86,41%** | 57,89% | 81,82% | Baik |
| `backend/routes/admin.js` | **84,91%** | 54,78% | 70,83% | Cabang test koneksi LLM live (`/ai-config/test`) |
| `backend/middlewares/errorHandler.js` | **75,00%** | 55,56% | 66,67% | Cabang `LIMIT_FILE_SIZE` Multer |
| `backend/services/llm.js` | 19,92% | 60,00% | 20,83% | Berjalan dalam mode fallback simulasi (tanpa panggilan API eksternal) |
| **Total Keseluruhan (All Files)** | **88,91%** | **72,11%** | **86,43%** | **Sangat baik untuk cakupan backend** |

---

## 4. Temuan Pengujian (Defect & Observation Log)

Selama pelaksanaan pengujian White Box dan Black Box ditemukan catatan teknis nyata berikut:

| ID | Tingkat | Modul | Deskripsi Temuan | Rekomendasi Perbaikan |
| --- | :-: | --- | --- | --- |
| **DEF-01** | Minor | `backend/services/extractor.js` | Pustaka `pdf-parse` v2 otomatis menyisipkan penanda halaman `-- 1 of 1 --` (5 token) ke hasil `parser.getText()`. Akibatnya, saat uji BVA jumlah kata minimum (`MIN_KATA_TEREKSTRAKSI = 10`), PDF 1 halaman yang hanya berisi 5 kata konten terhitung menjadi **10 kata** sehingga lolos validasi (baru ditolak bila ≤ 4 kata konten). | Bersihkan pola penanda halaman `/--\s*\d+\s+of\s+\d+\s*--/gi` sebelum menghitung jumlah kata pada fungsi `rapikanTeks()` di `backend/services/extractor.js`. |
| **OBS-02** | Info | `backend/services/llm.js` | Cakupan kode `llm.js` masih 19,92% karena seluruh pengujian berjalan secara offline/terisolasi menggunakan `LLM_FALLBACK_SIMULASI=true`. | Tambahkan unit test White Box dengan mock HTTP server lokal untuk menguji parser respons JSON OpenAI, Gemini, dan Anthropic serta mekanisme retry/chunking. |
| **OBS-03** | Info | `backend/services/extractor.js` | Jalur ekstraksi berkas `.docx` valid via `mammoth` belum tercakup pada pengujian otomatis (baru mencakup penolakan magic bytes `.docx` palsu). | Tambahkan berkas fixture `.docx` minimal valid untuk menguji jalur `mammoth.extractRawText`. |

---

## 5. Kesimpulan

1. Seluruh **52 kasus uji otomatis** (mencakup Black Box, White Box, dan Integration/Security Testing) berhasil dieksekusi dengan tingkat kelulusan **100% (52 Pass, 0 Fail)**.
2. Pengujian **Black Box** memverifikasi kepatuhan validasi batas masukan (BVA), kelas ekuivalensi (EP), tabel keputusan login, proteksi akses (RBAC & IDOR), kuota bulanan, serta seluruh transisi status transaksi pembayaran.
3. Pengujian **White Box** mencapai cakupan **88,91% Line Coverage** dan **86,43% Function Coverage** secara keseluruhan (dengan **97%–100%** pada modul inti autentikasi, keamanan token, konfigurasi AI, ekstraksi, dan algoritma korpus internal), serta berhasil mendeteksi satu temuan minor (**DEF-01**) pada penghitungan token halaman `pdf-parse` v2.
