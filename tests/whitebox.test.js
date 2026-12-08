'use strict';

process.env.NODE_ENV = 'test';
process.env.SKIP_DOTENV = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig } = require('../backend/config');
const { createDatabase } = require('../backend/db/sqlite');
const helpers = require('../backend/utils/helpers');
const security = require('../backend/utils/security');
const { AppError } = require('../backend/utils/errors');
const {
  createCorpusSimilarityService,
  normalisasiTeks,
  tokenisasiKata,
  hitungHashTeks,
  potongTeksKorpus,
} = require('../backend/services/corpusSimilarity');
const { createAiConfigService } = require('../backend/services/aiConfig');
const { createExtractorService } = require('../backend/services/extractor');
const { createPaymentService, STATUS_TX } = require('../backend/services/payment');
const {
  createAuthMiddleware,
  ambilTokenPermintaan,
  SESSION_COOKIE_NAME,
} = require('../backend/middlewares/auth');
const { createRateLimiter } = require('../backend/middlewares/rateLimit');

/** Helper lokal: membangun berkas PDF 1 halaman yang valid untuk uji extractor. */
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

/* ============================================================================
 * WB-01: White Box Testing — backend/utils/helpers.js
 * ========================================================================== */
describe('WB-01: White Box — Utilitas Umum (backend/utils/helpers.js)', () => {
  it('WB-01.1: ambilField menelusuri cabang null, kosong, spasi, hingga field terisi pertama', () => {
    assert.equal(helpers.ambilField(null, 'a', 'b'), '');
    assert.equal(helpers.ambilField({ a: '', b: '   ', c: null, d: '  Budi  ' }, 'a', 'b', 'c', 'd'), 'Budi');
    assert.equal(helpers.ambilField({ a: undefined }, 'a', 'x'), '');
  });

  it('WB-01.2: ukuranTerbaca menguji semua satuan B, KB, MB, GB, dan batas 0', () => {
    assert.equal(helpers.ukuranTerbaca(0), '0 B');
    assert.equal(helpers.ukuranTerbaca(512), '512 B');
    assert.equal(helpers.ukuranTerbaca(1024), '1.0 KB');
    assert.equal(helpers.ukuranTerbaca(2.5 * 1024 * 1024), '2.5 MB');
    assert.equal(helpers.ukuranTerbaca(3 * 1024 * 1024 * 1024), '3.0 GB');
    // Di atas GB tetap dibatasi ke satuan terbesar (GB)
    assert.match(helpers.ukuranTerbaca(5 * 1024 ** 4), /GB$/);
  });

  it('WB-01.3: normalisasiJenisDokumen menempuh 4 basis path percabangan', () => {
    // Path 1: input kosong/null -> default Proposal Tugas Akhir
    assert.equal(helpers.normalisasiJenisDokumen(''), 'Proposal Tugas Akhir');
    assert.equal(helpers.normalisasiJenisDokumen(null), 'Proposal Tugas Akhir');
    // Path 2: mengandung "proposal"
    assert.equal(helpers.normalisasiJenisDokumen('Proposal TA 2026'), 'Proposal Tugas Akhir');
    // Path 3: mengandung "laporan" / "skripsi" / "tugas akhir"
    assert.equal(helpers.normalisasiJenisDokumen('Laporan Akhir'), 'Laporan Tugas Akhir');
    assert.equal(helpers.normalisasiJenisDokumen('skripsi'), 'Laporan Tugas Akhir');
    assert.equal(helpers.normalisasiJenisDokumen('Tugas Akhir'), 'Laporan Tugas Akhir');
    // Path 4: jenis kustom lainnya
    assert.equal(helpers.normalisasiJenisDokumen('  Artikel Jurnal  '), 'Artikel Jurnal');
  });

  it('WB-01.4: keAngka, batasiAngka, keBoolean, kunciLonggar, dan generator ID', () => {
    assert.equal(helpers.keAngka('42.5', 0), 42.5);
    assert.equal(helpers.keAngka('bukan-angka', 10), 10);
    assert.ok(Number.isNaN(helpers.keAngka(undefined)));

    assert.equal(helpers.batasiAngka(NaN, 0, 100), NaN);
    assert.equal(helpers.batasiAngka(-5, 0, 100), 0);
    assert.equal(helpers.batasiAngka(50, 0, 100), 50);
    assert.equal(helpers.batasiAngka(150, 0, 100), 100);

    assert.equal(helpers.keBoolean(true), true);
    assert.equal(helpers.keBoolean(false), false);
    assert.equal(helpers.keBoolean('YA'), true);
    assert.equal(helpers.keBoolean('1'), true);
    assert.equal(helpers.keBoolean('lengkap'), true);
    assert.equal(helpers.keBoolean('tidak'), false);
    assert.equal(helpers.keBoolean(null), false);

    assert.equal(helpers.kunciLonggar('Bab I: Pendahuluan!'), 'babipendahuluan');

    const tgl = new Date('2026-12-06T00:00:00.000Z');
    assert.match(helpers.buatIdHasil(tgl), /^PLG-20261206-[A-F0-9]{8}$/);
    assert.match(helpers.buatIdPengguna(), /^USR-[A-F0-9]{8}$/);
    assert.match(helpers.buatIdTransaksi(tgl), /^INV-20261206-[A-F0-9]{8}$/);
    assert.equal(helpers.periodeBulanSekarang(tgl), '2026-12');

    // hapusBerkas dengan input kosong tidak melempar galat
    assert.doesNotThrow(() => helpers.hapusBerkas(null));
    assert.doesNotThrow(() => helpers.hapusBerkas({}));
  });
});

