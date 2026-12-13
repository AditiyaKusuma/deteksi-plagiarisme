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
  const baris = String(teks).split(/\r?\n/);
  const perintahBaris = baris.map((line, idx) => {
    const escaped = line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    return idx === 0 ? `(${escaped}) Tj` : `0 -16 Td\n(${escaped}) Tj`;
  }).join('\n');
  const stream = `BT\n/F1 10 Tf\n40 740 Td\n${perintahBaris}\nET\n`;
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
  let json;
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
    assert.equal(up.json.overall_similarity_score, 0);
    assert.equal(up.json.classification_level, 'Rendah');
    assert.deepEqual(up.json.flagged_passages, []);
    createdResultId = up.json.id;

    // Filter /api/history untuk non-admin (bug fix: q dan klasifikasi harus bekerja!)
    const histMatch = await fetchJson(`${baseUrl}/api/history?klasifikasi=Rendah&q=Akademik`, {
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

    // Akun lain di IP yang sama tidak ikut terblokir, dan login sukses tidak menguras kuota brute-force
    for (let i = 0; i < 5; i += 1) {
      const okLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123', peran: 'Mahasiswa' }),
      });
      assert.equal(okLogin.status, 200);
    }
  });
});

describe('Langganan & Pembayaran Premium (Kuota, Transfer Manual, Midtrans Webhook & Sync)', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;
  let dbRef;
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
    dbRef = instance.db;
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

  it('Transaksi pending yang melewati kadaluarsa_pada otomatis menjadi expired di seluruh endpoint pembayaran & admin', async () => {
    const lampau = new Date(Date.now() - 2 * 3600 * 1000).toISOString();

    // Buat 2 transaksi overdue: satu untuk uji GET /api/payments/history & detail, satu lagi untuk upload/verify
    const txOverdueA = dbRef.createTransaction({
      id: 'INV-20261206-APIEXP01',
      user_id: mhsId,
      paket_kode: 'premium_bulanan',
      paket_nama: 'Premium Bulanan',
      nominal: 25000,
      durasi_hari: 30,
      metode: 'manual',
      status: 'pending',
      kadaluarsa_pada: lampau,
      created_at: lampau,
      updated_at: lampau,
    });
    const txOverdueB = dbRef.createTransaction({
      id: 'INV-20261206-APIEXP02',
      user_id: mhsId,
      paket_kode: 'premium_semester',
      paket_nama: 'Premium Semester',
      nominal: 100000,
      durasi_hari: 180,
      metode: 'manual',
      status: 'pending',
      kadaluarsa_pada: lampau,
      created_at: lampau,
      updated_at: lampau,
    });

    // 1. GET /api/payments/:id otomatis menandai expired
    const detailA = await fetchJson(`${baseUrl}/api/payments/${txOverdueA.id}`, {
      headers: { Authorization: `Bearer ${mhsToken}` },
    });
    assert.equal(detailA.status, 200);
    assert.equal(detailA.json.transaction.status, 'expired');

    // 2. POST /api/payments/:id/proof pada transaksi overdue otomatis menandai expired & menolak HTTP 400
    const proofForm = new FormData();
    proofForm.append('file', new Blob([VALID_PNG], { type: 'image/png' }), 'terlambat.png');
    const upProof = await fetchJson(`${baseUrl}/api/payments/${txOverdueB.id}/proof`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${mhsToken}` },
      body: proofForm,
    });
    assert.equal(upProof.status, 400);
    assert.equal(upProof.json.detail.code, 'TRANSACTION_EXPIRED');

    // 3. PATCH /api/admin/payments/:id/verify (approve) pada transaksi expired ditolak HTTP 400
    const verifyExpired = await fetchJson(`${baseUrl}/api/admin/payments/${txOverdueB.id}/verify`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ aksi: 'approve' }),
    });
    assert.equal(verifyExpired.status, 400);
    assert.equal(verifyExpired.json.detail.code, 'TRANSACTION_EXPIRED');

    // 4. GET /api/payments/history dan GET /api/admin/payments melaporkan status expired secara akurat
    const userHist = await fetchJson(`${baseUrl}/api/payments/history`, {
      headers: { Authorization: `Bearer ${mhsToken}` },
    });
    assert.equal(userHist.status, 200);
    assert.equal(userHist.json.data.find((t) => t.id === txOverdueA.id).status, 'expired');
    assert.equal(userHist.json.data.find((t) => t.id === txOverdueB.id).status, 'expired');

    const adminPay = await fetchJson(`${baseUrl}/api/admin/payments?status=expired`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminPay.status, 200);
    assert.ok(adminPay.json.total >= 2);
    assert.ok(adminPay.json.ringkasan.expired >= 2);

    // 5. Checkout baru untuk premium_bulanan berhasil karena invoice lama sudah expired
    const freshCo = await fetchJson(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mhsToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ paket_kode: 'premium_bulanan', metode: 'manual' }),
    });
    assert.equal(freshCo.status, 201);
    assert.equal(freshCo.json.transaction.status, 'pending');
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

describe('Pemisahan Login Admin & Mahasiswa', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-role-sep-test-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'role-separation-test-secret-key',
      RATE_LIMIT_DISABLED: 'true',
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

  it('Administrator ditolak masuk lewat halaman Mahasiswa dan Mahasiswa ditolak lewat halaman Admin', async () => {
    const adminOnUserLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'admin123', peran: 'Mahasiswa' }),
    });
    assert.equal(adminOnUserLogin.status, 403);

    const userOnAdminLogin = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123', peran: 'Administrator' }),
    });
    assert.equal(userOnAdminLogin.status, 403);
  });
});

describe('Peningkatan Analisis Akademik (Struktur Proposal vs Laporan, Pengecualian, Parafrase & Referensi Eksternal)', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;
  let mockCrossrefServer;
  let mockCrossrefMode = 'ok';
  let tokenA;
  let tokenB;

  before(async () => {
    mockCrossrefServer = http.createServer((req, res) => {
      if (mockCrossrefMode === 'error') {
        res.statusCode = 503;
        res.end('Service Unavailable');
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        message: {
          items: [
            {
              DOI: '10.1234/ta-plagiarisme-2025',
              title: ['Sistem Deteksi Plagiarisme Proposal Tugas Akhir Berbasis Kecerdasan Buatan'],
              author: [{ given: 'Rudi', family: 'Hartono' }],
              issued: { 'date-parts': [[2025]] },
              'container-title': ['Jurnal Rekayasa Perangkat Lunak'],
              URL: 'https://doi.org/10.1234/ta-plagiarisme-2025',
            },
          ],
        },
      }));
    });
    await new Promise((resolve) => mockCrossrefServer.listen(0, '127.0.0.1', resolve));
    const mockCrossrefUrl = `http://127.0.0.1:${mockCrossrefServer.address().port}/works`;

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-acad-test-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'academic-enhancements-test-secret',
      RATE_LIMIT_DISABLED: 'true',
      FREE_QUOTA_PER_MONTH: '20',
      EXTERNAL_REF_CHECK_ENABLED: 'true',
      EXTERNAL_REF_PROVIDER: 'crossref',
      EXTERNAL_REF_TIMEOUT_MS: '2000',
      EXTERNAL_REF_CROSSREF_URL: mockCrossrefUrl,
    });
    cleanup = instance.cleanup;
    const started = await startServer(instance.app);
    server = started.server;
    baseUrl = started.baseUrl;

    for (const [nama, nim, email] of [
      ['Mahasiswa Akademik A', '11244001', 'acadA@example.com'],
      ['Mahasiswa Akademik B', '11244002', 'acadB@example.com'],
    ]) {
      await fetchJson(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama, nim, email, password: 'password123' }),
      });
      const login = await fetchJson(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123' }),
      });
      if (email === 'acadA@example.com') tokenA = login.json.token;
      else tokenB = login.json.token;
    }
  });

  after(async () => {
    if (server) await stopServer(server);
    if (mockCrossrefServer) await stopServer(mockCrossrefServer);
    if (cleanup) cleanup();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Membedakan struktur Proposal (5 bagian) vs Laporan Tugas Akhir (8 bagian) serta melampirkan referensi eksternal Crossref', async () => {
    const teks = 'Sistem deteksi plagiarisme proposal tugas akhir berbasis kecerdasan buatan ini dirancang untuk menguji keaslian dokumen ilmiah mahasiswa.';

    const formProp = new FormData();
    formProp.append('judul', 'Sistem Deteksi Plagiarisme Proposal Tugas Akhir');
    formProp.append('jenis_dokumen', 'proposal');
    formProp.append('file', new Blob([buatPdfMinimal(teks)], { type: 'application/pdf' }), 'proposal.pdf');

    const upProp = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: formProp,
    });
    assert.equal(upProp.status, 201);
    assert.equal(Object.keys(upProp.json.structure_analysis).length, 5);
    assert.ok('Daftar Pustaka' in upProp.json.structure_analysis);
    assert.equal('Bab IV Hasil dan Pembahasan' in upProp.json.structure_analysis, false);
    assert.equal(upProp.json.external_references.status, 'berhasil');
    assert.equal(upProp.json.external_references.referensi.length, 1);
    assert.equal(upProp.json.external_references.referensi[0].doi, '10.1234/ta-plagiarisme-2025');

    // Tersimpan di SQLite saat diambil ulang via GET /api/results/:id
    const detailProp = await fetchJson(`${baseUrl}/api/results/${upProp.json.id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(detailProp.status, 200);
    assert.equal(detailProp.json.external_references.referensi.length, 1);

    // Upload jenis Laporan Tugas Akhir -> 8 bagian struktur
    const formLap = new FormData();
    formLap.append('judul', 'Laporan Akhir Implementasi Sistem Monitoring Kampus');
    formLap.append('jenis_dokumen', 'laporan');
    formLap.append('file', new Blob([buatPdfMinimal(
      'Laporan tugas akhir ini menguraikan hasil pengujian sistem monitoring jaringan komputer pada gedung perkuliahan utama.',
    )], { type: 'application/pdf' }), 'laporan.pdf');

    const upLap = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: formLap,
    });
    assert.equal(upLap.status, 201);
    assert.equal(Object.keys(upLap.json.structure_analysis).length, 8);
    assert.ok('Abstrak' in upLap.json.structure_analysis);
    assert.ok('Bab IV Hasil dan Pembahasan' in upLap.json.structure_analysis);
    assert.ok('Bab V Kesimpulan dan Saran' in upLap.json.structure_analysis);
    assert.ok('Daftar Pustaka' in upLap.json.structure_analysis);
  });

  it('Opsi pengecualian Daftar Pustaka & kutipan langsung, deteksi parafrase korpus, dan ketahanan non-blocking saat Crossref error', async () => {
    // 1. Mahasiswa A mengunggah dokumen sumber dengan kutipan langsung & daftar pustaka
    const kutipan = '"Kecerdasan buatan adalah bidang ilmu komputer yang membangun sistem pemecahan masalah kompleks secara otomatis."';
    const daftarPustaka = [
      'Daftar Pustaka',
      'Russell, S., & Norvig, P. (2021). Artificial Intelligence: A Modern Approach. Pearson Education.',
      'Goodfellow, I., Bengio, Y., & Courville, A. (2016). Deep Learning. MIT Press.',
    ].join('\n');
    const teksA = [
      'Penelitian ini mengembangkan sistem keamanan jaringan lokal kampus.',
      kutipan,
      daftarPustaka,
    ].join('\n');

    const formA = new FormData();
    formA.append('judul', 'Keamanan Jaringan Kampus Modern');
    formA.append('jenis_dokumen', 'proposal');
    formA.append('file', new Blob([buatPdfMinimal(teksA)], { type: 'application/pdf' }), 'sumber-a.pdf');
    assert.equal((await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: formA,
    })).status, 201);

    // 2. Mahasiswa B mengunggah dokumen berbeda tetapi berbagi kutipan & daftar pustaka yang sama
    const teksB = [
      'Kajian ini merancang sensor kelembaban tanah otomatis pertanian.',
      kutipan,
      daftarPustaka,
    ].join('\n');

    // 2a. Dengan filter pengecualian AKTIF -> skor korpus = 0% (bebas false positive)
    const formBFilterOn = new FormData();
    formBFilterOn.append('judul', 'Sensor Kelembaban Tanah Otomatis');
    formBFilterOn.append('jenis_dokumen', 'proposal');
    formBFilterOn.append('abaikan_daftar_pustaka', 'true');
    formBFilterOn.append('abaikan_kutipan', 'true');
    formBFilterOn.append('file', new Blob([buatPdfMinimal(teksB)], { type: 'application/pdf' }), 'b-filter-on.pdf');

    const upBOn = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: formBFilterOn,
    });
    assert.equal(upBOn.status, 201);
    assert.equal(upBOn.json.corpus_similarity.skor_korpus, 0);
    assert.equal(upBOn.json.filter_pengecualian.abaikan_daftar_pustaka, true);
    assert.equal(upBOn.json.filter_pengecualian.abaikan_kutipan, true);
    assert.equal(upBOn.json.filter_pengecualian.daftar_pustaka_dipangkas, true);
    assert.equal(upBOn.json.filter_pengecualian.jumlah_kutipan_dihapus, 1);

    // 2b. Dengan filter pengecualian NONAKTIF -> skor korpus naik akibat kutipan + daftar pustaka
    mockCrossrefMode = 'error'; // Sekaligus uji non-blocking saat Crossref mengembalikan HTTP 503
    const formBFilterOff = new FormData();
    formBFilterOff.append('judul', 'Sensor Kelembaban Tanpa Filter');
    formBFilterOff.append('jenis_dokumen', 'proposal');
    formBFilterOff.append('abaikan_daftar_pustaka', 'false');
    formBFilterOff.append('abaikan_kutipan', 'false');
    formBFilterOff.append('file', new Blob([buatPdfMinimal(teksB)], { type: 'application/pdf' }), 'b-filter-off.pdf');

    const upBOff = await fetchJson(`${baseUrl}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: formBFilterOff,
    });
    assert.equal(upBOff.status, 201);
    assert.ok(upBOff.json.corpus_similarity.skor_korpus >= 30);
    assert.equal(upBOff.json.external_references.status, 'gagal_non_blocking');
    assert.deepEqual(upBOff.json.external_references.referensi, []);
  });
});

