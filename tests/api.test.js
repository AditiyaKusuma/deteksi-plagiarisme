'use strict';

process.env.NODE_ENV = 'test';
process.env.SKIP_DOTENV = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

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

describe('Langganan & Pembayaran Premium (Kuota, Transfer Manual, Midtrans Webhook & Sync)', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;
  let mockMidtransServer;
  let mockMidtransUrl;

  let mhsToken;
  let mhs2Token;
  let adminToken;
  let mhsId;

  const MIDTRANS_SERVER_KEY = 'SB-Mid-server-TESTKEY123456';
  const MIDTRANS_CLIENT_KEY = 'SB-Mid-client-TESTKEY123456';

  // PNG 1x1 pixel valid untuk uji unggah bukti transfer
  const VALID_PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  );

  function signMidtrans({ order_id, status_code, gross_amount }) {
    return crypto
      .createHash('sha512')
      .update(`${order_id}${status_code}${gross_amount}${MIDTRANS_SERVER_KEY}`)
      .digest('hex');
  }

  before(async () => {
    // Mock server lokal pengganti Midtrans Snap & Status API (100% offline untuk CI)
    mockMidtransServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.method === 'POST' && req.url === '/snap/v1/transactions') {
          const parsed = JSON.parse(body || '{}');
          const orderId = parsed.transaction_details?.order_id || 'INV-MOCK';
          res.end(JSON.stringify({
            token: `snap-tok-${orderId}`,
            redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/snap-tok-${orderId}`,
          }));
          return;
        }
        const statusMatch = req.url.match(/^\/v2\/([^/]+)\/status$/);
        if (req.method === 'GET' && statusMatch) {
          const orderId = decodeURIComponent(statusMatch[1]);
          res.end(JSON.stringify({
            status_code: '200',
            order_id: orderId,
            gross_amount: '100000.00',
            transaction_status: 'settlement',
            payment_type: 'qris',
            transaction_id: `tx-mid-${orderId}`,
          }));
          return;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ status_code: '404', status_message: 'Not found' }));
      });
    });
    await new Promise((resolve) => mockMidtransServer.listen(0, '127.0.0.1', resolve));
    mockMidtransUrl = `http://127.0.0.1:${mockMidtransServer.address().port}`;

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-pay-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'payment-test-secret',
      RATE_LIMIT_DISABLED: 'true',
      FREE_QUOTA_PER_MONTH: '3',
      FREE_MAX_FILE_MB: '50',
      PREMIUM_MAX_FILE_MB: '100',
      MIDTRANS_IS_PRODUCTION: 'false',
      MIDTRANS_SERVER_KEY,
      MIDTRANS_CLIENT_KEY,
      MIDTRANS_SNAP_URL: mockMidtransUrl,
      MIDTRANS_API_URL: mockMidtransUrl,
    });
    cleanup = instance.cleanup;
    const started = await startServer(instance.app);
    server = started.server;
    baseUrl = started.baseUrl;

    // Daftar & masuk akun uji
    await fetchJson(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: 'Mahasiswa Bayar 1',
        email: 'bayar1@example.com',
        password: 'password123',
        nim: '11242001',
      }),
    });
    await fetchJson(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: 'Mahasiswa Bayar 2',
        email: 'bayar2@example.com',
        password: 'password123',
        nim: '11242002',
      }),
    });

    const login1 = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bayar1@example.com', password: 'password123' }),
    });
    mhsToken = login1.json.token;
    mhsId = login1.json.user.id;

    const login2 = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bayar2@example.com', password: 'password123' }),
    });
    mhs2Token = login2.json.token;

    const loginAdmin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'admin123', peran: 'Administrator' }),
    });
    adminToken = loginAdmin.json.token;
  });

  after(async () => {
    if (server) await stopServer(server);
    if (mockMidtransServer) await stopServer(mockMidtransServer);
    if (cleanup) cleanup();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/plans mengembalikan 3 paket sesuai ketentuan (Gratis 50 MB, Premium 100 MB)', async () => {
    const res = await fetchJson(`${baseUrl}/api/plans`);
    assert.equal(res.status, 200);
    assert.equal(res.json.plans.length, 3);
    const free = res.json.plans.find((p) => p.kode === 'free');
    const monthly = res.json.plans.find((p) => p.kode === 'premium_bulanan');
    const semester = res.json.plans.find((p) => p.kode === 'premium_semester');

    assert.equal(free.kuota_bulanan, 3);
    assert.equal(free.maks_ukuran_mb, 50);
    assert.equal(monthly.harga, 25000);
    assert.equal(monthly.durasi_hari, 30);
    assert.equal(monthly.maks_ukuran_mb, 100);
    assert.equal(semester.harga, 100000);
    assert.equal(semester.durasi_hari, 180);
    assert.equal(semester.maks_ukuran_mb, 100);
    assert.equal(res.json.payment_config.midtrans_aktif, true);
    assert.equal(res.json.payment_config.manual_aktif, true);
  });

  it('Batas kuota akun Gratis 3x/bulan (tidak bisa diakali dengan menghapus riwayat)', async () => {
    const pdfBuf = buatPdfMinimal(
      'Proposal Tugas Akhir Pengujian Kuota Bulanan Deteksi Plagiarisme Berbasis Kecerdasan Buatan Tahun 2026.',
    );

    const hasilIds = [];
    for (let i = 1; i <= 3; i += 1) {
      const form = new FormData();
      form.append('judul', `Dokumen Uji Kuota Ke-${i}`);
      form.append('jenis_dokumen', 'proposal');
      form.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), `uji-${i}.pdf`);
      const up = await fetchJson(`${baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${mhsToken}` },
        body: form,
      });
      assert.equal(up.status, 201);
      hasilIds.push(up.json.id);
    }

    // Hapus salah satu riwayat -> kuota bulan ini tetap terpakai 3/3
    const del = await fetchJson(`${baseUrl}/api/results/${hasilIds[0]}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${mhsToken}` },
    });
    assert.equal(del.status, 200);

    // Pemeriksaan ke-4 harus ditolak dengan HTTP 402 QUOTA_EXCEEDED
    const form4 = new FormData();
    form4.append('judul', 'Dokumen Uji Kuota Ke-4 Harus Ditolak');
    form4.append('jenis_dokumen', 'proposal');
    form4.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'uji-4.pdf');
    const blocked = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhsToken}` },
      body: form4,
    });
    assert.equal(blocked.status, 402);
    assert.equal(blocked.json.detail.code, 'QUOTA_EXCEEDED');
  });

  it('Alur Transfer Manual: checkout -> tolak bukti palsu -> unggah bukti PNG -> verifikasi Admin -> Premium aktif', async () => {
    const co = await fetchJson(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mhsToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ paket_kode: 'premium_bulanan', metode: 'manual' }),
    });
    assert.equal(co.status, 201);
    const txId = co.json.transaction.id;
    assert.equal(co.json.transaction.nominal, 25000);
    assert.equal(co.json.transaction.status, 'pending');

    // Bukti palsu (magic bytes tidak cocok) -> 400
    const badForm = new FormData();
    badForm.append('file', new Blob([Buffer.from('bukan gambar png')], { type: 'image/png' }), 'palsu.png');
    const badProof = await fetchJson(`${baseUrl}/api/payments/${txId}/proof`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhsToken}` },
      body: badForm,
    });
    assert.equal(badProof.status, 400);

    // Bukti PNG valid -> waiting_verification
    const okForm = new FormData();
    okForm.append('file', new Blob([VALID_PNG], { type: 'image/png' }), 'bukti-bca.png');
    okForm.append('catatan', 'Transfer BCA Rp25.000');
    const okProof = await fetchJson(`${baseUrl}/api/payments/${txId}/proof`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhsToken}` },
      body: okForm,
    });
    assert.equal(okProof.status, 200);
    assert.equal(okProof.json.transaction.status, 'waiting_verification');

    // Proteksi IDOR bukti pembayaran: user lain ditolak (403), Admin diizinkan (200)
    const otherProof = await fetch(`${baseUrl}/api/payments/${txId}/proof`, {
      headers: { Authorization: `Bearer ${mhs2Token}` },
    });
    assert.equal(otherProof.status, 403);

    const adminProof = await fetch(`${baseUrl}/api/payments/${txId}/proof`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminProof.status, 200);

    // Admin menyetujui transaksi -> akun langsung jadi Premium
    const verify = await fetchJson(`${baseUrl}/api/admin/payments/${txId}/verify`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ aksi: 'approve', catatan: 'Mutasi BCA cocok' }),
    });
    assert.equal(verify.status, 200);
    assert.equal(verify.json.transaction.status, 'paid');
    assert.equal(verify.json.user.is_premium, true);

    // Status langganan kini unlimited & batas 100 MB
    const sub = await fetchJson(`${baseUrl}/api/subscription/me`, {
      headers: { Authorization: `Bearer ${mhsToken}` },
    });
    assert.equal(sub.status, 200);
    assert.equal(sub.json.subscription.is_premium, true);
    assert.equal(sub.json.subscription.unlimited, true);
    assert.equal(sub.json.subscription.maks_ukuran_mb, 100);

    // Pemeriksaan ke-4 sekarang BERHASIL (201)
    const pdfBuf = buatPdfMinimal(
      'Proposal Tugas Akhir Setelah Upgrade Ke Akun Premium Deteksi Plagiarisme Berbasis AI Tahun 2026.',
    );
    const form4 = new FormData();
    form4.append('judul', 'Dokumen Uji Setelah Upgrade Premium');
    form4.append('jenis_dokumen', 'proposal');
    form4.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'uji-premium.pdf');
    const up4 = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhsToken}` },
      body: form4,
    });
    assert.equal(up4.status, 201);
  });

  it('Alur Midtrans: checkout Snap -> webhook signature salah ditolak -> webhook valid idempotent & sync', async () => {
    const co = await fetchJson(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mhs2Token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ paket_kode: 'premium_bulanan', metode: 'midtrans' }),
    });
    assert.equal(co.status, 201);
    const tx = co.json.transaction;
    assert.ok(tx.snap_token.startsWith('snap-tok-'));
    assert.ok(tx.payment_url);

    // Signature salah harus ditolak (401)
    const badWh = await fetchJson(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: tx.id,
        status_code: '200',
        gross_amount: '25000.00',
        transaction_status: 'settlement',
        signature_key: 'signature-palsu',
      }),
    });
    assert.equal(badWh.status, 401);

    // Webhook valid -> status jadi paid & akun Mahasiswa 2 aktif Premium
    const payload = {
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'settlement',
      payment_type: 'qris',
      transaction_id: 'midtrans-tx-001',
    };
    payload.signature_key = signMidtrans(payload);

    const okWh = await fetchJson(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(okWh.status, 200);
    assert.equal(okWh.json.transaction_status, 'paid');

    const sub1 = await fetchJson(`${baseUrl}/api/subscription/me`, {
      headers: { Authorization: `Bearer ${mhs2Token}` },
    });
    assert.equal(sub1.json.subscription.is_premium, true);
    const expiry1 = sub1.json.subscription.premium_berakhir;

    // Webhook duplikat harus idempotent (tidak menggandakan masa aktif)
    const dupWh = await fetchJson(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(dupWh.status, 200);

    const sub2 = await fetchJson(`${baseUrl}/api/subscription/me`, {
      headers: { Authorization: `Bearer ${mhs2Token}` },
    });
    assert.equal(sub2.json.subscription.premium_berakhir, expiry1);

    // Uji sync status langsung ke Midtrans API untuk paket semester (Rp100.000)
    const coSem = await fetchJson(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mhs2Token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ paket_kode: 'premium_semester', metode: 'midtrans' }),
    });
    assert.equal(coSem.status, 201);

    const synced = await fetchJson(`${baseUrl}/api/payments/${coSem.json.transaction.id}/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhs2Token}` },
    });
    assert.equal(synced.status, 200);
    assert.equal(synced.json.transaction.status, 'paid');

    // Ringkasan admin /api/admin/payments menghitung total pendapatan akurat (25k + 25k + 100k = 150k)
    const adminPay = await fetchJson(`${baseUrl}/api/admin/payments`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminPay.status, 200);
    assert.equal(adminPay.json.ringkasan.lunas, 3);
    assert.equal(adminPay.json.ringkasan.total_pendapatan, 150000);
    assert.equal(adminPay.json.ringkasan.pengguna_premium, 2);

    // Admin dapat menurunkan langganan pengguna secara manual ke Gratis
    const downgrade = await fetchJson(`${baseUrl}/api/admin/users/${mhsId}/subscription`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ paket: 'Gratis' }),
    });
    assert.equal(downgrade.status, 200);
    assert.equal(downgrade.json.user.is_premium, false);
  });
});