/* ============================================================================
 * WB-02: White Box Testing — backend/utils/security.js
 * ========================================================================== */
describe('WB-02: White Box — Keamanan & Token Sesi (backend/utils/security.js)', () => {
  it('WB-02.1: hashPassword & periksaPassword (scrypt + timingSafeEqual semua cabang)', () => {
    const hash = security.hashPassword('Rahasia123!');
    assert.match(hash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);

    // Cabang valid
    assert.equal(security.periksaPassword('Rahasia123!', hash), true);
    // Cabang password salah
    assert.equal(security.periksaPassword('Salah123!', hash), false);
    // Cabang format hash tidak 3 bagian atau bukan scrypt
    assert.equal(security.periksaPassword('Rahasia123!', 'md5$abc$def'), false);
    assert.equal(security.periksaPassword('Rahasia123!', ''), false);
    // Cabang panjang buffer kunci tidak sama (64 byte)
    assert.equal(security.periksaPassword('Rahasia123!', 'scrypt$00112233$abcd'), false);
  });

  it('WB-02.2: samarkanKunci, hashToken, dan parseCookies (termasuk malformed URI)', () => {
    assert.equal(security.samarkanKunci(''), '');
    assert.equal(security.samarkanKunci('abc'), '***');
    assert.equal(security.samarkanKunci('1234'), '****');
    assert.equal(security.samarkanKunci('sk-proj-1234567890'), '********7890');

    const h1 = security.hashToken('token-uji');
    assert.equal(h1.length, 64);
    assert.equal(h1, security.hashToken('token-uji'));

    assert.deepEqual(security.parseCookies(''), {});
    assert.deepEqual(
      security.parseCookies('a=1; ippl_session=tok%20en; invalid_part; =kosong; broken=%E0%A4%A'),
      { a: '1', ippl_session: 'tok en', broken: '%E0%A4%A' },
    );
  });

  it('WB-02.3: createTokenService — basis path bacaTokenSesi (valid, format salah, signature salah, expired, JSON rusak)', () => {
    const tokenService = security.createTokenService({
      AUTH_SECRET: 'kunci-uji-whitebox-super-aman',
      AUTH_TTL_MS: 60_000,
    });
    const user = { id: 'USR-1', nama: 'Tester', email: 't@example.com', peran: 'Mahasiswa' };
    const { token, payload } = tokenService.buatTokenSesi(user);

    // Path 1: Token valid
    const decoded = tokenService.bacaTokenSesi(token);
    assert.equal(decoded.sub, payload.sub);
    assert.equal(decoded.email, user.email);

    // Path 2: Format tidak 2 bagian / kosong
    assert.equal(tokenService.bacaTokenSesi(''), null);
    assert.equal(tokenService.bacaTokenSesi('hanya-satu-bagian'), null);
    assert.equal(tokenService.bacaTokenSesi('.tanpa-payload'), null);
    assert.equal(tokenService.bacaTokenSesi('tanpa-sig.'), null);

    // Path 3: Signature tidak valid (panjang berbeda & panjang sama tapi isi diubah)
    const [pPart, sPart] = token.split('.');
    assert.equal(tokenService.bacaTokenSesi(`${pPart}.pendek`), null);
    const flippedSig = (sPart[0] === 'A' ? 'B' : 'A') + sPart.slice(1);
    assert.equal(tokenService.bacaTokenSesi(`${pPart}.${flippedSig}`), null);

    // Path 4: Token kedaluwarsa (AUTH_TTL_MS negatif)
    const expiredSvc = security.createTokenService({
      AUTH_SECRET: 'kunci-uji-whitebox-super-aman',
      AUTH_TTL_MS: -5000,
    });
    const { token: expToken } = expiredSvc.buatTokenSesi(user);
    assert.equal(tokenService.bacaTokenSesi(expToken), null);

    // Path 5: Payload bertanda tangan sah namun bukan JSON valid (catch branch)
    const rawNonJson = Buffer.from('{bukan-json').toString('base64url');
    const validSigForBadJson = crypto
      .createHmac('sha256', 'kunci-uji-whitebox-super-aman')
      .update(rawNonJson)
      .digest('base64url');
    assert.equal(tokenService.bacaTokenSesi(`${rawNonJson}.${validSigForBadJson}`), null);
  });
});

/* ============================================================================
 * WB-03: White Box Testing — backend/services/corpusSimilarity.js
 * ========================================================================== */
