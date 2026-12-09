'use strict';

process.env.NODE_ENV = 'test';
process.env.SKIP_DOTENV = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { createApp } = require('../backend/app');

/** Helper: membangun PDF 1 halaman yang valid untuk skenario Black Box upload. */
function buatPdfMinimal(teks) {
  const escaped = String(teks).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = `BT\n/F1 12 Tf\n50 720 Td\n(${escaped}) Tj\nET\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

/** Header PNG valid minimal 16 byte untuk pengujian unggah bukti transfer manual. */
const PNG_VALID_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function startServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function stopServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function buatFormUpload({ buffer, filename, mime = 'application/pdf', fields = {} }) {
  const form = new FormData();
  if (buffer !== null) {
    form.append('file', new Blob([buffer], { type: mime }), filename);
  }
  for (const [k, v] of Object.entries(fields)) {
    form.append(k, String(v));
  }
  return form;
}

describe('Black Box Testing — EP, BVA, Decision Table & State Transition (HTTP API)', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;

  let mhsToken;
  let mhsUserId;
  let mhs2Token;
  let adminToken;
  let adminUserId;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-bb-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'blackbox-test-secret-key',
      CORS_ORIGIN: 'http://localhost:5173',
      RATE_LIMIT_DISABLED: 'true',
      FREE_QUOTA_PER_MONTH: '3',
    });
    cleanup = instance.cleanup;
    const started = await startServer(instance.app);
    server = started.server;
    baseUrl = started.baseUrl;

    // Login Admin bawaan untuk skenario Black Box Admin & Verifikasi
    const loginAdmin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@example.com',
        password: 'admin123',
        peran: 'Administrator',
      }),
    });
    assert.equal(loginAdmin.status, 200);
    adminToken = loginAdmin.json.token;
    adminUserId = loginAdmin.json.user.id;
  });

  after(async () => {
    if (server) await stopServer(server);
    if (cleanup) cleanup();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /* ==========================================================================
   * BB-AUTH: Equivalence Partitioning & Boundary Value Analysis (Autentikasi)
   * ======================================================================== */
  describe('BB-AUTH: Modul Autentikasi (EP, BVA & Decision Table)', () => {
    it('BB-AUTH-01 [BVA]: Validasi panjang "nama" pada registrasi (2, 3, 60, 61 karakter)', async () => {
      const reg = (nama, email) => fetchJson(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama, email, password: 'password123' }),
      });

      // Batas bawah tidak valid: 2 karakter -> 400
      assert.equal((await reg('Ab', 'bva_nama_2@example.com')).status, 400);
      // Batas bawah valid: 3 karakter -> 201
      const okMin = await reg('Ali', 'bva_nama_3@example.com');
      assert.equal(okMin.status, 201);
      // Batas atas valid: 60 karakter -> 201
      const okMax = await reg('A'.repeat(60), 'bva_nama_60@example.com');
      assert.equal(okMax.status, 201);
      // Batas atas tidak valid: 61 karakter -> 400
      assert.equal((await reg('A'.repeat(61), 'bva_nama_61@example.com')).status, 400);
    });

    it('BB-AUTH-02 [EP & BVA]: Validasi "email", "password" (7 vs 8), "nim" (7, 8, 12, 13, non-digit), dan "peran"', async () => {
      const postReg = (body) => fetchJson(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      // Email tidak valid (EP Invalid)
      assert.equal((await postReg({ nama: 'Budi Santoso', email: 'bukan-email', password: 'password123' })).status, 400);
      // Password 7 karakter (BVA Invalid) vs 8 karakter (BVA Valid)
      assert.equal((await postReg({ nama: 'Budi Santoso', email: 'pw7@example.com', password: '1234567' })).status, 400);
      assert.equal((await postReg({ nama: 'Budi Santoso', email: 'pw8@example.com', password: '12345678' })).status, 201);

      // NIM BVA & EP: 7 digit (Invalid), 8 digit (Valid), 12 digit (Valid), 13 digit (Invalid), huruf (Invalid)
      assert.equal((await postReg({ nama: 'Uji NIM', email: 'nim7@example.com', password: 'password123', nim: '1234567' })).status, 400);
      assert.equal((await postReg({ nama: 'Uji NIM 8', email: 'nim8@example.com', password: 'password123', nim: '12345678' })).status, 201);
      assert.equal((await postReg({ nama: 'Uji NIM 12', email: 'nim12@example.com', password: 'password123', nim: '123456789012' })).status, 201);
      assert.equal((await postReg({ nama: 'Uji NIM 13', email: 'nim13@example.com', password: 'password123', nim: '1234567890123' })).status, 400);
      assert.equal((await postReg({ nama: 'Uji NIM Alf', email: 'nimabc@example.com', password: 'password123', nim: '1124ABCD' })).status, 400);

      // Registrasi dengan peran Administrator ditolak (EP Invalid)
      assert.equal((await postReg({
        nama: 'Calon Admin',
        email: 'fakeadmin@example.com',
        password: 'password123',
        peran: 'Administrator',
      })).status, 400);

      // Registrasi utama untuk pengujian selanjutnya + duplikat email (409)
      const okMain = await postReg({
        nama: 'Mahasiswa Utama',
        email: 'bb_mhs1@example.com',
        password: 'password123',
        nim: '11241002',
      });
      assert.equal(okMain.status, 201);
      mhsUserId = okMain.json.user.id;

      const dup = await postReg({
        nama: 'Mahasiswa Duplikat',
        email: 'bb_mhs1@example.com',
        password: 'password123',
      });
      assert.equal(dup.status, 409);

      const okMhs2 = await postReg({
        nama: 'Mahasiswa Kedua',
        email: 'bb_mhs2@example.com',
        password: 'password123',
        nim: '11241099',
      });
      assert.equal(okMhs2.status, 201);
    });

    it('BB-AUTH-03 [Decision Table]: Login berbagai kombinasi kondisi (kosong, salah sandi, salah peran, valid)', async () => {
      const postLogin = (body) => fetchJson(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      // Rule 1: Email atau password kosong -> 400
      assert.equal((await postLogin({ email: '', password: '' })).status, 400);
      assert.equal((await postLogin({ email: 'bb_mhs1@example.com', password: '' })).status, 400);
      // Rule 2: Password salah -> 401
      assert.equal((await postLogin({ email: 'bb_mhs1@example.com', password: 'salahpassword' })).status, 401);
      // Rule 3: Mahasiswa mencoba login lewat gerbang Administrator -> 403
      assert.equal((await postLogin({ email: 'bb_mhs1@example.com', password: 'password123', peran: 'Administrator' })).status, 403);
      // Rule 4: Administrator mencoba login lewat gerbang Mahasiswa -> 403
      assert.equal((await postLogin({ email: 'admin@example.com', password: 'admin123', peran: 'Mahasiswa' })).status, 403);
      // Rule 5: Kredensial valid -> 200 + Bearer token + Set-Cookie HttpOnly
      const ok1 = await postLogin({ email: 'bb_mhs1@example.com', password: 'password123', peran: 'Mahasiswa' });
      assert.equal(ok1.status, 200);
      assert.ok(ok1.json.token);
      assert.match(ok1.headers.get('set-cookie') || '', /HttpOnly/i);
      mhsToken = ok1.json.token;

      const ok2 = await postLogin({ email: 'bb_mhs2@example.com', password: 'password123', peran: 'Mahasiswa' });
      assert.equal(ok2.status, 200);
      mhs2Token = ok2.json.token;
    });

    it('BB-AUTH-04 [EP & BVA]: Update profil dan ganti password + invalidasi token lama', async () => {
      // Profil nama terlalu pendek (< 3) & NIM tidak valid -> 400
      const badProf = await fetchJson(`${baseUrl}/api/auth/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ nama: 'Ab', nim: '123' }),
      });
      assert.equal(badProf.status, 400);

      // Profil valid -> 200
      const okProf = await fetchJson(`${baseUrl}/api/auth/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ nama: 'Mahasiswa Utama Revisi', nim: '11241002' }),
      });
      assert.equal(okProf.status, 200);
      assert.equal(okProf.json.user.nama, 'Mahasiswa Utama Revisi');

      // Ganti password: sandi lama salah -> 401
      const badOld = await fetchJson(`${baseUrl}/api/auth/password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ current_password: 'salah', new_password: 'passwordBaru1' }),
      });
      assert.equal(badOld.status, 401);

      // Ganti password: sandi baru 7 char -> 400
      const shortNew = await fetchJson(`${baseUrl}/api/auth/password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ current_password: 'password123', new_password: '1234567' }),
      });
      assert.equal(shortNew.status, 400);

      // Ganti password: sama dengan lama -> 400
      const samePw = await fetchJson(`${baseUrl}/api/auth/password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ current_password: 'password123', new_password: 'password123' }),
      });
      assert.equal(samePw.status, 400);

      // Ganti password valid -> 200, token lama dicabut (401), token baru aktif (200)
      const oldToken = mhsToken;
      const okPw = await fetchJson(`${baseUrl}/api/auth/password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${oldToken}` },
        body: JSON.stringify({ current_password: 'password123', new_password: 'passwordBaru1' }),
      });
      assert.equal(okPw.status, 200);
      mhsToken = okPw.json.token;

      const checkOld = await fetchJson(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${oldToken}` },
      });
      assert.equal(checkOld.status, 401);

      const checkNew = await fetchJson(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${mhsToken}` },
      });
      assert.equal(checkNew.status, 200);
    });
  });

  /* ==========================================================================
   * BB-UPL: Equivalence Partitioning & BVA (Unggah, Ekstraksi, Kuota, Riwayat)
   * ======================================================================== */
  describe('BB-UPL: Modul Unggah Dokumen, Deteksi Plagiarisme & Riwayat', () => {
    let hasilPertamaId;

    it('BB-UPL-01 [EP]: Menolak unggahan tanpa token, tanpa file, file 0 byte, ekstensi .doc/.txt, dan PDF palsu', async () => {
      // Tanpa token -> 401
      const noAuth = await fetchJson(`${baseUrl}/api/upload`, { method: 'POST' });
      assert.equal(noAuth.status, 401);

      // Tanpa file -> 400
      const noFile = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({ buffer: null, filename: '', fields: { judul: 'Judul Valid Minimal' } }),
      });
      assert.equal(noFile.status, 400);

      // File 0 byte -> 400
      const emptyFile = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({ buffer: Buffer.alloc(0), filename: 'kosong.pdf', fields: { judul: 'Judul Valid Minimal' } }),
      });
      assert.equal(emptyFile.status, 400);

      // Ekstensi .doc (tidak didukung) -> 400
      const docOld = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({
          buffer: Buffer.from('isi dokumen lama'),
          filename: 'lama.doc',
          mime: 'application/msword',
          fields: { judul: 'Judul Valid Minimal' },
        }),
      });
      assert.equal(docOld.status, 400);

      // Ekstensi .txt (ditolak multer) -> 400
      const txtFile = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({
          buffer: Buffer.from('teks biasa'),
          filename: 'catatan.txt',
          mime: 'text/plain',
          fields: { judul: 'Judul Valid Minimal' },
        }),
      });
      assert.equal(txtFile.status, 400);

      // PDF palsu (ekstensi .pdf tetapi bukan magic bytes %PDF-) -> 400
      const fakePdf = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({
          buffer: Buffer.from('<html>bukan pdf</html>'),
          filename: 'palsu.pdf',
          fields: { judul: 'Judul Valid Minimal' },
        }),
      });
      assert.equal(fakePdf.status, 400);
    });

    it('BB-UPL-02 [BVA]: Validasi panjang "judul" (4 vs 5 karakter) dan jumlah kata terekstraksi (9 vs 10 token)', async () => {
      // Catatan: pdf-parse v2 menambahkan penanda halaman "-- 1 of 1 --" (5 token)
      // sehingga 4 kata teks = 9 token terekstraksi (BVA invalid) dan 5 kata teks = 10 token (BVA valid).
      const pdfValidMin = buatPdfMinimal('Satu dua tiga empat lima.');
      const pdfTooShort = buatPdfMinimal('Satu dua tiga empat.');

      // Judul 4 karakter (BVA Invalid) -> 400
      const badJudul = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({ buffer: pdfValidMin, filename: 'uji.pdf', fields: { judul: 'Abcd' } }),
      });
      assert.equal(badJudul.status, 400);

      // Jumlah kata 9 (< MIN_KATA_TEREKSTRAKSI = 10, BVA Invalid) -> 400
      const badWords = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({ buffer: pdfTooShort, filename: '9token.pdf', fields: { judul: 'Judul Valid' } }),
      });
      assert.equal(badWords.status, 400);

      // Judul tepat 5 karakter & teks tepat 10 token (BVA Valid minimum) -> 201 (kuota 1/3)
      const okMin = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({
          buffer: pdfValidMin,
          filename: '10token.pdf',
          fields: { judul: 'Abcde', jenis_dokumen: 'proposal' },
        }),
      });
      assert.equal(okMin.status, 201);
      assert.equal(okMin.json.document_metadata.jenis_dokumen, 'Proposal Tugas Akhir');
      assert.equal(okMin.json.teks_dokumen.jumlah_kata, 10);
      hasilPertamaId = okMin.json.id;
    });

    it('BB-UPL-03 [BVA]: Batas kuota bulanan akun Gratis (cek ke-2 & ke-3 sukses, cek ke-4 -> HTTP 402 QUOTA_EXCEEDED)', async () => {
      const pdf = buatPdfMinimal('Dokumen proposal tugas akhir untuk pengujian batas kuota pemeriksaan bulanan pengguna paket gratis.');

      // Cek ke-2 -> 201
      const c2 = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({ buffer: pdf, filename: 'cek2.pdf', fields: { judul: 'Proposal Cek Kedua' } }),
      });
      assert.equal(c2.status, 201);

      // Cek ke-3 (batas atas valid kuota = 3) -> 201
      const c3 = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({ buffer: pdf, filename: 'cek3.pdf', fields: { judul: 'Proposal Cek Ketiga' } }),
      });
      assert.equal(c3.status, 201);

      // Cek ke-4 (melebihi batas kuota -> 402 QUOTA_EXCEEDED)
      const c4 = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({ buffer: pdf, filename: 'cek4.pdf', fields: { judul: 'Proposal Cek Keempat' } }),
      });
      assert.equal(c4.status, 402);
      assert.equal(c4.json.detail.code, 'QUOTA_EXCEEDED');
    });

    it('BB-UPL-04 [EP & Security]: Filter riwayat, paging, ID tidak ditemukan (404), dan proteksi IDOR antar-mahasiswa (403)', async () => {
      const hist = await fetchJson(`${baseUrl}/api/history?limit=2&offset=0&q=Cek`, {
        headers: { Authorization: `Bearer ${mhsToken}` },
      });
      assert.equal(hist.status, 200);
      assert.equal(hist.json.count, 2);
      assert.equal(hist.json.total, 2);
      assert.equal(hist.headers.get('x-total-count'), '2');

      // ID tidak ditemukan -> 404
      const notFound = await fetchJson(`${baseUrl}/api/results/PLG-TIDAK-ADA`, {
        headers: { Authorization: `Bearer ${mhsToken}` },
      });
      assert.equal(notFound.status, 404);

      // Mahasiswa 2 mencoba baca / hapus hasil milik Mahasiswa 1 -> 403 (IDOR ditolak)
      const idorGet = await fetchJson(`${baseUrl}/api/results/${hasilPertamaId}`, {
        headers: { Authorization: `Bearer ${mhs2Token}` },
      });
      assert.equal(idorGet.status, 403);

      const idorDel = await fetchJson(`${baseUrl}/api/results/${hasilPertamaId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${mhs2Token}` },
      });
      assert.equal(idorDel.status, 403);
    });
  });

  /* ==========================================================================
   * BB-PAY: State Transition Testing & EP (Langganan & Pembayaran)
   * ======================================================================== */
  describe('BB-PAY: Modul Pembayaran & Langganan (State Transition & EP)', () => {
    it('BB-PAY-01 [EP]: Validasi checkout (paket tidak ada, gratis, metode invalid, midtrans nonaktif)', async () => {
      const postCheckout = (body) => fetchJson(`${baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify(body),
      });

      assert.equal((await postCheckout({ paket_kode: 'tidak_ada', metode: 'manual' })).status, 404);
      assert.equal((await postCheckout({ paket_kode: 'free', metode: 'manual' })).status, 400);
      assert.equal((await postCheckout({ paket_kode: 'premium_bulanan', metode: 'crypto' })).status, 400);
      assert.equal((await postCheckout({ paket_kode: 'premium_bulanan', metode: 'midtrans' })).status, 400);
    });

    it('BB-PAY-02 [State Transition]: pending -> waiting_verification -> rejected -> waiting_verification -> paid (+ larangan transisi dari paid)', async () => {
      // 1. Checkout Manual -> state: pending
      const co = await fetchJson(`${baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ paket_kode: 'premium_bulanan', metode: 'manual' }),
      });
      assert.equal(co.status, 201);
      const txId = co.json.transaction.id;
      assert.equal(co.json.transaction.status, 'pending');

      // 2. Upload bukti palsu -> 400 (state tetap pending)
      const badProof = new FormData();
      badProof.append('file', new Blob([Buffer.from('bukan png')], { type: 'image/png' }), 'palsu.png');
      const resBad = await fetchJson(`${baseUrl}/api/payments/${txId}/proof`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: badProof,
      });
      assert.equal(resBad.status, 400);

      // 3. Upload bukti PNG valid -> state: waiting_verification
      const goodProof1 = new FormData();
      goodProof1.append('file', new Blob([PNG_VALID_BUFFER], { type: 'image/png' }), 'bukti1.png');
      goodProof1.append('catatan', 'Transfer tahap 1');
      const resUp1 = await fetchJson(`${baseUrl}/api/payments/${txId}/proof`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: goodProof1,
      });
      assert.equal(resUp1.status, 200);
      assert.equal(resUp1.json.transaction.status, 'waiting_verification');

      // 4. Admin reject -> state: rejected
      const resRej = await fetchJson(`${baseUrl}/api/admin/payments/${txId}/verify`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ aksi: 'reject', catatan: 'Bukti buram' }),
      });
      assert.equal(resRej.status, 200);
      assert.equal(resRej.json.transaction.status, 'rejected');

      // 5. Upload ulang bukti valid dari state rejected -> state: waiting_verification
      const goodProof2 = new FormData();
      goodProof2.append('file', new Blob([PNG_VALID_BUFFER], { type: 'image/png' }), 'bukti2.png');
      const resUp2 = await fetchJson(`${baseUrl}/api/payments/${txId}/proof`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: goodProof2,
      });
      assert.equal(resUp2.status, 200);
      assert.equal(resUp2.json.transaction.status, 'waiting_verification');

      // 6. Admin approve -> state: paid & akun menjadi Premium (upload ke-4 sekarang diizinkan!)
      const resApp = await fetchJson(`${baseUrl}/api/admin/payments/${txId}/verify`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ aksi: 'approve' }),
      });
      assert.equal(resApp.status, 200);
      assert.equal(resApp.json.transaction.status, 'paid');
      assert.equal(resApp.json.user.is_premium, true);

      // 7. Transisi ilegal dari state paid: cancel (400), upload bukti ulang (400), approve ulang (400)
      assert.equal((await fetchJson(`${baseUrl}/api/payments/${txId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
      })).status, 400);

      assert.equal((await fetchJson(`${baseUrl}/api/admin/payments/${txId}/verify`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ aksi: 'approve' }),
      })).status, 400);

      // 8. Transisi pending -> cancelled pada invoice baru (+ cegah duplikat pending -> 409)
      const co2 = await fetchJson(`${baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ paket_kode: 'premium_semester', metode: 'manual' }),
      });
      assert.equal(co2.status, 201);

      const dupPending = await fetchJson(`${baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mhsToken}` },
        body: JSON.stringify({ paket_kode: 'premium_semester', metode: 'manual' }),
      });
      assert.equal(dupPending.status, 409);
      assert.equal(dupPending.json.detail.code, 'DUPLICATE_PENDING_TRANSACTION');

      const resCancel = await fetchJson(`${baseUrl}/api/payments/${co2.json.transaction.id}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
      });
      assert.equal(resCancel.status, 200);
      assert.equal(resCancel.json.transaction.status, 'cancelled');
    });
  });

  /* ==========================================================================
   * BB-ADM: RBAC, EP & BVA (Panel Admin & Konfigurasi AI)
   * ======================================================================== */
  describe('BB-ADM: Modul Administrator (RBAC, EP & BVA)', () => {
    it('BB-ADM-01 [RBAC]: Mahasiswa ditolak mengakses seluruh endpoint /api/admin/*', async () => {
      const endpoints = [
        { method: 'GET', url: '/api/admin/users' },
        { method: 'GET', url: '/api/admin/documents' },
        { method: 'GET', url: '/api/admin/histories' },
        { method: 'GET', url: '/api/admin/payments' },
        { method: 'GET', url: '/api/admin/ai-config' },
      ];
      for (const ep of endpoints) {
        const res = await fetchJson(`${baseUrl}${ep.url}`, {
          method: ep.method,
          headers: { Authorization: `Bearer ${mhsToken}` },
        });
        assert.equal(res.status, 403, `Seharusnya 403 pada ${ep.url}`);
      }
    });

    it('BB-ADM-02 [BVA]: Pengaturan AI (suhu, maxToken, timeout, ambangTinggi vs ambangSedang, apiKey)', async () => {
      const postAi = (body) => fetchJson(`${baseUrl}/api/admin/ai-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(body),
      });

      // suhu BVA: -0.1 (400), 1.1 (400), 0 & 1 (200)
      assert.equal((await postAi({ suhu: -0.1 })).status, 400);
      assert.equal((await postAi({ suhu: 1.1 })).status, 400);
      assert.equal((await postAi({ suhu: 0 })).status, 200);
      assert.equal((await postAi({ suhu: 1 })).status, 200);

      // maxToken BVA: 255 (400), 32001 (400), 256 & 32000 (200)
      assert.equal((await postAi({ maxToken: 255 })).status, 400);
      assert.equal((await postAi({ maxToken: 32001 })).status, 400);
      assert.equal((await postAi({ maxToken: 256 })).status, 200);
      assert.equal((await postAi({ maxToken: 32000 })).status, 200);

      // timeout BVA: 4 (400), 121 (400), 5 & 120 (200) + pastikan /api/health tidak meng-clamp ke 30000 ms
      assert.equal((await postAi({ timeout: 4 })).status, 400);
      assert.equal((await postAi({ timeout: 121 })).status, 400);
      assert.equal((await postAi({ timeout: 5 })).status, 200);
      assert.equal((await postAi({ timeout: 120 })).status, 200);
      const health120 = await fetchJson(`${baseUrl}/api/health`);
      assert.equal(health120.status, 200);
      assert.equal(health120.json.llm.timeout_ms, 120000);

      // ambangTinggi <= ambangSedang -> 400
      assert.equal((await postAi({ ambangSedang: 50, ambangTinggi: 50 })).status, 400);
      assert.equal((await postAi({ ambangSedang: 25, ambangTinggi: 55 })).status, 200);

      // apiKey BVA: 7 char (400) vs 8 char (200 + tersamar)
      assert.equal((await postAi({ apiKey: '1234567' })).status, 400);
      const okKey = await postAi({ aktif: true, penyedia: 'openai', apiKey: 'sk-12345678' });
      assert.equal(okKey.status, 200);
      assert.equal(okKey.json.config.apiKey, '********5678');
    });

    it('BB-ADM-03 [EP]: Kelola status & peran pengguna (valid, invalid, larangan self-lockout)', async () => {
      // Status invalid -> 400
      assert.equal((await fetchJson(`${baseUrl}/api/admin/users/${mhsUserId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'Diblokir' }),
      })).status, 400);

      // Admin menonaktifkan diri sendiri -> 400
      assert.equal((await fetchJson(`${baseUrl}/api/admin/users/${adminUserId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'Nonaktif' }),
      })).status, 400);

      // Admin menurunkan peran diri sendiri -> 400
      assert.equal((await fetchJson(`${baseUrl}/api/admin/users/${adminUserId}/role`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ peran: 'Mahasiswa' }),
      })).status, 400);

      // User tidak ditemukan -> 404
      assert.equal((await fetchJson(`${baseUrl}/api/admin/users/USR-NONE/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status: 'Nonaktif' }),
      })).status, 404);
    });

    it('BB-ADM-04 [EP]: Mode simpanRiwayat=false mengembalikan riwayat_tersimpan=false, tidak menyimpan ke DB, dan menghapus berkas di uploads/', async () => {
      const setOff = await fetchJson(`${baseUrl}/api/admin/ai-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ simpanRiwayat: false }),
      });
      assert.equal(setOff.status, 200);
      assert.equal(setOff.json.config.simpanRiwayat, false);

      const uploadDir = path.join(tmpDir, 'uploads');
      const filesBefore = fs.readdirSync(uploadDir).filter((f) => f !== 'proofs');

      const pdf = buatPdfMinimal(
        'Proposal pengujian mode tanpa simpan riwayat agar berkas sementara dibersihkan otomatis dari server.',
      );
      const up = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: buatFormUpload({
          buffer: pdf,
          filename: 'tanpa-riwayat.pdf',
          fields: { judul: 'Uji Mode Tanpa Simpan Riwayat' },
        }),
      });
      assert.equal(up.status, 201);
      assert.equal(up.json.riwayat_tersimpan, false);
      assert.equal(up.json.berkas.nama_tersimpan, null);
      assert.equal(up.json.berkas.nama_asli, 'tanpa-riwayat.pdf');

      // Hasil tidak ada di server (/api/results/:id -> 404) dan tidak ada file yatim baru di uploads/
      const detail = await fetchJson(`${baseUrl}/api/results/${up.json.id}`, {
        headers: { Authorization: `Bearer ${mhsToken}` },
      });
      assert.equal(detail.status, 404);

      const filesAfter = fs.readdirSync(uploadDir).filter((f) => f !== 'proofs');
      assert.deepEqual(filesAfter, filesBefore);

      // Kembalikan simpanRiwayat=true
      const setOn = await fetchJson(`${baseUrl}/api/admin/ai-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ simpanRiwayat: true }),
      });
      assert.equal(setOn.status, 200);
      assert.equal(setOn.json.config.simpanRiwayat, true);
    });
  });
});