describe('Upload Asinkron (/api/upload/async & /api/jobs/:id), Server-Side Pagination & Status Storage /api/health', () => {
  let tmpDir;
  let server;
  let baseUrl;
  let cleanup;
  let tokenA;
  let tokenB;
  let adminToken;

  async function tungguJobSelesai(jobId, token, maxAttempt = 40) {
    for (let i = 0; i < maxAttempt; i += 1) {
      const res = await fetchJson(`${baseUrl}/api/jobs/${encodeURIComponent(jobId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      if (['completed', 'failed'].includes(res.json.job.status)) {
        return res.json.job;
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error(`Job ${jobId} tidak selesai dalam batas waktu pengujian.`);
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-async-test-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'async-job-test-secret',
      RATE_LIMIT_DISABLED: 'true',
      FREE_QUOTA_PER_MONTH: '10',
    });
    cleanup = instance.cleanup;
    const started = await startServer(instance.app);
    server = started.server;
    baseUrl = started.baseUrl;

    for (const [nama, nim, email] of [
      ['Mahasiswa Async A', '11245001', 'asyncA@example.com'],
      ['Mahasiswa Async B', '11245002', 'asyncB@example.com'],
    ]) {
      await fetchJson(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama, nim, email, password: 'password123' }),
      });
      const login = await fetchJson(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123' }),
      });
      if (email === 'asyncA@example.com') tokenA = login.json.token;
      else tokenB = login.json.token;
    }

    const loginAdm = await fetchJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.com', password: 'admin123', peran: 'Administrator' }),
    });
    adminToken = loginAdm.json.token;
  });

  after(async () => {
    if (server) await stopServer(server);
    if (cleanup) cleanup();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('GET /api/health dan GET /api/subscription/me melaporkan storage_persistent & async_upload_supported sesuai mode Vercel', async () => {
    const normalHealth = await fetchJson(`${baseUrl}/api/health`);
    assert.equal(normalHealth.status, 200);
    assert.equal(normalHealth.json.storage_persistent, true);
    assert.equal(normalHealth.json.async_upload_supported, true);
    assert.equal(normalHealth.json.storage_mode, 'persistent-disk');
    assert.equal(normalHealth.json.peringatan_penyimpanan, null);

    const normalSub = await fetchJson(`${baseUrl}/api/subscription/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(normalSub.status, 200);
    assert.equal(normalSub.json.async_upload_supported, true);
    assert.equal(normalSub.json.is_vercel, false);

    const vercelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-vercel-health-'));
    const vercelApp = createApp({
      VERCEL: '1',
      DATA_DIR: vercelDir,
      AUTH_SECRET: 'vercel-health-secret',
      RATE_LIMIT_DISABLED: 'true',
    });
    const startedV = await startServer(vercelApp.app);
    try {
      const vh = await fetchJson(`${startedV.baseUrl}/api/health`);
      assert.equal(vh.status, 200);
      assert.equal(vh.json.storage_persistent, false);
      assert.equal(vh.json.async_upload_supported, false);
      assert.equal(vh.json.storage_mode, 'ephemeral-tmp');
      assert.match(vh.json.peringatan_penyimpanan || '', /\/tmp|Vercel/i);

      const loginV = await fetchJson(`${startedV.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123' }),
      });
      assert.equal(loginV.status, 200);

      const subV = await fetchJson(`${startedV.baseUrl}/api/subscription/me`, {
        headers: { Authorization: `Bearer ${loginV.json.token}` },
      });
      assert.equal(subV.status, 200);
      assert.equal(subV.json.async_upload_supported, false);
      assert.equal(subV.json.is_vercel, true);
    } finally {
      await stopServer(startedV.server);
      vercelApp.cleanup();
      fs.rmSync(vercelDir, { recursive: true, force: true });
    }
  });

  it('Mode Vercel mengizinkan POST same-origin lintas alias/branch dan mempertahankan sesi akun seed antar instance', async () => {
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-vercel-a-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-vercel-b-'));
    const appA = createApp({
      VERCEL: '1',
      DATA_DIR: dirA,
      AUTH_SECRET: 'shared-vercel-secret',
      CORS_ORIGIN: 'http://localhost:5173',
      RATE_LIMIT_DISABLED: 'true',
    });
    const appB = createApp({
      VERCEL: '1',
      DATA_DIR: dirB,
      AUTH_SECRET: 'shared-vercel-secret',
      CORS_ORIGIN: 'http://localhost:5173',
      RATE_LIMIT_DISABLED: 'true',
    });
    const srvA = await startServer(appA.app);
    const srvB = await startServer(appB.app);
    try {
      // Same-origin POST via proxy headers (domain alias/branch Vercel) harus diizinkan
      const loginSameOrigin = await fetchJson(`${srvA.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://deteksi-plagiarisme-git-main.vercel.app',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'deteksi-plagiarisme-git-main.vercel.app',
        },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123', peran: 'Mahasiswa' }),
      });
      assert.equal(loginSameOrigin.status, 200);
      assert.equal(loginSameOrigin.json.user.id, 'USR-DEMO0001');

      // Cross-origin tidak dikenal tetap ditolak 403
      const crossBlocked = await fetchJson(`${srvA.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil-domain.example',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'deteksi-plagiarisme.vercel.app',
        },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123' }),
      });
      assert.equal(crossBlocked.status, 403);

      // Token dari instance A tetap sah di instance B (ID seed deterministik + AUTH_SECRET sama)
      const meOnB = await fetchJson(`${srvB.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${loginSameOrigin.json.token}` },
      });
      assert.equal(meOnB.status, 200);
      assert.equal(meOnB.json.user.email, 'aditiya@example.com');
    } finally {
      await stopServer(srvA.server);
      await stopServer(srvB.server);
      appA.cleanup();
      appB.cleanup();
      fs.rmSync(dirA, { recursive: true, force: true });
      fs.rmSync(dirB, { recursive: true, force: true });
    }
  });

  it('Mode Vercel: POST /api/upload/async otomatis berjalan sinkron (201) dan ekstraksi PDF tetap sukses tanpa @napi-rs/canvas', async () => {
    const { execFileSync } = require('child_process');
    const dirV = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-vercel-sync-'));
    const appV = createApp({
      VERCEL: '1',
      DATA_DIR: dirV,
      AUTH_SECRET: 'vercel-sync-secret',
      LLM_FALLBACK_SIMULASI: 'true',
      RATE_LIMIT_DISABLED: 'true',
    });
    const srvV = await startServer(appV.app);
    try {
      const loginV = await fetchJson(`${srvV.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123', peran: 'Mahasiswa' }),
      });
      assert.equal(loginV.status, 200);

      // Simulasikan /tmp uploads terhapus di antara cold/warm invocation
      fs.rmSync(appV.config.UPLOAD_DIR, { recursive: true, force: true });

      const pdf = buatPdfMinimal(
        'Proposal penelitian tugas akhir tentang evaluasi deteksi plagiarisme pada lingkungan serverless Vercel.',
      );
      const form = new FormData();
      form.append('judul', 'Analisis Serverless Sinkron Pada Vercel');
      form.append('jenis_dokumen', 'proposal');
      form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'vercel-sync.pdf');

      const res = await fetchJson(`${srvV.baseUrl}/api/upload/async`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${loginV.json.token}` },
        body: form,
      });
      assert.equal(res.status, 201);
      assert.ok(res.json.id && res.json.id.startsWith('PLG-'));
      assert.equal(res.json.status, 'success');

      // Uji ekstraksi PDF di proses terpisah saat @napi-rs/canvas tidak tersedia (simulasi serverless)
      const pdfFile = path.join(dirV, 'no-canvas.pdf');
      fs.writeFileSync(pdfFile, pdf);
      const script = `
        const Module = require('module');
        const origLoad = Module._load;
        Module._load = function (req, parent, isMain) {
          if (req === '@napi-rs/canvas') throw new Error('canvas unavailable');
          return origLoad.apply(this, arguments);
        };
        const { createExtractorService } = require('./backend/services/extractor');
        const { loadConfig } = require('./backend/config');
        const ex = createExtractorService(loadConfig({ VERCEL: '1' }));
        ex.ekstraksiTeksDokumen(${JSON.stringify(pdfFile)}, 'application/pdf', 'no-canvas.pdf')
          .then((r) => { console.log(JSON.stringify({ ok: true, kata: r.kata })); })
          .catch((e) => { console.error(e); process.exit(1); });
      `;
      const out = execFileSync(process.execPath, ['-e', script], {
        cwd: path.resolve(__dirname, '..'),
        encoding: 'utf8',
      });
      const parsed = JSON.parse(out.trim().split(/\r?\n/).pop());
      assert.equal(parsed.ok, true);
      assert.ok(parsed.kata >= 10);
    } finally {
      await stopServer(srvV.server);
      appV.cleanup();
      fs.rmSync(dirV, { recursive: true, force: true });
    }
  });

  it('Mode Vercel multi-instance: sinkronisasi Midtrans, webhook, proteksi IDOR, dan status Premium lintas-instance', async () => {
    const serverKey = 'SB-Mid-server-VERCEL-MULTI';
    const clientKey = 'SB-Mid-client-VERCEL-MULTI';
    const sharedSecret = 'shared-vercel-midtrans-secret';
    const orders = new Map();

    const mockMidtrans = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/snap/v1/transactions') {
          const body = JSON.parse(raw || '{}');
          const orderId = body.transaction_details.order_id;
          orders.set(orderId, {
            order_id: orderId,
            gross_amount: `${Number(body.transaction_details.gross_amount).toFixed(2)}`,
            custom_field1: body.custom_field1,
            custom_field2: body.custom_field2,
            custom_field3: body.custom_field3,
            status_mode: 'settlement',
          });
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            token: `snap-${orderId}`,
            redirect_url: `https://app.sandbox.midtrans.com/snap/v2/vtweb/snap-${orderId}`,
          }));
          return;
        }
        const mStatus = req.url.match(/^\/v2\/([^/]+)\/status$/);
        if (req.method === 'GET' && mStatus) {
          const orderId = decodeURIComponent(mStatus[1]);
          const rec = orders.get(orderId);
          if (!rec || rec.status_mode === '404') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status_code: '404', status_message: "Transaction doesn't exist." }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            status_code: '200',
            order_id: rec.order_id,
            gross_amount: rec.gross_amount,
            transaction_status: rec.status_mode,
            payment_type: 'qris',
            transaction_id: `tx-mid-${rec.order_id}`,
            custom_field1: rec.custom_field1,
            custom_field2: rec.custom_field2,
            custom_field3: rec.custom_field3,
          }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    const mockSrv = await new Promise((resolve) => {
      mockMidtrans.listen(0, '127.0.0.1', () => {
        const { port } = mockMidtrans.address();
        resolve({ server: mockMidtrans, baseUrl: `http://127.0.0.1:${port}` });
      });
    });

    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-vpay-a-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-vpay-b-'));
    const dirC = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-vpay-c-'));
    const baseOverrides = {
      VERCEL: '1',
      AUTH_SECRET: sharedSecret,
      MIDTRANS_SERVER_KEY: serverKey,
      MIDTRANS_CLIENT_KEY: clientKey,
      MIDTRANS_SNAP_URL: mockSrv.baseUrl,
      MIDTRANS_API_URL: mockSrv.baseUrl,
      RATE_LIMIT_DISABLED: 'true',
    };
    const appA = createApp({ ...baseOverrides, DATA_DIR: dirA });
    const appB = createApp({ ...baseOverrides, DATA_DIR: dirB });
    const appC = createApp({ ...baseOverrides, DATA_DIR: dirC });
    const srvA = await startServer(appA.app);
    const srvB = await startServer(appB.app);
    const srvC = await startServer(appC.app);

    try {
      // Login akun demo Mahasiswa (ID deterministik USR-DEMO0001 di semua instance)
      const login1 = await fetchJson(`${srvA.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123', peran: 'Mahasiswa' }),
      });
      assert.equal(login1.status, 200);
      const token1 = login1.json.token;

      // Daftarkan akun mahasiswa lain di Instance B untuk menguji proteksi IDOR lintas-instance
      const reg2 = await fetchJson(`${srvB.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nama: 'Mahasiswa Lain',
          nim: '11241088',
          email: 'lain.vercel@example.com',
          password: 'password123',
        }),
      });
      assert.equal(reg2.status, 201);
      const login2 = await fetchJson(`${srvB.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'lain.vercel@example.com', password: 'password123', peran: 'Mahasiswa' }),
      });
      assert.equal(login2.status, 200);
      const token2 = login2.json.token;

      // 1) Checkout di Instance A -> pastikan custom_field1..3 dikirim ke Midtrans & tx_proof dikembalikan
      const co1 = await fetchJson(`${srvA.baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ paket_kode: 'premium_bulanan', metode: 'midtrans' }),
      });
      assert.equal(co1.status, 201);
      const orderId1 = co1.json.transaction.id;
      const txProof1 = co1.json.tx_proof;
      assert.ok(txProof1 && txProof1.includes('.'));
      const savedMock = orders.get(orderId1);
      assert.equal(savedMock.custom_field1, login1.json.user.id);
      assert.equal(savedMock.custom_field2, 'premium_bulanan');
      assert.ok(savedMock.custom_field3.startsWith('v1.'));

      // 2) Proteksi IDOR di Instance B: user lain tidak boleh menyinkronkan transaksi milik user 1
      const idorSync = await fetchJson(`${srvB.baseUrl}/api/payments/${orderId1}/sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token2}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(idorSync.status, 403);

      // 3) Skenario Midtrans 404 (belum pilih metode di popup) pada Instance B DENGAN tx_proof -> 200 pending
      savedMock.status_mode = '404';
      const syncPendingB = await fetchJson(`${srvB.baseUrl}/api/payments/${orderId1}/sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tx_proof: txProof1 }),
      });
      assert.equal(syncPendingB.status, 200);
      assert.equal(syncPendingB.json.transaction.status, 'pending');
      assert.match(syncPendingB.json.message, /belum dipilih/i);

      // 4) Skenario settlement pada Instance C (DB C benar-benar kosong untuk orderId1) TANPA tx_proof!
      savedMock.status_mode = 'settlement';
      const syncPaidRaw = await fetch(`${srvC.baseUrl}/api/payments/${orderId1}/sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(syncPaidRaw.status, 200);
      const syncPaidJson = await syncPaidRaw.json();
      assert.equal(syncPaidJson.transaction.status, 'paid');
      assert.equal(syncPaidJson.subscription.is_premium, true);

      // Pastikan Set-Cookie membawa sesi baru dengan klaim Premium yang bertahan di Instance A/B
      const setCookieHeader = syncPaidRaw.headers.get('set-cookie') || '';
      const mCookie = setCookieHeader.match(/ippl_session=([^;]+)/);
      assert.ok(mCookie && mCookie[1], 'Set-Cookie ippl_session wajib diperbarui setelah lunas');

      // 5) Panggil GET /api/subscription/me di Instance A (yang sebelumnya belum tahu akun sudah Premium!)
      const subOnA = await fetchJson(`${srvA.baseUrl}/api/subscription/me`, {
        headers: { Cookie: `ippl_session=${mCookie[1]}` },
      });
      assert.equal(subOnA.status, 200);
      assert.equal(subOnA.json.subscription.is_premium, true);
      assert.equal(subOnA.json.subscription.paket, 'Premium');

      // 6) Uji Webhook Midtrans di Instance B untuk order baru yang dibuat di Instance A (akun demo)
      const co2 = await fetchJson(`${srvA.baseUrl}/api/payments/checkout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ paket_kode: 'premium_semester', metode: 'midtrans' }),
      });
      assert.equal(co2.status, 201);
      const orderId2 = co2.json.transaction.id;
      const rec2 = orders.get(orderId2);
      const sig2 = crypto
        .createHash('sha512')
        .update(`${orderId2}200${rec2.gross_amount}${serverKey}`)
        .digest('hex');

      const whB = await fetchJson(`${srvB.baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId2,
          status_code: '200',
          gross_amount: rec2.gross_amount,
          transaction_status: 'settlement',
          payment_type: 'bank_transfer',
          transaction_id: `wh-${orderId2}`,
          custom_field1: rec2.custom_field1,
          custom_field2: rec2.custom_field2,
          custom_field3: rec2.custom_field3,
          signature_key: sig2,
        }),
      });
      assert.equal(whB.status, 200);
      assert.equal(whB.json.transaction_status, 'paid');
    } finally {
      await stopServer(srvA.server);
      await stopServer(srvB.server);
      await stopServer(srvC.server);
      await stopServer(mockSrv.server);
      appA.cleanup();
      appB.cleanup();
      appC.cleanup();
      fs.rmSync(dirA, { recursive: true, force: true });
      fs.rmSync(dirB, { recursive: true, force: true });
      fs.rmSync(dirC, { recursive: true, force: true });
    }
  });

  it('POST /api/upload/async (dan ?async=true) mengembalikan 202, polling /api/jobs/:id hingga completed, serta memproteksi IDOR', async () => {
    const pdf = buatPdfMinimal(
      'Proposal penelitian tugas akhir tentang arsitektur unggah dokumen asinkron berbasis job queue dan SQLite.',
    );

    const form = new FormData();
    form.append('judul', 'Unggah Asinkron Berbasis Job Queue');
    form.append('jenis_dokumen', 'proposal');
    form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'async-1.pdf');

    const accepted = await fetchJson(`${baseUrl}/api/upload/async`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: form,
    });
    assert.equal(accepted.status, 202);
    assert.ok(accepted.json.job_id.startsWith('JOB-'));
    assert.ok(accepted.json.poll_url.includes(accepted.json.job_id));

    // Proteksi IDOR: Mahasiswa B tidak boleh membaca status job milik Mahasiswa A -> 403
    const idor = await fetchJson(`${baseUrl}/api/jobs/${accepted.json.job_id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(idor.status, 403);

    // Polling sampai selesai oleh pemilik
    const doneJob = await tungguJobSelesai(accepted.json.job_id, tokenA);
    assert.equal(doneJob.status, 'completed');
    assert.equal(doneJob.progress, 100);
    assert.ok(doneJob.result_id.startsWith('PLG-'));
    assert.equal(doneJob.result.id, doneJob.result_id);

    // Admin boleh mengakses job milik mahasiswa -> 200
    const adminRead = await fetchJson(`${baseUrl}/api/jobs/${accepted.json.job_id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminRead.status, 200);

    // Uji ?async=true pada /api/upload juga berjalan asinkron (202)
    const form2 = new FormData();
    form2.append('judul', 'Unggah Asinkron Via Query Parameter');
    form2.append('jenis_dokumen', 'laporan');
    form2.append('file', new Blob([pdf], { type: 'application/pdf' }), 'async-2.pdf');

    const accepted2 = await fetchJson(`${baseUrl}/api/upload?async=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: form2,
    });
    assert.equal(accepted2.status, 202);
    const doneJob2 = await tungguJobSelesai(accepted2.json.job_id, tokenA);
    assert.equal(doneJob2.status, 'completed');
    assert.equal(Object.keys(doneJob2.result.structure_analysis).length, 8);

    // Verifikasi server-side pagination di /api/history & /api/admin/documents & /api/admin/histories
    const hPage1 = await fetchJson(`${baseUrl}/api/history?limit=1&offset=0`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(hPage1.status, 200);
    assert.equal(hPage1.json.total, 2);
    assert.equal(hPage1.json.count, 1);
    assert.equal(hPage1.json.ringkasan.total, 2);

    const adminDocs = await fetchJson(`${baseUrl}/api/admin/documents?limit=1&offset=1`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminDocs.status, 200);
    assert.equal(adminDocs.json.total, 2);
    assert.equal(adminDocs.json.count, 1);
    assert.equal(adminDocs.json.ringkasan.diperiksa, 2);
  });

  it('Job asinkron yang gagal menandai status failed, membersihkan berkas sementara, dan TIDAK mengurangi kuota', async () => {
    const failDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-async-fail-'));
    const failApp = createApp({
      DATA_DIR: failDir,
      LLM_FALLBACK_SIMULASI: 'false', // Tanpa API key -> LLM pasti gagal
      LLM_API_KEY: '',
      AUTH_SECRET: 'async-fail-secret',
      RATE_LIMIT_DISABLED: 'true',
      FREE_QUOTA_PER_MONTH: '3',
    });
    const startedFail = await startServer(failApp.app);
    try {
      const login = await fetchJson(`${startedFail.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123' }),
      });
      const tok = login.json.token;

      const form = new FormData();
      form.append('judul', 'Dokumen Uji Job Gagal Tanpa API Key');
      form.append('jenis_dokumen', 'proposal');
      form.append('file', new Blob([buatPdfMinimal(
        'Proposal pengujian penanganan kegagalan job asinkron agar file sementara dibersihkan dan kuota tetap utuh.',
      )], { type: 'application/pdf' }), 'fail-job.pdf');

      const acc = await fetchJson(`${startedFail.baseUrl}/api/upload/async`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}` },
        body: form,
      });
      assert.equal(acc.status, 202);

      // Polling hingga status failed
      let jobFinal = null;
      for (let i = 0; i < 40; i += 1) {
        const poll = await fetchJson(`${startedFail.baseUrl}/api/jobs/${acc.json.job_id}`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        if (['completed', 'failed'].includes(poll.json.job.status)) {
          jobFinal = poll.json.job;
          break;
        }
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.ok(jobFinal);
      assert.equal(jobFinal.status, 'failed');
      assert.ok(jobFinal.error && jobFinal.error.message);

      // Kuota TIDAK berkurang (masih 0 terpakai)
      const sub = await fetchJson(`${startedFail.baseUrl}/api/subscription/me`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(sub.json.subscription.terpakai_bulan_ini, 0);

      // Tidak ada berkas yatim di uploads/
      const sisaBerkas = fs.readdirSync(path.join(failDir, 'uploads')).filter((f) => f !== 'proofs');
      assert.deepEqual(sisaBerkas, []);
    } finally {
      await stopServer(startedFail.server);
      failApp.cleanup();
      fs.rmSync(failDir, { recursive: true, force: true });
    }
  });
});