describe('WB-03: White Box — Algoritma Korpus Internal (backend/services/corpusSimilarity.js)', () => {
  it('WB-03.1: normalisasiTeks, tokenisasiKata, hitungHashTeks, dan potongTeksKorpus', () => {
    assert.equal(normalisasiTeks('  Café, Sistem-Deteksi!!  2026\n'), 'cafe sistem deteksi 2026');
    assert.deepEqual(tokenisasiKata(''), []);
    assert.deepEqual(tokenisasiKata('Satu, Dua! Tiga.'), ['satu', 'dua', 'tiga']);
    assert.equal(hitungHashTeks('Halo Dunia!'), hitungHashTeks('halo   dunia'));

    const teksPanjang = 'a'.repeat(205000);
    assert.equal(potongTeksKorpus(teksPanjang).length, 200000);
    assert.equal(potongTeksKorpus('pendek\r\nbaris'), 'pendek\nbaris');
  });

  it('WB-03.2: analisisKemiripanKorpus menempuh seluruh basis path (kosong, identik, revisi sendiri, parsial, di bawah ambang)', () => {
    const teksDasar = 'Penelitian ini merancang sistem deteksi plagiarisme proposal tugas akhir '
      + 'berbasis kecerdasan buatan dan pencocokan n-gram korpus internal untuk meningkatkan '
      + 'integritas karya ilmiah mahasiswa di lingkungan perguruan tinggi secara akurat dan terukur.';

    const teksParsial = 'Penelitian ini merancang sistem deteksi plagiarisme proposal tugas akhir '
      + 'berbasis kecerdasan buatan. Bagian selanjutnya membahas metode evaluasi keamanan jaringan '
      + 'komputer lokal, manajemen basis data terdistribusi, serta optimasi performa antarmuka.';

    const teksBerbeda = 'Analisis curah hujan musiman pada lahan pertanian dataran tinggi menggunakan '
      + 'sensor kelembaban tanah otomatis serta pemantauan irigasi tetes berbasis mikrokontroler.';

    const docs = [
      // Kandidat teks kosong -> dilewati
      { dokumen_id: 'DOC-EMPTY', user_id: 'USR-2', judul: 'Kosong', teks_lengkap: '   ' },
      // Kandidat < 4 kata -> dilewati
      { dokumen_id: 'DOC-SHORT', user_id: 'USR-2', judul: 'Pendek', teks_lengkap: 'hanya tiga kata' },
      // Kandidat identik milik pengguna SENDIRI -> revisi_sendiri, tidak menaikkan skor_korpus
      { dokumen_id: 'DOC-SELF', user_id: 'USR-1', user_email: 'mhs1@example.com', judul: 'Revisi Sendiri', teks_lengkap: teksDasar },
      // Kandidat identik milik pengguna LAIN -> skor_korpus 100%
      { dokumen_id: 'DOC-OTHER-EXACT', user_id: 'USR-2', judul: 'Milik Orang Lain', teks_lengkap: teksDasar },
      // Kandidat parsial milik pengguna LAIN -> n-gram shingling overlap > 5%
      { dokumen_id: 'DOC-OTHER-PARTIAL', user_id: 'USR-3', judul: 'Parsial Lain', teks_lengkap: teksParsial },
      // Kandidat berbeda total -> irisan === 0 -> dilewati
      { dokumen_id: 'DOC-DIFF', user_id: 'USR-4', judul: 'Beda Total', teks_lengkap: teksBerbeda },
    ];

    const mockDbEmpty = { listCorpusDocuments: () => [] };
    const svcEmpty = createCorpusSimilarityService({ db: mockDbEmpty });

    // Path 1: Teks kosong atau korpus kosong
    const resKosong = svcEmpty.analisisKemiripanKorpus({ teks: '', userId: 'USR-1' });
    assert.equal(resKosong.skor_korpus, 0);
    assert.equal(resKosong.total_dokumen_pembanding, 0);

    // Path 2..6: Korpus berisi berbagai kandidat
    const svc = createCorpusSimilarityService({ db: { listCorpusDocuments: () => docs } });
    const hasil = svc.analisisKemiripanKorpus({ teks: teksDasar, userId: 'USR-1' });

    assert.equal(hasil.total_dokumen_pembanding, docs.length);
    assert.equal(hasil.skor_korpus, 100);
    assert.equal(hasil.skor_revisi_sendiri, 100);
    assert.equal(hasil.revisi_sendiri.length, 1);
    assert.equal(hasil.revisi_sendiri[0].dokumen_id, 'DOC-SELF');
    assert.equal(hasil.jumlah_dokumen_cocok, 2); // EXACT + PARTIAL (DIFF & EMPTY & SHORT dilewati)
    assert.equal(hasil.dokumen_cocok[0].dokumen_id, 'DOC-OTHER-EXACT');
    assert.equal(hasil.dokumen_cocok[1].dokumen_id, 'DOC-OTHER-PARTIAL');
    assert.ok(hasil.dokumen_cocok[1].persentase >= 5 && hasil.dokumen_cocok[1].persentase < 100);

    // Uji fallback pencocokan same-user menggunakan userEmail (tanpa userId)
    const hanyaSelf = createCorpusSimilarityService({
      db: { listCorpusDocuments: () => [docs[2]] },
    });
    const hasilEmail = hanyaSelf.analisisKemiripanKorpus({
      teks: teksDasar,
      userId: null,
      userEmail: 'MHS1@EXAMPLE.COM',
    });
    assert.equal(hasilEmail.skor_korpus, 0);
    assert.equal(hasilEmail.skor_revisi_sendiri, 100);
  });

  it('WB-03.3: gabungkanDenganAnalisisLlm menaikkan skor hybrid, menyembunyikan sumber saat tampilSumber=false, dan deduplikasi temuan', () => {
    const svc = createCorpusSimilarityService({ db: { listCorpusDocuments: () => [] } });
    const analisisLlm = {
      overall_similarity_score: 20,
      classification_level: 'Sedang',
      flagged_passages: [
        { text: 'Kutipan identik yang sama persis', similarity_percentage: 70, source_reference: 'Jurnal A' },
        { text: 'Kutipan unik hanya dari LLM', similarity_percentage: 45, source_reference: 'Buku B' },
      ],
    };
    const corpus = {
      total_dokumen_pembanding: 3,
      skor_korpus: 82,
      skor_revisi_sendiri: 15,
      jumlah_dokumen_cocok: 1,
      dokumen_cocok: [
        {
          dokumen_id: 'DOC-99',
          judul: 'Skripsi Rahasia',
          jenis_dokumen: 'Laporan Tugas Akhir',
          persentase: 82,
          kutipan_cocok: [
            { text: 'Kutipan identik yang sama persis', similarity_percentage: 82 },
          ],
        },
      ],
      revisi_sendiri: [],
    };
    const klasifikasi = (skor) => (skor >= 50 ? 'Tinggi' : skor >= 20 ? 'Sedang' : 'Rendah');

    // Cabang tampilSumber = true & skorKorpus > skorLlm
    const { analisisGabungan, ringkasanKorpus } = svc.gabungkanDenganAnalisisLlm({
      analisis: analisisLlm,
      corpus,
      klasifikasiFn: klasifikasi,
      tampilSumber: true,
    });
    assert.equal(analisisGabungan.overall_similarity_score, 82);
    assert.equal(analisisGabungan.classification_level, 'Tinggi');
    assert.equal(ringkasanKorpus.dinaikkan_oleh_korpus, true);
    // Deduplikasi: 1 dari korpus + 1 unik dari LLM = 2 (bukan 3)
    assert.equal(analisisGabungan.flagged_passages.length, 2);
    assert.match(analisisGabungan.flagged_passages[0].source_reference, /Dokumen Internal/);

    // Cabang tampilSumber = false -> menyembunyikan judul & source_reference
    const tersembunyi = svc.gabungkanDenganAnalisisLlm({
      analisis: analisisLlm,
      corpus,
      klasifikasiFn: klasifikasi,
      tampilSumber: false,
    });
    assert.equal(tersembunyi.analisisGabungan.flagged_passages[0].source_reference, null);
    assert.equal(tersembunyi.analisisGabungan.flagged_passages[1].source_reference, null);
    assert.equal(
      tersembunyi.ringkasanKorpus.dokumen_cocok[0].judul,
      'Dokumen Internal (Sumber Disembunyikan)',
    );
  });
});