describe('Deteksi Kemiripan Antar-Dokumen (Korpus Internal Hybrid)', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;
  let tokenA;
  let tokenB;
  let tokenC;

  const teksProposalSama = 'Bab I Pendahuluan penelitian ini mengembangkan sistem deteksi plagiarisme proposal tugas akhir berbasis kecerdasan buatan dan perbandingan korpus dokumen lokal di lingkungan perguruan tinggi.';
  const teksProposalBerbeda = 'Bab III Metodologi eksperimen robotika otonom memanfaatkan sensor lidar untuk pemetaan ruang gudang logistik serta algoritma navigasi jalur terpendek berbasis graf dinamis.';

  async function unggahPdf(token, judul, isiTeks, namaBerkas = 'dokumen.pdf') {
    const form = new FormData();
    form.append('judul', judul);
    form.append('jenis_dokumen', 'Proposal Tugas Akhir');
    form.append('file', new Blob([buatPdfMinimal(isiTeks)], { type: 'application/pdf' }), namaBerkas);
    return fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-corpus-test-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'test-corpus-secret-key',
      RATE_LIMIT_DISABLED: 'true',
      FREE_QUOTA_PER_MONTH: '10',
    });
    cleanup = instance.cleanup;
    const started = await startServer(instance.app);
    server = started.server;
    baseUrl = started.baseUrl;

    for (const [nama, nim, email] of [
      ['Mahasiswa Pertama', '11243001', 'korpusA@example.com'],
      ['Mahasiswa Kedua', '11243002', 'korpusB@example.com'],
      ['Mahasiswa Ketiga', '11243003', 'korpusC@example.com'],
    ]) {
      const reg = await fetchJson(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama, nim, email, password: 'password123' }),
      });
      assert.equal(reg.status, 201);
      const login = await fetchJson(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123' }),
      });
      assert.equal(login.status, 200);
      if (email === 'korpusA@example.com') tokenA = login.json.token;
      else if (email === 'korpusB@example.com') tokenB = login.json.token;
      else tokenC = login.json.token;
    }
  });

  after(async () => {
    if (server) await stopServer(server);
    if (cleanup) cleanup();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Dokumen sama dari pengguna berbeda menaikkan skor menjadi Tinggi, sedangkan revisi sendiri tidak menaikkan skor', async () => {
    // 1. Mahasiswa A mengunggah dokumen pertama kali (korpus masih kosong)
    const upA1 = await unggahPdf(tokenA, 'Proposal Deteksi Plagiarisme Asli', teksProposalSama, 'asli-a.pdf');
    assert.equal(upA1.status, 201);
    assert.equal(upA1.json.corpus_similarity.skor_korpus, 0);
    assert.equal(upA1.json.corpus_similarity.dinaikkan_oleh_korpus, false);
    const skorDasarA = upA1.json.overall_similarity_score;
    const idDokA1 = upA1.json.id;

    // 2. Mahasiswa A mengunggah revisi teks yang sama -> terdeteksi sebagai revisi_sendiri, TIDAK menaikkan skor plagiarisme
    const upA2 = await unggahPdf(tokenA, 'Proposal Deteksi Plagiarisme Revisi', teksProposalSama, 'revisi-a.pdf');
    assert.equal(upA2.status, 201);
    assert.equal(upA2.json.corpus_similarity.skor_korpus, 0);
    assert.equal(upA2.json.corpus_similarity.skor_revisi_sendiri, 100);
    assert.equal(upA2.json.corpus_similarity.revisi_sendiri.length, 1);
    assert.equal(upA2.json.corpus_similarity.dinaikkan_oleh_korpus, false);
    assert.equal(upA2.json.overall_similarity_score, skorDasarA);
    const idDokA2 = upA2.json.id;

    // 3. Mahasiswa B mengunggah dokumen yang sama persis -> skor korpus melonjak ke 100% & klasifikasi Tinggi
    const upB = await unggahPdf(tokenB, 'Proposal Salinan Mahasiswa B', teksProposalSama, 'salinan-b.pdf');
    assert.equal(upB.status, 201);
    assert.equal(upB.json.corpus_similarity.skor_korpus, 100);
    assert.equal(upB.json.corpus_similarity.dinaikkan_oleh_korpus, true);
    assert.equal(upB.json.overall_similarity_score, 100);
    assert.equal(upB.json.classification_level, 'Tinggi');
    assert.ok(upB.json.corpus_similarity.dokumen_cocok.length >= 1);
    assert.ok(upB.json.analysis_engine.includes('Korpus Internal'));

    // Privasi: metadata dokumen cocok tidak membocorkan email/NIM Mahasiswa A
    const cocokPertama = upB.json.corpus_similarity.dokumen_cocok[0];
    assert.equal(cocokPertama.user_email, undefined);
    assert.equal(cocokPertama.nim, undefined);
    assert.equal(JSON.stringify(upB.json.corpus_similarity).includes('korpusA@example.com'), false);
    assert.equal(JSON.stringify(upB.json.corpus_similarity).includes('11243001'), false);

    // Pastikan hasil tersimpan utuh di SQLite saat dibuka lewat GET /api/results/:id
    const detailB = await fetchJson(`${baseUrl}/api/results/${upB.json.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(detailB.status, 200);
    assert.equal(detailB.json.overall_similarity_score, 100);
    assert.equal(detailB.json.corpus_similarity.skor_korpus, 100);

    // 4. Mahasiswa B mengunggah dokumen dengan topik berbeda -> skor korpus 0%
    const upBBeda = await unggahPdf(tokenB, 'Proposal Robotika Lidar Mandiri', teksProposalBerbeda, 'unik-b.pdf');
    assert.equal(upBBeda.status, 201);
    assert.equal(upBBeda.json.corpus_similarity.skor_korpus, 0);
    assert.equal(upBBeda.json.corpus_similarity.dokumen_cocok.length, 0);

    // 5. Hapus seluruh dokumen yang berisi teksProposalSama -> Mahasiswa C tidak lagi kena deteksi korpus
    await fetchJson(`${baseUrl}/api/results/${idDokA1}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    await fetchJson(`${baseUrl}/api/results/${idDokA2}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    await fetchJson(`${baseUrl}/api/results/${upB.json.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });

    const upC = await unggahPdf(tokenC, 'Proposal Setelah Korpus Dihapus', teksProposalSama, 'baru-c.pdf');
    assert.equal(upC.status, 201);
    assert.equal(upC.json.corpus_similarity.skor_korpus, 0);
  });
});