describe('Keamanan Autentikasi (CSP, Ganti Password + Cabut Sesi Lama, HttpOnly Cookie & Hardening Seed)', () => {
  it('Header Content-Security-Policy aktif, ganti password mencabut seluruh sesi lama, dan endpoint email/reset tidak tersedia (404)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-sec-auth-test-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      AUTH_SECRET: 'sec-auth-test-secret',
      RATE_LIMIT_DISABLED: 'true',
    });
    const started = await startServer(instance.app);

    try {
      // 1. Verifikasi header Content-Security-Policy pada respons API
      const healthRes = await fetchJson(`${started.baseUrl}/api/health`);
      const csp = healthRes.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("default-src 'self'"));
      assert.ok(csp.includes("img-src 'self' data: blob:"));
      assert.ok(csp.includes("frame-ancestors 'none'"));
      assert.ok(csp.includes('https://app.sandbox.midtrans.com'));

      // 2. Endpoint lupa password & verifikasi email sudah dihapus (404)
      for (const route of [
        '/api/auth/forgot-password',
        '/api/auth/reset-password',
        '/api/auth/verify-email',
        '/api/auth/resend-verification',
      ]) {
        const gone = await fetchJson(`${started.baseUrl}${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'aditiya@example.com', token: 'abc' }),
        });
        assert.equal(gone.status, 404);
      }

      // 3. Daftar & login pada 2 perangkat berbeda (Bearer + HttpOnly cookie)
      await fetchJson(`${started.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nama: 'Mahasiswa Ganti Sandi',
          email: 'ganti.sandi@example.com',
          password: 'passwordLama123',
        }),
      });
      const sesi1 = await fetchJson(`${started.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ganti.sandi@example.com', password: 'passwordLama123' }),
      });
      const sesi2 = await fetchJson(`${started.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ganti.sandi@example.com', password: 'passwordLama123' }),
      });
      assert.equal(sesi1.status, 200);
      assert.equal(sesi2.status, 200);
      const tokenLama1 = sesi1.json.token;
      const cookieLama2 = (sesi2.headers.get('set-cookie') || '').split(';')[0];
      assert.match(cookieLama2, /^ippl_session=/);

      // 4. Ganti password via PATCH /api/auth/password -> token & cookie dari sesi lain ikut hangus via token_valid_after
      const ganti = await fetchJson(`${started.baseUrl}/api/auth/password`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenLama1}`,
        },
        body: JSON.stringify({
          current_password: 'passwordLama123',
          new_password: 'passwordBaru456!',
        }),
      });
      assert.equal(ganti.status, 200);
      const cookieBaru = (ganti.headers.get('set-cookie') || '').split(';')[0];
      assert.match(cookieBaru, /^ippl_session=/);

      assert.equal((await fetchJson(`${started.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${tokenLama1}` },
      })).status, 401);

      assert.equal((await fetchJson(`${started.baseUrl}/api/auth/me`, {
        headers: { Cookie: cookieLama2 },
      })).status, 401);

      // Sesi baru tetap aktif lewat HttpOnly cookie
      const cekBaru = await fetchJson(`${started.baseUrl}/api/auth/me`, {
        headers: { Cookie: cookieBaru },
      });
      assert.equal(cekBaru.status, 200);
      assert.equal(cekBaru.json.user.email, 'ganti.sandi@example.com');
    } finally {
      await stopServer(started.server);
      instance.cleanup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Hardening seed admin via env (SEED_ADMIN_EMAIL/PASSWORD & SEED_DEMO_USERS=false) serta default_password_warning', async () => {
    // 1. Mode hardening produksi: custom admin + tanpa demo mahasiswa
    const hardenedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-seed-hard-'));
    const hardenedApp = createApp({
      DATA_DIR: hardenedDir,
      AUTH_SECRET: 'seed-hardened-secret',
      RATE_LIMIT_DISABLED: 'true',
      SEED_ADMIN_EMAIL: 'security.admin@kampus.ac.id',
      SEED_ADMIN_PASSWORD: 'KuatSekali#2026!',
      SEED_DEMO_USERS: 'false',
    });
    const startedHard = await startServer(hardenedApp.app);

    try {
      const h = await fetchJson(`${startedHard.baseUrl}/api/health`);
      assert.equal(h.json.total_pengguna, 1); // hanya admin, tanpa demo mahasiswa

      // Akun demo mahasiswa tidak dibuat
      const demoLogin = await fetchJson(`${startedHard.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123' }),
      });
      assert.equal(demoLogin.status, 401);

      // Login admin custom via HttpOnly cookie -> default_password_warning === false
      const admLogin = await fetchJson(`${startedHard.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'security.admin@kampus.ac.id',
          password: 'KuatSekali#2026!',
          peran: 'Administrator',
        }),
      });
      assert.equal(admLogin.status, 200);
      assert.equal(admLogin.json.default_password_warning, false);

      const cookiePair = (admLogin.headers.get('set-cookie') || '').split(';')[0];
      assert.match(admLogin.headers.get('set-cookie') || '', /HttpOnly/i);

      const meCookie = await fetchJson(`${startedHard.baseUrl}/api/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(meCookie.status, 200);
      assert.equal(meCookie.json.default_password_warning, false);
      assert.equal(meCookie.json.user.email, 'security.admin@kampus.ac.id');
    } finally {
      await stopServer(startedHard.server);
      hardenedApp.cleanup();
      fs.rmSync(hardenedDir, { recursive: true, force: true });
    }

    // 2. Mode default (admin123) memunculkan default_password_warning: true di /api/auth/me
    const defDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-seed-def-'));
    const defApp = createApp({
      DATA_DIR: defDir,
      AUTH_SECRET: 'seed-default-secret',
      RATE_LIMIT_DISABLED: 'true',
    });
    const startedDef = await startServer(defApp.app);
    try {
      const admDef = await fetchJson(`${startedDef.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@example.com', password: 'admin123', peran: 'Administrator' }),
      });
      assert.equal(admDef.status, 200);
      assert.equal(admDef.json.default_password_warning, true);

      const meDef = await fetchJson(`${startedDef.baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${admDef.json.token}` },
      });
      assert.equal(meDef.status, 200);
      assert.equal(meDef.json.default_password_warning, true);
    } finally {
      await stopServer(startedDef.server);
      defApp.cleanup();
      fs.rmSync(defDir, { recursive: true, force: true });
    }
  });
});

describe('Pratinjau Teks (/api/results/:id/text), Paket & Rekening Admin, serta Audit Log', () => {
  it('GET /api/results/:id/text mengembalikan teks lengkap + highlights untuk pemilik/admin dan 403 untuk akun lain (IDOR)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-text-preview-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'text-preview-test-secret',
      RATE_LIMIT_DISABLED: 'true',
    });
    const started = await startServer(instance.app);

    try {
      // Login mahasiswa A (bawaan), daftar mahasiswa B, login admin
      const loginA = await fetchJson(`${started.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123' }),
      });
      const tokenA = loginA.json.token;

      await fetchJson(`${started.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nama: 'Mahasiswa Lain',
          nim: '11249999',
          email: 'other.student@example.com',
          password: 'password123',
        }),
      });
      const loginB = await fetchJson(`${started.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'other.student@example.com', password: 'password123' }),
      });
      const tokenB = loginB.json.token;

      const loginAdm = await fetchJson(`${started.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@example.com', password: 'admin123', peran: 'Administrator' }),
      });
      const adminToken = loginAdm.json.token;

      // Mahasiswa A unggah dokumen
      const teksAsli = 'Bab I Pendahuluan membahas deteksi plagiarisme dokumen tugas akhir berbasis analisis teks dan korpus.';
      const form = new FormData();
      form.append('judul', 'Dokumen Pratinjau Teks');
      form.append('jenis_dokumen', 'proposal');
      form.append('file', new Blob([buatPdfMinimal(teksAsli)], { type: 'application/pdf' }), 'preview.pdf');

      const uploadRes = await fetchJson(`${started.baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenA}` },
        body: form,
      });
      assert.equal(uploadRes.status, 201);
      const docId = uploadRes.json.id;

      // Pemilik dapat membaca teks lengkap + highlights
      const ownerText = await fetchJson(`${started.baseUrl}/api/results/${docId}/text`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(ownerText.status, 200);
      assert.equal(ownerText.json.id, docId);
      assert.equal(ownerText.json.teks_penuh_tersedia, true);
      assert.match(ownerText.json.teks_lengkap, /deteksi plagiarisme dokumen tugas akhir/i);
      assert.ok(Array.isArray(ownerText.json.highlights));

      // Mahasiswa lain ditolak 403 (proteksi IDOR)
      const idorText = await fetchJson(`${started.baseUrl}/api/results/${docId}/text`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(idorText.status, 403);

      // Admin diizinkan membaca teks dokumen mahasiswa
      const adminText = await fetchJson(`${started.baseUrl}/api/results/${docId}/text`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(adminText.status, 200);
      assert.equal(adminText.json.id, docId);

      // Tanpa autentikasi -> 401
      const unauth = await fetchJson(`${started.baseUrl}/api/results/${docId}/text`);
      assert.equal(unauth.status, 401);
    } finally {
      await stopServer(started.server);
      instance.cleanup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Admin dapat memperbarui paket & rekening (bertahan saat DB dibuka ulang) dan seluruh aksi tercatat di /api/admin/audit-logs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-admin-plans-audit-'));
    const envCfg = {
      DATA_DIR: tmpDir,
      LLM_FALLBACK_SIMULASI: 'true',
      AUTH_SECRET: 'admin-plans-audit-secret',
      RATE_LIMIT_DISABLED: 'true',
    };

    const instance1 = createApp(envCfg);
    const started1 = await startServer(instance1.app);

    try {
      const loginAdm = await fetchJson(`${started1.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@example.com', password: 'admin123', peran: 'Administrator' }),
      });
      const adminToken = loginAdm.json.token;

      // 1. GET /api/admin/plans
      const plansRes = await fetchJson(`${started1.baseUrl}/api/admin/plans`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(plansRes.status, 200);
      assert.ok(plansRes.json.data.length >= 2);

      // 2. PATCH /api/admin/plans/premium_bulanan
      const updPlan = await fetchJson(`${started1.baseUrl}/api/admin/plans/premium_bulanan`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          nama: 'Premium Pro Bulanan',
          harga: 35000,
          durasi_hari: 30,
          kuota_bulanan: null,
          maks_ukuran_mb: 75,
          fitur: ['Pemeriksaan tanpa batas', 'Maksimal 75 MB'],
          unggulan: true,
          aktif: true,
        }),
      });
      assert.equal(updPlan.status, 200);
      assert.equal(updPlan.json.plan.harga, 35000);
      assert.equal(updPlan.json.plan.maks_ukuran_mb, 75);

      // 3. PATCH /api/admin/payment-settings
      const updPay = await fetchJson(`${started1.baseUrl}/api/admin/payment-settings`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          manual_aktif: true,
          bank_name: 'Bank Mandiri',
          bank_account: '1300098765432',
          bank_holder: 'LPPM Kampus',
          ewallet_info: 'QRIS / Dana 081299990000',
          expiry_hours: 48,
        }),
      });
      assert.equal(updPay.status, 200);
      assert.equal(updPay.json.settings.bank_name, 'Bank Mandiri');
      assert.equal(updPay.json.settings.expiry_hours, 48);

      // 4. Verifikasi perubahan rekening tercermin pada endpoint publik GET /api/plans
      const pubPlans = await fetchJson(`${started1.baseUrl}/api/plans`);
      assert.equal(pubPlans.status, 200);
      assert.equal(pubPlans.json.payment_config.rekening.bank, 'Bank Mandiri');
      assert.equal(pubPlans.json.payment_config.rekening.nomor, '1300098765432');
      assert.equal(pubPlans.json.payment_config.batas_waktu_jam, 48);

      // 5. Picu aksi admin tambahan (AI config & user status) untuk menguji audit log
      const aiRes = await fetchJson(`${started1.baseUrl}/api/admin/ai-config`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          aktif: false,
          penyedia: 'openai',
          model: 'gpt-4o-mini',
          timeout: 60,
        }),
      });
      assert.equal(aiRes.status, 200);

      const mhsUser = instance1.db.findUserByEmail('aditiya@example.com');
      const statusRes = await fetchJson(`${started1.baseUrl}/api/admin/users/${mhsUser.id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'Nonaktif' }),
      });
      assert.equal(statusRes.status, 200);

      // 6. Cek GET /api/admin/audit-logs (filter aksi, pencarian q, dan pagination)
      const auditAll = await fetchJson(`${started1.baseUrl}/api/admin/audit-logs?limit=2&offset=0`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(auditAll.status, 200);
      assert.ok(auditAll.json.total >= 4);
      assert.equal(auditAll.json.count, 2);
      assert.ok(auditAll.json.aksi_tersedia.includes('PLAN_UPDATED'));
      assert.ok(auditAll.json.aksi_tersedia.includes('PAYMENT_SETTINGS_UPDATED'));
      assert.ok(auditAll.json.aksi_tersedia.includes('AI_CONFIG_UPDATED'));
      assert.ok(auditAll.json.aksi_tersedia.includes('USER_STATUS_UPDATED'));

      const auditPlanOnly = await fetchJson(`${started1.baseUrl}/api/admin/audit-logs?aksi=PLAN_UPDATED`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(auditPlanOnly.status, 200);
      assert.equal(auditPlanOnly.json.total, 1);
      assert.equal(auditPlanOnly.json.data[0].target_id, 'premium_bulanan');
      assert.equal(auditPlanOnly.json.data[0].detail.harga, 35000);

      const auditSearch = await fetchJson(`${started1.baseUrl}/api/admin/audit-logs?q=Mandiri`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(auditSearch.status, 200);
      assert.equal(auditSearch.json.total, 1);
      assert.equal(auditSearch.json.data[0].aksi, 'PAYMENT_SETTINGS_UPDATED');
    } finally {
      await stopServer(started1.server);
      instance1.cleanup();
    }

    // 7. Reopen DB / restart aplikasi pada DATA_DIR yang sama -> pastikan edit paket & rekening TIDAK tertimpa seed!
    const instance2 = createApp(envCfg);
    const started2 = await startServer(instance2.app);
    try {
      const pubAfterRestart = await fetchJson(`${started2.baseUrl}/api/plans`);
      assert.equal(pubAfterRestart.status, 200);
      const premPlan = pubAfterRestart.json.plans.find((p) => p.kode === 'premium_bulanan');
      assert.ok(premPlan);
      assert.equal(premPlan.nama, 'Premium Pro Bulanan');
      assert.equal(premPlan.harga, 35000);
      assert.equal(premPlan.maks_ukuran_mb, 75);
      assert.equal(pubAfterRestart.json.payment_config.rekening.bank, 'Bank Mandiri');
      assert.equal(pubAfterRestart.json.payment_config.rekening.nomor, '1300098765432');
    } finally {
      await stopServer(started2.server);
      instance2.cleanup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Perbaikan Menyeluruh 10 Bug QA (Korpus Self-Match, File Blobs, Batas Vercel 4 MB, Sanitasi Error & Format .doc)', () => {
  it('Unggah ulang dokumen identik oleh akun sama tidak memicu false positive korpus, tanpa mock, dan unduh file fallback ke DB blob', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-qa10-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      AUTH_SECRET: 'qa10-secret-key-test',
      LLM_API_KEY: '',
      LLM_FALLBACK_SIMULASI: 'true',
      RATE_LIMIT_DISABLED: 'true',
    });
    const started = await startServer(instance.app);
    try {
      const loginRes = await fetchJson(`${started.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123' }),
      });
      assert.equal(loginRes.status, 200);
      const token = loginRes.json.token;

      const teks = [
        'Proposal Tugas Akhir',
        'Bab I Pendahuluan',
        'Sistem Deteksi Plagiarisme Dokumen Akademik Menggunakan Kecerdasan Buatan.',
        'Bab II Tinjauan Pustaka',
        'Bab III Metodologi',
        'Daftar Pustaka',
      ].join('\n');
      const pdfBuf = buatPdfMinimal(teks);

      const uploadOnce = async () => {
        const fd = new FormData();
        fd.append('judul', 'Proposal Deteksi Plagiarisme Akademik');
        fd.append('jenis_dokumen', 'proposal');
        fd.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'proposal-qa.pdf');
        return fetchJson(`${started.baseUrl}/api/upload`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        });
      };

      const up1 = await uploadOnce();
      assert.equal(up1.status, 201);
      assert.equal(up1.json.overall_similarity_score, 0);
      assert.deepEqual(up1.json.flagged_passages, []);
      assert.equal(up1.json.structure_analysis['Bab I Pendahuluan'], true);
      assert.equal(up1.json.structure_analysis['Daftar Pustaka'], true);
      assert.equal(up1.json.llm.endpoint_host, undefined);

      // Unggah kedua dokumen identik oleh akun yang sama -> revisi_sendiri dengan is_same_user: true, skor_korpus: 0!
      const up2 = await uploadOnce();
      assert.equal(up2.status, 201);
      assert.equal(up2.json.overall_similarity_score, 0);
      assert.equal(up2.json.corpus_similarity.skor_korpus, 0);
      assert.equal(up2.json.corpus_similarity.dinaikkan_oleh_korpus, false);
      assert.equal(up2.json.corpus_similarity.revisi_sendiri.length, 1);
      assert.equal(up2.json.corpus_similarity.revisi_sendiri[0].is_same_user, true);

      // Hapus file fisik di disk (simulasi lintas-instance serverless) -> GET /file harus tetap sukses dari file_blobs!
      const storedName = up1.json.berkas.nama_tersimpan;
      const diskPath = path.join(instance.config.UPLOAD_DIR, storedName);
      if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
      assert.equal(fs.existsSync(diskPath), false);

      const dl = await fetch(`${started.baseUrl}/api/results/${encodeURIComponent(up1.json.id)}/file`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(dl.status, 200);
      const dlBuf = Buffer.from(await dl.arrayBuffer());
      assert.equal(dlBuf.subarray(0, 5).toString('ascii'), '%PDF-');

      // Format .doc ditolak dengan pesan panduan .docx / PDF
      const fdDoc = new FormData();
      fdDoc.append('judul', 'Dokumen Format Lama Word 97');
      fdDoc.append('jenis_dokumen', 'proposal');
      fdDoc.append('file', new Blob([Buffer.from('dummy doc content')], { type: 'application/msword' }), 'lama.doc');
      const docRes = await fetchJson(`${started.baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fdDoc,
      });
      assert.equal(docRes.status, 400);
      assert.match(docRes.json.message, /\.docx/i);
    } finally {
      await stopServer(started.server);
      instance.cleanup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Mode Vercel menyelaraskan batas 4 MB pada /health, /plans, /subscription/me dan sanitasi error LLM (tanpa bocorkan 127.0.0.1)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-qa10-vercel-'));
    const instance = createApp({
      DATA_DIR: tmpDir,
      VERCEL: '1',
      AUTH_SECRET: 'qa10-vercel-secret',
      LLM_API_KEY: 'sk-test-12345678',
      LLM_BASE_URL: 'http://127.0.0.1:20128/v1',
      LLM_FALLBACK_SIMULASI: 'false',
      RATE_LIMIT_DISABLED: 'true',
    });
    const started = await startServer(instance.app);
    try {
      const healthRes = await fetchJson(`${started.baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.json.is_vercel, true);
      assert.equal(healthRes.json.maks_ukuran_mb, 4);
      assert.equal(healthRes.json.pembayaran.free_maks_mb, 4);
      assert.equal(healthRes.json.pembayaran.premium_maks_mb, 4);
      assert.equal(healthRes.json.llm.dikonfigurasi, false); // loopback ditolak di Vercel
      assert.equal(healthRes.json.llm.base_url_host, undefined); // host internal tidak terekspos

      const plansRes = await fetchJson(`${started.baseUrl}/api/plans`);
      assert.equal(plansRes.status, 200);
      assert.ok(plansRes.json.plans.every((p) => p.maks_ukuran_mb === 4));

      const loginRes = await fetchJson(`${started.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aditiya@example.com', password: 'aditiya123' }),
      });
      const token = loginRes.json.token;

      const subRes = await fetchJson(`${started.baseUrl}/api/subscription/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(subRes.status, 200);
      assert.equal(subRes.json.subscription.maks_ukuran_mb, 4);

      // Unggah dokumen saat LLM loopback di Vercel -> error 503 aman tanpa menyebut 127.0.0.1 atau 20128
      const pdfBuf = buatPdfMinimal(
        'Proposal Tugas Akhir Aplikasi Deteksi Plagiarisme Berbasis Kecerdasan Buatan untuk Mahasiswa Informatika.',
      );
      const fd = new FormData();
      fd.append('judul', 'Uji Sanitasi Error LLM Cloud');
      fd.append('jenis_dokumen', 'proposal');
      fd.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'uji-sanitasi.pdf');
      const upErr = await fetchJson(`${started.baseUrl}/api/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      assert.equal(upErr.status, 503);
      assert.equal(JSON.stringify(upErr.json).includes('127.0.0.1'), false);
      assert.equal(JSON.stringify(upErr.json).includes('20128'), false);
    } finally {
      await stopServer(started.server);
      instance.cleanup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