/* ============================================================================
 * WB-04: White Box Testing — backend/services/aiConfig.js
 * ========================================================================== */
describe('WB-04: White Box — Konfigurasi AI & Klasifikasi Skor (backend/services/aiConfig.js)', () => {
  let savedConfig = null;
  const mockDb = {
    getAiConfig: () => savedConfig,
    hasAiConfig: () => savedConfig !== null,
    saveAiConfig: (cfg) => { savedConfig = { ...cfg }; },
  };
  const config = loadConfig({ LLM_API_KEY: '', LLM_PROVIDER: 'openai', LLM_MODEL_NAME: 'gpt-4o-mini' });
  const aiSvc = createAiConfigService({ config, db: mockDb });

  it('WB-04.1: klasifikasiIndikasi menguji tepat di batas dan semua 3 cabang (Rendah, Sedang, Tinggi)', () => {
    savedConfig = null; // default ambangSedang=20, ambangTinggi=50
    assert.equal(aiSvc.klasifikasiIndikasi(0), 'Rendah');
    assert.equal(aiSvc.klasifikasiIndikasi(19), 'Rendah');
    assert.equal(aiSvc.klasifikasiIndikasi(20), 'Sedang');
    assert.equal(aiSvc.klasifikasiIndikasi(49), 'Sedang');
    assert.equal(aiSvc.klasifikasiIndikasi(50), 'Tinggi');
    assert.equal(aiSvc.klasifikasiIndikasi(100), 'Tinggi');
  });

  it('WB-04.2: updateKonfigAi menguji semua cabang validasi error dan penyimpanan valid', () => {
    savedConfig = null;
    // Penyedia tidak valid
    assert.throws(() => aiSvc.updateKonfigAi({ penyedia: 'tidak-ada' }, 'admin@example.com'), AppError);
    // Model terlalu pendek (< 2) dan terlalu panjang (> 80)
    assert.throws(() => aiSvc.updateKonfigAi({ model: 'a' }, 'admin@example.com'), AppError);
    assert.throws(() => aiSvc.updateKonfigAi({ model: 'x'.repeat(81) }, 'admin@example.com'), AppError);
    // Endpoint bukan http/https
    assert.throws(() => aiSvc.updateKonfigAi({ endpoint: 'ftp://contoh.com' }, 'admin@example.com'), AppError);
    // API key < 8 karakter
    assert.throws(() => aiSvc.updateKonfigAi({ apiKey: '1234567' }, 'admin@example.com'), AppError);
    // Aktif tanpa API key untuk non-ollama
    assert.throws(() => aiSvc.updateKonfigAi({ aktif: true, penyedia: 'openai' }, 'admin@example.com'), AppError);
    // Angka bukan numerik & di luar rentang
    assert.throws(() => aiSvc.updateKonfigAi({ suhu: 'panas' }, 'admin@example.com'), AppError);
    assert.throws(() => aiSvc.updateKonfigAi({ suhu: 1.5 }, 'admin@example.com'), AppError);
    // ambangTinggi <= ambangSedang
    assert.throws(() => aiSvc.updateKonfigAi({ ambangSedang: 40, ambangTinggi: 40 }, 'admin@example.com'), AppError);

    // Penyimpanan valid dengan Ollama tanpa API key -> diizinkan
    const resOllama = aiSvc.updateKonfigAi({
      aktif: true,
      penyedia: 'ollama',
      model: 'llama3.1',
      endpoint: 'http://localhost:11434/v1/',
      ambangSedang: 25,
      ambangTinggi: 60,
    }, 'admin@example.com');
    assert.equal(resOllama.aktif, true);
    assert.equal(resOllama.endpoint, 'http://localhost:11434/v1');
    assert.equal(aiSvc.llmSiap(), true);
    assert.equal(aiSvc.hostLLM(), 'localhost:11434');
    assert.equal(aiSvc.klasifikasiIndikasi(24), 'Rendah');
    assert.equal(aiSvc.klasifikasiIndikasi(25), 'Sedang');
    assert.equal(aiSvc.klasifikasiIndikasi(60), 'Tinggi');

    // Simpan Gemini dengan API key valid, lalu update dengan masked key (tidak menimpa) dan null (hapus)
    const resGemini = aiSvc.updateKonfigAi({
      aktif: true,
      penyedia: 'gemini',
      apiKey: 'AIzaSyTestKey12345',
    }, 'admin@example.com');
    assert.equal(resGemini.apiKey, '********2345');
    assert.equal(aiSvc.penyediaEfektif(), 'gemini');

    aiSvc.updateKonfigAi({ apiKey: '********2345' }, 'admin@example.com');
    assert.equal(savedConfig.apiKey, 'AIzaSyTestKey12345');

    aiSvc.updateKonfigAi({ aktif: false, apiKey: null }, 'admin@example.com');
    assert.equal(savedConfig.apiKey, '');
  });
});