describe('Google Auth, Lupa Password via Google, & Pemisahan Login Admin', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;

  const mockGoogleTokens = {
    'token-google-baru': {
      googleId: 'google-sub-1001',
      email: 'mahasiswa.google@gmail.com',
      nama: 'Budi Google',
      avatarUrl: 'https://lh3.googleusercontent.com/a/budi',
      emailVerified: true,
    },
    'token-google-manual': {
      googleId: 'google-sub-1002',
      email: 'manual.user@gmail.com',
      nama: 'Manual User',
      avatarUrl: 'https://lh3.googleusercontent.com/a/manual',
      emailVerified: true,
    },
    'token-google-admin': {
      googleId: 'google-sub-admin',
      email: 'admin@example.com',
      nama: 'Administrator Sistem',
      avatarUrl: null,
      emailVerified: true,
    },
    'token-google-unknown': {
      googleId: 'google-sub-9999',
      email: 'belum.terdaftar@gmail.com',
      nama: 'Belum Terdaftar',
      avatarUrl: null,
      emailVerified: true,
    },
  };

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-google-test-'));
    const instance = createApp(
      {
        DATA_DIR: tmpDir,
        LLM_FALLBACK_SIMULASI: 'true',
        AUTH_SECRET: 'google-auth-test-secret-key',
        GOOGLE_CLIENT_ID: '123456-test.apps.googleusercontent.com',
        RATE_LIMIT_DISABLED: 'true',
      },
      {
        googleVerifier: async (token) => mockGoogleTokens[token] || null,
      },
    );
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

  it('GET /api/auth/providers mengembalikan konfigurasi Google client_id', async () => {
    const res = await fetchJson(`${baseUrl}/api/auth/providers`);
    assert.equal(res.status, 200);
    assert.equal(res.json.google.enabled, true);
    assert.equal(res.json.google.client_id, '123456-test.apps.googleusercontent.com');
  });

  it('Registrasi instan & login ulang dengan Google, serta buat password manual di profil', async () => {
    // 1. Registrasi & masuk pertama kali lewat Google (201)
    const reg = await fetchJson(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'token-google-baru' }),
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.is_new_user, true);
    assert.equal(reg.json.user.email, 'mahasiswa.google@gmail.com');
    assert.equal(reg.json.user.peran, 'Mahasiswa');
    assert.equal(reg.json.user.google_linked, true);
    assert.equal(reg.json.user.has_password, false);
    assert.ok(reg.json.token);

    // 2. Login manual sebelum punya password -> 401 dengan pesan informatif
    const manualFail = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mahasiswa.google@gmail.com', password: 'password123', peran: 'Mahasiswa' }),
    });
    assert.equal(manualFail.status, 401);
    assert.match(manualFail.json.message, /Google/i);

    // 3. Buat password manual lewat PATCH /api/auth/password tanpa current_password
    const setPass = await fetchJson(`${baseUrl}/api/auth/password`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg.json.token}`,
      },
      body: JSON.stringify({ new_password: 'passwordBaru123' }),
    });
    assert.equal(setPass.status, 200);
    assert.equal(setPass.json.user.has_password, true);

    // 4. Login ulang dengan Google -> 200 (bukan user baru)
    const relogin = await fetchJson(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'token-google-baru' }),
    });
    assert.equal(relogin.status, 200);
    assert.equal(relogin.json.is_new_user, false);

    // 5. Login manual sekarang berhasil
    const manualOk = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'mahasiswa.google@gmail.com', password: 'passwordBaru123', peran: 'Mahasiswa' }),
    });
    assert.equal(manualOk.status, 200);
  });

  it('Lupa password via verifikasi Google: sukses reset, tolak replay & tolak reset token sebagai Bearer', async () => {
    // Daftar akun manual terlebih dahulu dengan email Gmail
    const regManual = await fetchJson(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: 'Manual User',
        email: 'manual.user@gmail.com',
        password: 'passwordLama123',
      }),
    });
    assert.equal(regManual.status, 201);

    // Email belum terdaftar -> 404
    const notFound = await fetchJson(`${baseUrl}/api/auth/forgot-password/google-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'token-google-unknown' }),
    });
    assert.equal(notFound.status, 404);

    // Verifikasi Google untuk akun yang sudah ada -> 200 + reset_token
    const verified = await fetchJson(`${baseUrl}/api/auth/forgot-password/google-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'token-google-manual' }),
    });
    assert.equal(verified.status, 200);
    assert.ok(verified.json.reset_token);
    assert.equal(verified.json.user.email, 'manual.user@gmail.com');

    // Reset token TIDAK boleh bisa dipakai untuk mengakses endpoint terproteksi /api/auth/me
    const misuse = await fetchJson(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${verified.json.reset_token}` },
    });
    assert.equal(misuse.status, 401);

    // Reset password sukses
    const resetOk = await fetchJson(`${baseUrl}/api/auth/forgot-password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reset_token: verified.json.reset_token,
        new_password: 'passwordResetBaru99',
      }),
    });
    assert.equal(resetOk.status, 200);
    assert.equal(resetOk.json.email, 'manual.user@gmail.com');

    // Replay reset token yang sama -> 401
    const replay = await fetchJson(`${baseUrl}/api/auth/forgot-password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reset_token: verified.json.reset_token,
        new_password: 'passwordLain99',
      }),
    });
    assert.equal(replay.status, 401);

    // Password lama sudah ditolak, password baru berhasil
    const oldLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'manual.user@gmail.com', password: 'passwordLama123', peran: 'Mahasiswa' }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'manual.user@gmail.com', password: 'passwordResetBaru99', peran: 'Mahasiswa' }),
    });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.json.user.google_linked, true);
  });

  it('Pemisahan admin: Administrator ditolak login di halaman Mahasiswa, Google login, dan lupa password Google', async () => {
    const adminOnUserLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'admin123', peran: 'Mahasiswa' }),
    });
    assert.equal(adminOnUserLogin.status, 403);

    const adminOnGoogle = await fetchJson(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'token-google-admin' }),
    });
    assert.equal(adminOnGoogle.status, 403);

    const adminOnForgot = await fetchJson(`${baseUrl}/api/auth/forgot-password/google-verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'token-google-admin' }),
    });
    assert.equal(adminOnForgot.status, 403);

    // Token Google tidak valid -> 401
    const invalidToken = await fetchJson(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'token-palsu' }),
    });
    assert.equal(invalidToken.status, 401);
  });
});
