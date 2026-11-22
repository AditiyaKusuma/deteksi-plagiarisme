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

/**
 * Membuat berkas PDF 1 halaman yang valid dan dapat diekstraksi oleh pdf-parse.
 * Tidak memerlukan pustaka eksternal.
 */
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
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

describe('Aplikasi Deteksi Plagiarisme — API & Security Integration Tests', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;

  let mhsAToken;
  let mhsBToken;
  let adminToken;
  let createdResultId;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-test-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'test-secret-key-for-automated-suite',
      CORS_ORIGIN: 'http://localhost:5173',
      RATE_LIMIT_AUTH_MAX: '50',
      RATE_LIMIT_UPLOAD_MAX: '50',
      RATE_LIMIT_API_MAX: '500',
    });
    cleanup = instance.cleanup;
    const started = await startServer(instance.app);
    server = started.server;
    baseUrl = started.baseUrl;
  });

  after(async () => {
    if (server) await stopServer(server);
    if (cleanup) cleanup();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/health mengembalikan status SQLite dan security headers', async () => {
    const res = await fetchJson(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'success');
    assert.equal(res.json.storage, 'sqlite');
    assert.equal(res.json.total_pengguna, 2); // 2 akun bawaan

    // Verifikasi HTTP security headers
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  it('Memblokir akses jalur internal dan origin CORS yang tidak diizinkan', async () => {
    const internal = await fetchJson(`${baseUrl}/data/ippl.db`);
    assert.equal(internal.status, 403);

    const badCors = await fetchJson(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil-site.example' },
    });
    assert.equal(badCors.status, 403);

    const goodCors = await fetchJson(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(goodCors.status, 200);
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  });

  it('Registrasi, pencegahan duplikat (409), dan login mahasiswa & admin', async () => {
    const regA = await fetchJson(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: 'Mahasiswa Uji A',
        email: 'mhsa@example.com',
        password: 'password123',
        nim: '11241010',
      }),
    });
    assert.equal(regA.status, 201);
    assert.equal(regA.json.user.email, 'mhsa@example.com');
    assert.equal(regA.json.user.password_hash, undefined);

    const dup = await fetchJson(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: 'Mahasiswa Uji A',
        email: 'mhsa@example.com',
        password: 'password123',
      }),
    });
    assert.equal(dup.status, 409);

    const regB = await fetchJson(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: 'Mahasiswa Uji B',
        email: 'mhsb@example.com',
        password: 'password123',
        nim: '11241011',
      }),
    });
    assert.equal(regB.status, 201);

    // Login gagal
    const badLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mhsa@example.com', password: 'salahpassword' }),
    });
    assert.equal(badLogin.status, 401);

    // Login sukses mahasiswa A, B, dan admin
    const loginA = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mhsa@example.com', password: 'password123' }),
    });
    assert.equal(loginA.status, 200);
    mhsAToken = loginA.json.token;

    const loginB = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mhsb@example.com', password: 'password123' }),
    });
    assert.equal(loginB.status, 200);
    mhsBToken = loginB.json.token;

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
  });

  it('Upload PDF nyata, ekstraksi teks, simpan ke SQLite, dan filter GET /api/history untuk non-admin', async () => {
    const pdfBuf = buatPdfMinimal(
      'Proposal Tugas Akhir Aplikasi Deteksi Plagiarisme Berbasis Kecerdasan Buatan untuk Mahasiswa Informatika Tahun 2026.',
    );

    const form = new FormData();
    form.append('judul', 'Sistem Deteksi Plagiarisme Akademik');
    form.append('jenis_dokumen', 'proposal');
    form.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'proposal-uji.pdf');

    const up = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhsAToken}` },
      body: form,
    });
    assert.equal(up.status, 201);
    assert.ok(up.json.id.startsWith('PLG-'));
    assert.equal(up.json.teks_dokumen.format, 'pdf');
    assert.ok(up.json.teks_dokumen.jumlah_kata >= 10);
    assert.equal(up.json.classification_level, 'Sedang'); // skor 28, ambang sedang=20
    createdResultId = up.json.id;

    // Filter /api/history untuk non-admin (bug fix: q dan klasifikasi harus bekerja!)
    const histMatch = await fetchJson(`${baseUrl}/api/history?klasifikasi=Sedang&q=Akademik`, {
      headers: { Authorization: `Bearer ${mhsAToken}` },
    });
    assert.equal(histMatch.status, 200);
    assert.equal(histMatch.json.total, 1);
    assert.equal(histMatch.json.data[0].id, createdResultId);

    const histNoMatch = await fetchJson(`${baseUrl}/api/history?klasifikasi=Tinggi`, {
      headers: { Authorization: `Bearer ${mhsAToken}` },
    });
    assert.equal(histNoMatch.status, 200);
    assert.equal(histNoMatch.json.total, 0);

    const histQueryMiss = await fetchJson(`${baseUrl}/api/history?q=KataYangTidakAda`, {
      headers: { Authorization: `Bearer ${mhsAToken}` },
    });
    assert.equal(histQueryMiss.status, 200);
    assert.equal(histQueryMiss.json.total, 0);
  });

  it('Proteksi kepemilikan data (IDOR) dan RBAC Admin', async () => {
    // Tanpa token -> 401
    const noAuth = await fetchJson(`${baseUrl}/api/results/${createdResultId}`);
    assert.equal(noAuth.status, 401);

    // Mahasiswa B tidak boleh melihat/menghapus milik Mahasiswa A -> 403
    const bRead = await fetchJson(`${baseUrl}/api/results/${createdResultId}`, {
      headers: { Authorization: `Bearer ${mhsBToken}` },
    });
    assert.equal(bRead.status, 403);

    const bDelete = await fetchJson(`${baseUrl}/api/results/${createdResultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${mhsBToken}` },
    });
    assert.equal(bDelete.status, 403);

    // Mahasiswa B tidak boleh melihat riwayat milik Mahasiswa A
    const bHist = await fetchJson(`${baseUrl}/api/history`, {
      headers: { Authorization: `Bearer ${mhsBToken}` },
    });
    assert.equal(bHist.status, 200);
    assert.equal(bHist.json.total, 0);

    // Mahasiswa A tidak boleh masuk endpoint admin -> 403
    const mhsAdmin = await fetchJson(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${mhsAToken}` },
    });
    assert.equal(mhsAdmin.status, 403);

    // Admin boleh melihat detail hasil mahasiswa A -> 200
    const adminRead = await fetchJson(`${baseUrl}/api/results/${createdResultId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRead.status, 200);
    assert.equal(adminRead.json.id, createdResultId);
  });

  it('Panel Admin: users, documents, histories, dan ai-config (masking API key)', async () => {
    const users = await fetchJson(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(users.status, 200);
    assert.equal(users.json.total, 4);

    const docs = await fetchJson(`${baseUrl}/api/admin/documents`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(docs.status, 200);
    assert.equal(docs.json.total, 1);

    const hists = await fetchJson(`${baseUrl}/api/admin/histories`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(hists.status, 200);
    assert.equal(hists.json.total, 1);

    const saveCfg = await fetchJson(`${baseUrl}/api/admin/ai-config`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        aktif: true,
        penyedia: 'gemini',
        model: 'gemini-2.0-flash',
        endpoint: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'AIzaSySecretTestKey1234',
        ambangSedang: 25,
        ambangTinggi: 60,
        maksUkuran: 15,
      }),
    });
    assert.equal(saveCfg.status, 200);
    assert.equal(saveCfg.json.config.apiKey, '********1234');
    assert.equal(saveCfg.json.config.apiKey_tersimpan, true);
    assert.equal(saveCfg.json.config.ambangSedang, 25);

    const getCfg = await fetchJson(`${baseUrl}/api/admin/ai-config`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(getCfg.status, 200);
    assert.equal(getCfg.json.tersimpan, true);
    assert.equal(getCfg.json.config.apiKey, '********1234');
  });

  it('Menolak berkas PDF palsu (validasi magic bytes)', async () => {
    const fakePdf = Buffer.from('Ini bukan berkas PDF melainkan teks biasa yang diganti ekstensinya.', 'utf8');
    const form = new FormData();
    form.append('judul', 'Dokumen Palsu Ekstensi PDF');
    form.append('jenis_dokumen', 'proposal');
    form.append('file', new Blob([fakePdf], { type: 'application/pdf' }), 'palsu.pdf');

    const res = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhsAToken}` },
      body: form,
    });
    assert.equal(res.status, 400);
    assert.match(res.json.message, /magic|PDF/i);
  });

  it('Unduh berkas asli terproteksi (GET /api/results/:id/file)', async () => {
    const ownerDl = await fetch(`${baseUrl}/api/results/${createdResultId}/file`, {
      headers: { Authorization: `Bearer ${mhsAToken}` },
    });
    assert.equal(ownerDl.status, 200);
    assert.match(ownerDl.headers.get('content-disposition') || '', /proposal-uji\.pdf/);
    const bytes = Buffer.from(await ownerDl.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-');

    // Mahasiswa B ditolak (403)
    const otherDl = await fetch(`${baseUrl}/api/results/${createdResultId}/file`, {
      headers: { Authorization: `Bearer ${mhsBToken}` },
    });
    assert.equal(otherDl.status, 403);
  });

  it('Profil akun, ganti password, HttpOnly cookie, dan logout server-side', async () => {
    // Login ulang Mahasiswa B dan cek Set-Cookie HttpOnly
    const loginRes = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mhsb@example.com', password: 'password123' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /ippl_session=/);
    assert.match(setCookie, /HttpOnly/i);
    const cookiePair = setCookie.split(';')[0];

    // Akses /api/auth/me hanya memakai HttpOnly cookie (tanpa Bearer header)
    const me = await fetchJson(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.email, 'mhsb@example.com');

    // Update profil (nama + NIM)
    const upd = await fetchJson(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({ nama: 'Mahasiswa Uji B Baru', nim: '11241099' }),
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.user.nama, 'Mahasiswa Uji B Baru');
    assert.equal(upd.json.user.nim, '11241099');

    // Ganti password -> token lama dicabut, token baru diterbitkan
    const oldToken = loginRes.json.token;
    const chPass = await fetchJson(`${baseUrl}/api/auth/password`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${oldToken}`,
      },
      body: JSON.stringify({
        current_password: 'password123',
        new_password: 'newpassword123',
      }),
    });
    assert.equal(chPass.status, 200);
    assert.ok(chPass.json.token);

    // Token lama harus ditolak (401)
    const oldUsed = await fetchJson(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    assert.equal(oldUsed.status, 401);

    // Logout server-side mencabut token baru
    const newToken = chPass.json.token;
    const out = await fetchJson(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${newToken}` },
    });
    assert.equal(out.status, 200);

    const afterLogout = await fetchJson(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${newToken}` },
    });
    assert.equal(afterLogout.status, 401);
  });

  it('Admin dapat menonaktifkan/mengaktifkan akun & mengubah peran (tidak bisa ke diri sendiri)', async () => {
    const users = await fetchJson(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const mhsB = users.json.data.find((u) => u.email === 'mhsb@example.com');
    const adminUser = users.json.data.find((u) => u.email === 'admin@example.com');

    // Admin tidak boleh menonaktifkan dirinya sendiri
    const selfDeact = await fetchJson(`${baseUrl}/api/admin/users/${adminUser.id}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Nonaktif' }),
    });
    assert.equal(selfDeact.status, 400);

    // Nonaktifkan Mahasiswa B -> tidak bisa login (403)
    const deact = await fetchJson(`${baseUrl}/api/admin/users/${mhsB.id}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Nonaktif' }),
    });
    assert.equal(deact.status, 200);
    assert.equal(deact.json.user.status, 'Nonaktif');

    const blockedLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mhsb@example.com', password: 'newpassword123' }),
    });
    assert.equal(blockedLogin.status, 403);

    // Aktifkan kembali & ubah peran
    const react = await fetchJson(`${baseUrl}/api/admin/users/${mhsB.id}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'Aktif' }),
    });
    assert.equal(react.status, 200);

    const promote = await fetchJson(`${baseUrl}/api/admin/users/${mhsB.id}/role`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ peran: 'Administrator' }),
    });
    assert.equal(promote.status, 200);
    assert.equal(promote.json.user.peran, 'Administrator');
  });

  it('Penghapusan hasil oleh pemilik membersihkan rekaman di SQLite', async () => {
    const del = await fetchJson(`${baseUrl}/api/results/${createdResultId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${mhsAToken}` },
    });
    assert.equal(del.status, 200);

    const afterDel = await fetchJson(`${baseUrl}/api/results/${createdResultId}`, {
      headers: { Authorization: `Bearer ${mhsAToken}` },
    });
    assert.equal(afterDel.status, 404);
  });
});

describe('Rate Limiting pada Endpoint Autentikasi', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-rl-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      AUTH_SECRET: 'rate-limit-test-secret',
      RATE_LIMIT_AUTH_MAX: '3',
      RATE_LIMIT_WINDOW_MS: '60000',
    });
    cleanup = instance.cleanup;
    const started = await startServer(instance.app);
    server = started.server;
    baseUrl = started.baseUrl;
  });

  after(async () => {
    if (server) await stopServer(server);
    if (cleanup) cleanup();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Mengembalikan HTTP 429 setelah batas percobaan login terlampaui', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await fetchJson(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'tidakada@example.com', password: 'wrongpassword' }),
      });
      assert.equal(res.status, 401);
    }

    const blocked = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tidakada@example.com', password: 'wrongpassword' }),
    });
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get('retry-after'));
  });
});