/* ============================================================================
 * WB-05: White Box Testing — backend/services/extractor.js
 * ========================================================================== */
describe('WB-05: White Box — Ekstraksi & Validasi Berkas (backend/services/extractor.js)', () => {
  let tmpDir;
  const config = loadConfig();
  const extractor = createExtractorService(config);

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-wb-ext-'));
  });

  after(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('WB-05.1: rapikanTeks dan hitungKata membersihkan spasi, NBSP, dan newline berlebih', () => {
    assert.equal(extractor.rapikanTeks('Halo\u00a0\t  dunia\r\n\r\n\r\nbaru  '), 'Halo dunia\n\nbaru');
    assert.equal(extractor.hitungKata(''), 0);
    assert.equal(extractor.hitungKata('satu dua   tiga\nempat'), 4);
  });

  it('WB-05.2: ekstraksiTeksDokumen menguji seluruh cabang error dan sukses PDF', async () => {
    // 1. Format tidak didukung (.txt)
    const txtPath = path.join(tmpDir, 'catatan.txt');
    fs.writeFileSync(txtPath, 'isi teks biasa');
    await assert.rejects(
      () => extractor.ekstraksiTeksDokumen(txtPath, 'text/plain', 'catatan.txt'),
      (err) => err instanceof AppError && err.statusCode === 400,
    );

    // 2. Magic bytes PDF palsu
    const fakePdf = path.join(tmpDir, 'palsu.pdf');
    fs.writeFileSync(fakePdf, 'BUKAN PDF VALID');
    await assert.rejects(
      () => extractor.ekstraksiTeksDokumen(fakePdf, 'application/pdf', 'palsu.pdf'),
      (err) => err instanceof AppError && err.detail?.validasi === 'magic_bytes',
    );

    // 3. Magic bytes DOCX palsu
    const fakeDocx = path.join(tmpDir, 'palsu.docx');
    fs.writeFileSync(fakeDocx, 'BUKAN ZIP DOCX');
    await assert.rejects(
      () => extractor.ekstraksiTeksDokumen(
        fakeDocx,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'palsu.docx',
      ),
      (err) => err instanceof AppError && err.detail?.validasi === 'magic_bytes',
    );

    // 4. PDF valid tetapi jumlah kata < MIN_KATA_TEREKSTRAKSI (10 kata)
    // Catatan: pdf-parse v2 menyisipkan penanda halaman "-- 1 of 1 --" (5 token),
    // sehingga 3 kata konten + 5 token penanda = 8 kata (< 10 -> ditolak).
    const shortPdf = path.join(tmpDir, 'pendek.pdf');
    fs.writeFileSync(shortPdf, buatPdfMinimal('Hanya tiga kata'));
    await assert.rejects(
      () => extractor.ekstraksiTeksDokumen(shortPdf, 'application/pdf', 'pendek.pdf'),
      (err) => err instanceof AppError && err.statusCode === 400 && err.detail?.jumlah_kata < 10,
    );

    // 5. PDF rusak (lolos magic bytes %PDF- tapi struktur corrupt -> catch branch)
    const corruptPdf = path.join(tmpDir, 'rusak.pdf');
    fs.writeFileSync(corruptPdf, '%PDF-1.4\n%%%CORRUPTED_DATA%%%');
    await assert.rejects(
      () => extractor.ekstraksiTeksDokumen(corruptPdf, 'application/pdf', 'rusak.pdf'),
      (err) => err instanceof AppError && err.statusCode === 400,
    );

    // 6. PDF valid >= 10 kata -> sukses + ringkasEkstraksi
    const validPdf = path.join(tmpDir, 'valid.pdf');
    const kalimat = 'Proposal tugas akhir ini membahas pengujian perangkat lunak metode white box dan black box secara sistematis.';
    fs.writeFileSync(validPdf, buatPdfMinimal(kalimat));
    const hasil = await extractor.ekstraksiTeksDokumen(validPdf, 'application/pdf', 'valid.pdf');
    assert.equal(hasil.format, 'pdf');
    assert.ok(hasil.kata >= 10);
    assert.equal(hasil.halaman, 1);

    const ringkas = extractor.ringkasEkstraksi(hasil);
    assert.equal(ringkas.format, 'pdf');
    assert.equal(ringkas.jumlah_kata, hasil.kata);
  });
});

/* ============================================================================
 * WB-06: White Box Testing — backend/services/payment.js
 * ========================================================================== */
describe('WB-06: White Box — Logika Langganan & Pembayaran (backend/services/payment.js)', () => {
  let tmpDir;
  let db;
  let config;
  let paymentSvc;
  let mhsUser;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-wb-pay-'));
    config = loadConfig({
      DATA_DIR: tmpDir,
      MIDTRANS_SERVER_KEY: 'SB-Mid-server-WBTEST',
      MIDTRANS_CLIENT_KEY: 'SB-Mid-client-WBTEST',
      FREE_QUOTA_PER_MONTH: '3',
    });
    db = createDatabase(config);
    const aiConfigService = createAiConfigService({ config, db });
    paymentSvc = createPaymentService({ config, db, aiConfigService });
    mhsUser = db.createUser({
      id: 'USR-WBPAY1',
      nama: 'Mahasiswa Bayar',
      nim: '11241002',
      email: 'wbpay@example.com',
      password_hash: security.hashPassword('Password123'),
      peran: config.PERAN_MAHASISWA,
      status: config.STATUS_AKTIF,
      dibuat: new Date().toISOString(),
      terakhir_masuk: null,
    });
  });

  after(() => {
    if (db) db.close();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('WB-06.1: isUserPremium menempuh semua 6 cabang kondisi', () => {
    const now = new Date('2026-12-06T00:00:00.000Z');
    assert.equal(paymentSvc.isUserPremium(null, now), false);
    assert.equal(paymentSvc.isUserPremium({ paket: 'Gratis', premium_berakhir: '2027-01-01T00:00:00.000Z' }, now), false);
    assert.equal(paymentSvc.isUserPremium({ paket: 'Premium', premium_berakhir: null }, now), false);
    assert.equal(paymentSvc.isUserPremium({ paket: 'Premium', premium_berakhir: 'bukan-tanggal' }, now), false);
    assert.equal(paymentSvc.isUserPremium({ paket: 'Premium', premium_berakhir: '2026-12-05T23:59:59.000Z' }, now), false);
    assert.equal(paymentSvc.isUserPremium({ paket: 'Premium', premium_berakhir: '2026-12-20T00:00:00.000Z' }, now), true);
  });

  it('WB-06.2: verifyMidtransSignature menguji SHA-512 valid, field kosong, panjang salah, dan hash salah', () => {
    const orderId = 'INV-20261206-TEST0001';
    const statusCode = '200';
    const grossAmount = '25000.00';
    const validSig = crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${config.MIDTRANS_SERVER_KEY}`)
      .digest('hex');

    assert.equal(paymentSvc.verifyMidtransSignature({ order_id: orderId, status_code: statusCode, gross_amount: grossAmount, signature_key: validSig }), true);
    assert.equal(paymentSvc.verifyMidtransSignature({ order_id: orderId }), false);
    assert.equal(paymentSvc.verifyMidtransSignature({ order_id: orderId, status_code: statusCode, gross_amount: grossAmount, signature_key: 'pendek' }), false);
    assert.equal(paymentSvc.verifyMidtransSignature({ order_id: orderId, status_code: statusCode, gross_amount: grossAmount, signature_key: '0'.repeat(128) }), false);
  });

  it('WB-06.3: handleMidtransWebhook menguji semua cabang status (expire, cancel, deny, capture+challenge, settlement + idempotency, gross mismatch)', async () => {
    const sign = (orderId, statusCode, grossAmount) => crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${config.MIDTRANS_SERVER_KEY}`)
      .digest('hex');

    // Buat transaksi manual di DB untuk simulasi state transisi webhook
    const tx = db.createTransaction({
      id: 'INV-20261206-WB000001',
      user_id: mhsUser.id,
      paket_kode: 'premium_bulanan',
      paket_nama: 'Premium Bulanan',
      nominal: 25000,
      durasi_hari: 30,
      metode: 'midtrans',
      status: STATUS_TX.PENDING,
      kadaluarsa_pada: new Date(Date.now() + 3600_000).toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Cabang gross_amount tidak cocok -> AppError 400
    assert.throws(() => paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '99999.00',
      transaction_status: 'settlement',
      signature_key: sign(tx.id, '200', '99999.00'),
    }), (err) => err instanceof AppError && err.statusCode === 400);

    // Cabang capture + fraud_status challenge -> tetap pending
    const resChallenge = paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'capture',
      fraud_status: 'challenge',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resChallenge.transaction.status, STATUS_TX.PENDING);

    // Cabang expire -> expired
    const resExpire = paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'expire',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resExpire.transaction.status, STATUS_TX.EXPIRED);

    // Cabang deny -> rejected
    const resDeny = paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'deny',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resDeny.transaction.status, STATUS_TX.REJECTED);

    // Cabang cancel -> cancelled
    const resCancel = paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'cancel',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resCancel.transaction.status, STATUS_TX.CANCELLED);

    // Cabang settlement -> paid + aktifkan Premium
    const resPaid = paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'settlement',
      payment_type: 'qris',
      transaction_id: 'mid-ext-1',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resPaid.transaction.status, STATUS_TX.PAID);
    assert.equal(resPaid.alreadyPaid, false);
    assert.equal(paymentSvc.isUserPremium(resPaid.user), true);

    // Cabang idempotent: webhook settlement kedua tidak memperpanjang ulang
    const resIdem = paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'settlement',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resIdem.alreadyPaid, true);
    assert.equal(resIdem.user.premium_berakhir, resPaid.user.premium_berakhir);
  });

  it('WB-06.4: adminUpdateUserSubscription & getSubscriptionStatus (Gratis, kuota habis, Premium, Admin)', () => {
    const admin = { email: 'admin@example.com', peran: config.PERAN_ADMIN };

    // Target tidak ditemukan -> 404
    assert.throws(
      () => paymentSvc.adminUpdateUserSubscription(admin, 'USR-TIDAK-ADA', { paket: 'Premium' }),
      (err) => err instanceof AppError && err.statusCode === 404,
    );
    // Paket invalid -> 400
    assert.throws(
      () => paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Enterprise' }),
      (err) => err instanceof AppError && err.statusCode === 400,
    );

    // Reset ke Gratis
    const uGratis = paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Gratis' });
    assert.equal(uGratis.paket, 'Gratis');
    const stGratis = paymentSvc.getSubscriptionStatus(uGratis);
    assert.equal(stGratis.unlimited, false);
    assert.equal(stGratis.kuota_bulanan, 3);
    assert.equal(stGratis.kuota_habis, false);

    // Aktifkan Premium 30 hari, lalu perpanjang 10 hari (harus terakumulasi)
    const uPrem1 = paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Premium', durasi_hari: 30 });
    const uPrem2 = paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Premium', durasi_hari: 10 });
    const diffHari = Math.round(
      (new Date(uPrem2.premium_berakhir).getTime() - new Date(uPrem1.premium_berakhir).getTime())
      / (24 * 3600 * 1000),
    );
    assert.equal(diffHari, 10);

    const stPrem = paymentSvc.getSubscriptionStatus(uPrem2);
    assert.equal(stPrem.is_premium, true);
    assert.equal(stPrem.unlimited, true);
    assert.ok(stPrem.sisa_hari >= 39);

    const stAdmin = paymentSvc.getSubscriptionStatus({ id: 'USR-ADM', peran: config.PERAN_ADMIN, paket: 'Gratis' });
    assert.equal(stAdmin.is_admin, true);
    assert.equal(stAdmin.unlimited, true);
  });
});

/* ============================================================================
 * WB-07: White Box Testing — Middleware Auth & Rate Limiter
 * ========================================================================== */
describe('WB-07: White Box — Middleware Auth & Rate Limiter', () => {
  it('WB-07.1: ambilTokenPermintaan memprioritaskan Bearer > x-auth-token > Cookie', () => {
    const fakeReq = (headers) => ({ get: (k) => headers[k.toLowerCase()] || '' });

    assert.equal(ambilTokenPermintaan(fakeReq({ authorization: 'Bearer tok-bearer', 'x-auth-token': 'tok-x' })), 'tok-bearer');
    assert.equal(ambilTokenPermintaan(fakeReq({ 'x-auth-token': 'tok-x', cookie: `${SESSION_COOKIE_NAME}=tok-c` })), 'tok-x');
    assert.equal(ambilTokenPermintaan(fakeReq({ cookie: `foo=bar; ${SESSION_COOKIE_NAME}=tok-cookie` })), 'tok-cookie');
    assert.equal(ambilTokenPermintaan(fakeReq({})), '');
  });

  it('WB-07.2: wajibLogin & wajibAdmin menempuh semua cabang penolakan dan penerimaan', () => {
    const cfg = loadConfig({ AUTH_SECRET: 'wb-auth-secret' });
    const tokenService = security.createTokenService(cfg);
    const activeUser = { id: 'USR-A', nama: 'Aktif', email: 'a@example.com', peran: 'Mahasiswa', status: 'Aktif' };
    const inactiveUser = { id: 'USR-N', nama: 'Nonaktif', email: 'n@example.com', peran: 'Mahasiswa', status: 'Nonaktif' };

    const revoked = new Set();
    const users = new Map([['USR-A', activeUser], ['USR-N', inactiveUser]]);
    const mockDb = {
      isTokenRevoked: (h) => revoked.has(h),
      findUserById: (id) => users.get(id) || null,
    };

    const { wajibLogin, wajibAdmin } = createAuthMiddleware({ config: cfg, db: mockDb, tokenService });
    const runMw = (mw, req) => {
      let calledErr = null;
      let calledNext = false;
      mw(req, {}, (err) => { calledNext = true; calledErr = err || null; });
      return { calledNext, calledErr };
    };
    const mkReq = (tok) => ({ get: (h) => (h.toLowerCase() === 'authorization' && tok ? `Bearer ${tok}` : '') });

    // 1. Tanpa token -> 401
    assert.equal(runMw(wajibLogin, mkReq('')).calledErr.statusCode, 401);

    // 2. Token valid milik user aktif -> lulus
    const { token: tokAktif } = tokenService.buatTokenSesi(activeUser);
    const reqAktif = mkReq(tokAktif);
    assert.equal(runMw(wajibLogin, reqAktif).calledErr, null);
    assert.equal(reqAktif.pengguna.id, 'USR-A');

    // 3. Token sudah di-revoke -> 401
    revoked.add(security.hashToken(tokAktif));
    assert.equal(runMw(wajibLogin, mkReq(tokAktif)).calledErr.statusCode, 401);

    // 4. User nonaktif -> 403
    const { token: tokNonaktif } = tokenService.buatTokenSesi(inactiveUser);
    assert.equal(runMw(wajibLogin, mkReq(tokNonaktif)).calledErr.statusCode, 403);

    // 5. User sudah dihapus dari DB -> 401
    const { token: tokDeleted } = tokenService.buatTokenSesi({ id: 'USR-GONE', nama: 'G', email: 'g@e.com', peran: 'Mahasiswa' });
    assert.equal(runMw(wajibLogin, mkReq(tokDeleted)).calledErr.statusCode, 401);

    // 6. wajibAdmin: Mahasiswa -> 403, Administrator -> lulus
    assert.equal(runMw(wajibAdmin, { pengguna: activeUser }).calledErr.statusCode, 403);
    assert.equal(runMw(wajibAdmin, { pengguna: { peran: cfg.PERAN_ADMIN } }).calledErr, null);
  });

  it('WB-07.3: createRateLimiter menguji mode disabled, batas tepat max, melebihi max (429), dan reset', () => {
    const mkRes = () => {
      const headers = {};
      let statusCode = 200;
      let jsonBody = null;
      return {
        headers,
        get statusCode() { return statusCode; },
        get jsonBody() { return jsonBody; },
        setHeader(k, v) { headers[k] = v; },
        status(c) { statusCode = c; return this; },
        json(b) { jsonBody = b; return this; },
      };
    };

    // Cabang disabled = true
    const disabledLimiter = createRateLimiter({ max: 1, disabled: true });
    let nextCalled = 0;
    disabledLimiter({ ip: '1.1.1.1' }, mkRes(), () => { nextCalled += 1; });
    disabledLimiter({ ip: '1.1.1.1' }, mkRes(), () => { nextCalled += 1; });
    assert.equal(nextCalled, 2);
    disabledLimiter.stop();

    // Cabang normal: max = 2 -> req 1 & 2 lulus, req 3 ditolak HTTP 429
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2 });
    const req = { ip: '127.0.0.9' };
    let passed = 0;

    const r1 = mkRes();
    limiter(req, r1, () => { passed += 1; });
    assert.equal(passed, 1);
    assert.equal(r1.headers['X-RateLimit-Remaining'], '1');

    const r2 = mkRes();
    limiter(req, r2, () => { passed += 1; });
    assert.equal(passed, 2);
    assert.equal(r2.headers['X-RateLimit-Remaining'], '0');

    const r3 = mkRes();
    limiter(req, r3, () => { passed += 1; });
    assert.equal(passed, 2);
    assert.equal(r3.statusCode, 429);
    assert.ok(Number(r3.headers['Retry-After']) >= 1);

    // Reset mengosongkan bucket -> permintaan berikutnya lulus kembali
    limiter.reset();
    const r4 = mkRes();
    limiter(req, r4, () => { passed += 1; });
    assert.equal(passed, 3);
    limiter.stop();
  });
});
