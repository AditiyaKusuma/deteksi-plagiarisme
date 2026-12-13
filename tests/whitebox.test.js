'use strict';

process.env.NODE_ENV = 'test';
process.env.SKIP_DOTENV = 'true';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadConfig, strukturUntukJenis } = require('../backend/config');
const { createDatabase } = require('../backend/db/sqlite');
const helpers = require('../backend/utils/helpers');
const security = require('../backend/utils/security');
const { AppError } = require('../backend/utils/errors');
const {
  createCorpusSimilarityService,
  bersihkanTeksUntukAnalisis,
  ekstrakKataBermakna,
  normalisasiTeks,
  tokenisasiKata,
  hitungHashTeks,
  potongTeksKorpus,
} = require('../backend/services/corpusSimilarity');
const { createAiConfigService } = require('../backend/services/aiConfig');
const { createLlmService } = require('../backend/services/llm');
const {
  createExternalReferencesService,
  ekstrakKueriKunci,
} = require('../backend/services/externalReferences');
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

  it('WB-03.4: bersihkanTeksUntukAnalisis memangkas Daftar Pustaka & kutipan langsung untuk menghilangkan false positive', () => {
    const kutipanBersama = '"Kecerdasan buatan merupakan cabang ilmu komputer yang mempelajari otomasi perilaku cerdas pada mesin komputasi modern."';
    const daftarPustakaBersama = [
      'Daftar Pustaka',
      'Russell, S., & Norvig, P. (2021). Artificial Intelligence: A Modern Approach. Pearson Education.',
      'Goodfellow, I., Bengio, Y., & Courville, A. (2016). Deep Learning. MIT Press.',
      'Jurafsky, D., & Martin, J. H. (2024). Speech and Language Processing. Stanford University.',
    ].join('\n');

    const dok1 = [
      'Penelitian ini membahas sistem informasi manajemen perpustakaan digital untuk sekolah dasar negeri di kota besar.',
      `Menurut pakar terdahulu, ${kutipanBersama}`,
      'Pengembangan aplikasi memakai arsitektur web responsif dengan basis data relasional.',
      '',
      daftarPustakaBersama,
    ].join('\n');

    const dok2 = [
      'Kajian ini berfokus pada optimasi jaringan sensor nirkabel untuk pemantauan kualitas udara di kawasan industri.',
      `Sejalan dengan definisi tersebut, ${kutipanBersama}`,
      'Pengujian lapangan dilakukan memakai mikrokontroler hemat daya pada lima titik pengukuran.',
      '',
      daftarPustakaBersama,
    ].join('\n');

    // Uji helper langsung termasuk tanda petik tak berpasangan
    const teksPetikTakBerpasangan = 'Kalimat awal "kutipan sah pertama" lalu ada "tanda petik tak tertutup sampai akhir kalimat tetap aman.';
    const cleanedPetik = bersihkanTeksUntukAnalisis(teksPetikTakBerpasangan, {
      abaikanDaftarPustaka: false,
      abaikanKutipan: true,
    });
    assert.equal(cleanedPetik.jumlah_kutipan_dihapus, 1);
    assert.ok(cleanedPetik.teks.includes('tetap aman'));

    const svc = createCorpusSimilarityService({
      db: {
        listCorpusDocuments: () => [
          { dokumen_id: 'DOC-FP-1', user_id: 'USR-1', judul: 'Dokumen Pembanding', teks_lengkap: dok1 },
        ],
      },
    });

    // Tanpa pengecualian -> muncul false positive tinggi dari Daftar Pustaka + kutipan langsung
    const tanpaFilter = svc.analisisKemiripanKorpus({
      teks: dok2,
      userId: 'USR-2',
      abaikanDaftarPustaka: false,
      abaikanKutipan: false,
    });
    assert.ok(tanpaFilter.skor_korpus >= 30, `Seharusnya ada false positive signifikan, dapat ${tanpaFilter.skor_korpus}%`);

    // Dengan pengecualian aktif -> false positive hilang sepenuhnya (0%)
    const denganFilter = svc.analisisKemiripanKorpus({
      teks: dok2,
      userId: 'USR-2',
      abaikanDaftarPustaka: true,
      abaikanKutipan: true,
    });
    assert.equal(denganFilter.skor_korpus, 0);
    assert.equal(denganFilter.filter_pengecualian.daftar_pustaka_dipangkas, true);
    assert.equal(denganFilter.filter_pengecualian.jumlah_kutipan_dihapus, 1);
  });

  it('WB-03.5: deteksi parafrase ringan menangkap susunan kata berbeda, menolak kalimat pendek (< 6 kata bermakna), dan menjaga revisi_sendiri', () => {
    const kalimatAsli = 'Penelitian merancang sistem deteksi plagiarisme proposal tugas akhir berbasis kecerdasan buatan meningkatkan integritas akademik mahasiswa perguruan tinggi.';
    // Susunan kata diparafrase tanpa urutan 4-gram identik agar murni terdeteksi sebagai parafrase
    const kalimatParafrase = 'Integritas mahasiswa di perguruan tinggi secara akademik ditingkatkan melalui kecerdasan buatan dalam sistem untuk deteksi plagiarisme pada proposal serta tugas akhir penelitian.';
    const kalimatPendekA = 'Sistem aplikasi web kampus modern.';
    const kalimatPendekB = 'Kampus modern web aplikasi sistem.';

    assert.ok(ekstrakKataBermakna(kalimatPendekA).length < 6);
    assert.ok(ekstrakKataBermakna(kalimatParafrase).length >= 6);

    const svc = createCorpusSimilarityService({
      db: {
        listCorpusDocuments: () => [
          { dokumen_id: 'DOC-ORIG', user_id: 'USR-1', judul: 'Asli Orang Lain', teks_lengkap: kalimatAsli },
          { dokumen_id: 'DOC-SHORT-ORIG', user_id: 'USR-3', judul: 'Kalimat Pendek', teks_lengkap: kalimatPendekA },
        ],
      },
    });

    // Pengguna lain melakukan parafrase -> terdeteksi dengan tipe 'parafrase' & menaikkan skor_korpus
    const hasilPara = svc.analisisKemiripanKorpus({ teks: kalimatParafrase, userId: 'USR-2' });
    assert.ok(hasilPara.skor_korpus >= 50, `Skor parafrase seharusnya >= 50%, dapat ${hasilPara.skor_korpus}%`);
    assert.equal(hasilPara.jumlah_dokumen_cocok, 1);
    assert.equal(hasilPara.dokumen_cocok[0].dokumen_id, 'DOC-ORIG');
    assert.equal(hasilPara.dokumen_cocok[0].tipe_kecocokan, 'parafrase');
    assert.ok(hasilPara.dokumen_cocok[0].kutipan_cocok.some((q) => q.tipe === 'parafrase'));

    // Kalimat pendek (< 6 kata bermakna) TIDAK boleh memicu false positive parafrase
    const hasilPendek = svc.analisisKemiripanKorpus({ teks: kalimatPendekB, userId: 'USR-2' });
    assert.equal(hasilPendek.skor_korpus, 0);
    assert.equal(hasilPendek.jumlah_dokumen_cocok, 0);

    // Pemilik yang sama (USR-1) melakukan parafrase pada dokumennya sendiri -> masuk revisi_sendiri, skor_korpus = 0
    const hasilSelf = svc.analisisKemiripanKorpus({ teks: kalimatParafrase, userId: 'USR-1' });
    assert.equal(hasilSelf.skor_korpus, 0);
    assert.ok(hasilSelf.skor_revisi_sendiri >= 50);
    assert.equal(hasilSelf.revisi_sendiri.length, 1);
  });

  it('WB-03.6: cache token/shingle korpus mempercepat evaluasi ulang, mendukung mode async, dan otomatis ter-invalidasi saat dokumen dihapus', async () => {
    let version = 1;
    let docs = [
      {
        dokumen_id: 'DOC-CACHE-1',
        user_id: 'USR-1',
        judul: 'Dokumen Korpus Pertama',
        teks_lengkap: 'Sistem deteksi plagiarisme proposal tugas akhir berbasis kecerdasan buatan dan perbandingan n-gram korpus internal.',
      },
      {
        dokumen_id: 'DOC-CACHE-2',
        user_id: 'USR-3',
        judul: 'Dokumen Korpus Kedua',
        teks_lengkap: 'Optimasi sistem irigasi tetes berbasis sensor kelembaban tanah pada pertanian hortikultura modern.',
      },
    ];

    const mockDb = {
      listCorpusDocuments: () => docs,
      getCorpusVersion: () => version,
    };

    const svc = createCorpusSimilarityService({ db: mockDb });
    const teksUji = 'Sistem deteksi plagiarisme proposal tugas akhir berbasis kecerdasan buatan dan perbandingan n-gram korpus internal.';

    // Panggilan pertama -> cache miss untuk 2 dokumen
    const r1 = svc.analisisKemiripanKorpus({ teks: teksUji, userId: 'USR-2' });
    assert.equal(r1.skor_korpus, 100);
    const stat1 = svc.getCacheStats();
    assert.equal(stat1.size, 2);
    assert.equal(stat1.misses, 2);
    assert.equal(stat1.hits, 0);

    // Panggilan kedua (mode async non-blocking) -> cache hit untuk 2 dokumen yang sama
    const r2 = await svc.analisisKemiripanKorpusAsync({ teks: teksUji, userId: 'USR-2' });
    assert.equal(r2.skor_korpus, 100);
    const stat2 = svc.getCacheStats();
    assert.equal(stat2.hits, 2);
    assert.equal(stat2.misses, 2);

    // Hapus DOC-CACHE-1 dan naikkan corpusVersion -> entri terhapus otomatis dibuang dari cache
    docs = [docs[1]];
    version += 1;
    const r3 = await svc.analisisKemiripanKorpusAsync({ teks: teksUji, userId: 'USR-2' });
    assert.equal(r3.skor_korpus, 0);
    assert.equal(svc.getCacheStats().size, 1);

    // Invalidasi manual juga membersihkan cache
    svc.invalidateCache('DOC-CACHE-2');
    assert.equal(svc.getCacheStats().size, 0);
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

  it('WB-04.1: klasifikasiIndikasi menguji tepat di batas dan semua 3 cabang (Rendah, Sedang, Tinggi)', async () => {
    savedConfig = null; // default ambangSedang=20, ambangTinggi=50
    assert.equal(await aiSvc.klasifikasiIndikasi(0), 'Rendah');
    assert.equal(await aiSvc.klasifikasiIndikasi(19), 'Rendah');
    assert.equal(await aiSvc.klasifikasiIndikasi(20), 'Sedang');
    assert.equal(await aiSvc.klasifikasiIndikasi(49), 'Sedang');
    assert.equal(await aiSvc.klasifikasiIndikasi(50), 'Tinggi');
    assert.equal(await aiSvc.klasifikasiIndikasi(100), 'Tinggi');
  });

  it('WB-04.2: updateKonfigAi menguji semua cabang validasi error dan penyimpanan valid', async () => {
    savedConfig = null;
    // Penyedia tidak valid
    await assert.rejects(() => aiSvc.updateKonfigAi({ penyedia: 'tidak-ada' }, 'admin@example.com'), AppError);
    // Model terlalu pendek (< 2) dan terlalu panjang (> 80)
    await assert.rejects(() => aiSvc.updateKonfigAi({ model: 'a' }, 'admin@example.com'), AppError);
    await assert.rejects(() => aiSvc.updateKonfigAi({ model: 'x'.repeat(81) }, 'admin@example.com'), AppError);
    // Endpoint bukan http/https
    await assert.rejects(() => aiSvc.updateKonfigAi({ endpoint: 'ftp://contoh.com' }, 'admin@example.com'), AppError);
    // API key < 8 karakter
    await assert.rejects(() => aiSvc.updateKonfigAi({ apiKey: '1234567' }, 'admin@example.com'), AppError);
    // Aktif tanpa API key untuk non-ollama
    await assert.rejects(() => aiSvc.updateKonfigAi({ aktif: true, penyedia: 'openai' }, 'admin@example.com'), AppError);
    // Angka bukan numerik & di luar rentang
    await assert.rejects(() => aiSvc.updateKonfigAi({ suhu: 'panas' }, 'admin@example.com'), AppError);
    await assert.rejects(() => aiSvc.updateKonfigAi({ suhu: 1.5 }, 'admin@example.com'), AppError);
    // ambangTinggi <= ambangSedang
    await assert.rejects(() => aiSvc.updateKonfigAi({ ambangSedang: 40, ambangTinggi: 40 }, 'admin@example.com'), AppError);

    // Penyimpanan valid dengan Ollama tanpa API key -> diizinkan (pada non-Vercel)
    const resOllama = await aiSvc.updateKonfigAi({
      aktif: true,
      penyedia: 'ollama',
      model: 'llama3.1',
      endpoint: 'http://localhost:11434/v1/',
      ambangSedang: 25,
      ambangTinggi: 60,
    }, 'admin@example.com');
    assert.equal(resOllama.aktif, true);
    assert.equal(resOllama.endpoint, 'http://localhost:11434/v1');
    assert.equal(await aiSvc.llmSiap(), true);
    assert.equal(await aiSvc.hostLLM(), 'localhost:11434');
    assert.equal(await aiSvc.klasifikasiIndikasi(24), 'Rendah');
    assert.equal(await aiSvc.klasifikasiIndikasi(25), 'Sedang');
    assert.equal(await aiSvc.klasifikasiIndikasi(60), 'Tinggi');

    // Simpan Gemini dengan API key valid, lalu update dengan masked key (tidak menimpa) dan null (hapus)
    const resGemini = await aiSvc.updateKonfigAi({
      aktif: true,
      penyedia: 'gemini',
      apiKey: 'AIzaSyTestKey12345',
    }, 'admin@example.com');
    assert.equal(resGemini.apiKey, '********2345');
    assert.equal(await aiSvc.penyediaEfektif(), 'gemini');

    await aiSvc.updateKonfigAi({ apiKey: '********2345' }, 'admin@example.com');
    assert.equal(savedConfig.apiKey, 'AIzaSyTestKey12345');

    await aiSvc.updateKonfigAi({ aktif: false, apiKey: null }, 'admin@example.com');
    assert.equal(savedConfig.apiKey, '');
  });

  it('WB-04.3: batas timeout LLM (5-120 detik / 1000-120000 ms) tidak dipotong paksa pada 30000 ms', async () => {
    // Validasi loadConfig LLM_TIMEOUT_MS
    assert.equal(loadConfig({ LLM_TIMEOUT_MS: '' }).LLM_TIMEOUT_MS, 60000);
    assert.equal(loadConfig({ LLM_TIMEOUT_MS: '500' }).LLM_TIMEOUT_MS, 1000);
    assert.equal(loadConfig({ LLM_TIMEOUT_MS: '90000' }).LLM_TIMEOUT_MS, 90000);
    assert.equal(loadConfig({ LLM_TIMEOUT_MS: '120000' }).LLM_TIMEOUT_MS, 120000);
    assert.equal(loadConfig({ LLM_TIMEOUT_MS: '999999' }).LLM_TIMEOUT_MS, 120000);

    // Validasi konfigLlm().timeoutMs mengikuti timeoutDetik * 1000 pada rentang 5000-120000 ms
    savedConfig = null;
    const cfg90 = loadConfig({ LLM_TIMEOUT_MS: '90000' });
    const ai90 = createAiConfigService({ config: cfg90, db: mockDb });
    assert.equal(ai90.konfigAiBawaan().timeout, 90);
    assert.equal((await ai90.konfigLlm()).timeoutDetik, 90);
    assert.equal((await ai90.konfigLlm()).timeoutMs, 90000);

    await aiSvc.updateKonfigAi({ timeout: 75 }, 'admin@example.com');
    assert.equal((await aiSvc.konfigLlm()).timeoutDetik, 75);
    assert.equal((await aiSvc.konfigLlm()).timeoutMs, 75000);

    await aiSvc.updateKonfigAi({ timeout: 120 }, 'admin@example.com');
    assert.equal((await aiSvc.konfigLlm()).timeoutDetik, 120);
    assert.equal((await aiSvc.konfigLlm()).timeoutMs, 120000);

    await aiSvc.updateKonfigAi({ timeout: 5 }, 'admin@example.com');
    assert.equal((await aiSvc.konfigLlm()).timeoutDetik, 5);
    assert.equal((await aiSvc.konfigLlm()).timeoutMs, 5000);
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
    await assert.rejects(() => paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '99999.00',
      transaction_status: 'settlement',
      signature_key: sign(tx.id, '200', '99999.00'),
    }), (err) => err instanceof AppError && err.statusCode === 400);

    // Cabang capture + fraud_status challenge -> tetap pending
    const resChallenge = await paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'capture',
      fraud_status: 'challenge',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resChallenge.transaction.status, STATUS_TX.PENDING);

    // Cabang expire -> expired
    const resExpire = await paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'expire',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resExpire.transaction.status, STATUS_TX.EXPIRED);

    // Cabang deny -> rejected
    const resDeny = await paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'deny',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resDeny.transaction.status, STATUS_TX.REJECTED);

    // Cabang cancel -> cancelled
    const resCancel = await paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'cancel',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resCancel.transaction.status, STATUS_TX.CANCELLED);

    // Cabang settlement -> paid + aktifkan Premium
    const resPaid = await paymentSvc.handleMidtransWebhook({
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
    const resIdem = await paymentSvc.handleMidtransWebhook({
      order_id: tx.id,
      status_code: '200',
      gross_amount: '25000.00',
      transaction_status: 'settlement',
      signature_key: sign(tx.id, '200', '25000.00'),
    });
    assert.equal(resIdem.alreadyPaid, true);
    assert.equal(resIdem.user.premium_berakhir, resPaid.user.premium_berakhir);

    // Verifikasi HMAC metadata Midtrans & tx_proof (valid vs tampered)
    const metaSig = paymentSvc.signMidtransOrderMeta({
      orderId: tx.id,
      userId: mhsUser.id,
      paketKode: 'premium_bulanan',
      nominal: 25000,
      durasiHari: 30,
    });
    assert.equal(
      paymentSvc.verifyMidtransOrderMeta({
        orderId: tx.id,
        userId: mhsUser.id,
        paketKode: 'premium_bulanan',
        nominal: 25000,
        durasiHari: 30,
        signature: metaSig,
      }),
      true,
    );
    assert.equal(
      paymentSvc.verifyMidtransOrderMeta({
        orderId: tx.id,
        userId: 'USR-LAIN',
        paketKode: 'premium_bulanan',
        nominal: 25000,
        durasiHari: 30,
        signature: metaSig,
      }),
      false,
    );

    const proof = paymentSvc.createTransactionProof(tx);
    const parsedProof = paymentSvc.verifyTransactionProof(proof);
    assert.equal(parsedProof.id, tx.id);
    assert.equal(parsedProof.user_id, mhsUser.id);
    assert.equal(paymentSvc.verifyTransactionProof(`${proof}tampered`), null);
  });

  it('WB-06.4: adminUpdateUserSubscription & getSubscriptionStatus (Gratis, kuota habis, Premium, Admin)', async () => {
    const admin = { email: 'admin@example.com', peran: config.PERAN_ADMIN };

    // Target tidak ditemukan -> 404
    await assert.rejects(
      () => paymentSvc.adminUpdateUserSubscription(admin, 'USR-TIDAK-ADA', { paket: 'Premium' }),
      (err) => err instanceof AppError && err.statusCode === 404,
    );
    // Paket invalid -> 400
    await assert.rejects(
      () => paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Enterprise' }),
      (err) => err instanceof AppError && err.statusCode === 400,
    );

    // Reset ke Gratis
    const uGratis = await paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Gratis' });
    assert.equal(uGratis.paket, 'Gratis');
    const stGratis = await paymentSvc.getSubscriptionStatus(uGratis);
    assert.equal(stGratis.unlimited, false);
    assert.equal(stGratis.kuota_bulanan, 3);
    assert.equal(stGratis.kuota_habis, false);

    // Aktifkan Premium 30 hari, lalu perpanjang 10 hari (harus terakumulasi)
    const uPrem1 = await paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Premium', durasi_hari: 30 });
    const uPrem2 = await paymentSvc.adminUpdateUserSubscription(admin, mhsUser.id, { paket: 'Premium', durasi_hari: 10 });
    const diffHari = Math.round(
      (new Date(uPrem2.premium_berakhir).getTime() - new Date(uPrem1.premium_berakhir).getTime())
      / (24 * 3600 * 1000),
    );
    assert.equal(diffHari, 10);

    const stPrem = await paymentSvc.getSubscriptionStatus(uPrem2);
    assert.equal(stPrem.is_premium, true);
    assert.equal(stPrem.unlimited, true);
    assert.ok(stPrem.sisa_hari >= 39);

    const stAdmin = await paymentSvc.getSubscriptionStatus({ id: 'USR-ADM', peran: config.PERAN_ADMIN, paket: 'Gratis' });
    assert.equal(stAdmin.is_admin, true);
    assert.equal(stAdmin.unlimited, true);
  });

  it('WB-06.5: expireOverdueTransactions otomatis kedaluwarsa pending lewat waktu, menjaga waiting_verification, tolak upload/approve, dan cegah duplikat pending', async () => {
    const admin = { id: 'USR-ADM', email: 'admin@example.com', peran: config.PERAN_ADMIN };
    const lampau = new Date(Date.now() - 3600_000).toISOString();
    const masaDepan = new Date(Date.now() + 3600_000).toISOString();
    const sekarangIso = new Date().toISOString();

    // 1. Transaksi pending melewati kadaluarsa_pada -> harus berubah jadi expired
    const txOverdue = db.createTransaction({
      id: 'INV-20261206-WBEXP001',
      user_id: mhsUser.id,
      paket_kode: 'premium_bulanan',
      paket_nama: 'Premium Bulanan',
      nominal: 25000,
      durasi_hari: 30,
      metode: 'manual',
      status: STATUS_TX.PENDING,
      kadaluarsa_pada: lampau,
      created_at: lampau,
      updated_at: lampau,
    });

    // 2. Transaksi waiting_verification yang sudah punya bukti walau lewat kadaluarsa_pada -> TIDAK boleh hangus
    const txWaiting = db.createTransaction({
      id: 'INV-20261206-WBWAIT01',
      user_id: mhsUser.id,
      paket_kode: 'premium_bulanan',
      paket_nama: 'Premium Bulanan',
      nominal: 25000,
      durasi_hari: 30,
      metode: 'manual',
      status: STATUS_TX.WAITING_VERIFICATION,
      bukti_nama_asli: 'bukti.png',
      bukti_tersimpan: 'bukti-tersimpan.png',
      bukti_mime: 'image/png',
      bukti_ukuran_byte: 128,
      kadaluarsa_pada: lampau,
      created_at: lampau,
      updated_at: lampau,
    });

    // 3. Transaksi pending masih dalam batas waktu -> tetap pending
    const txFuture = db.createTransaction({
      id: 'INV-20261206-WBFUT001',
      user_id: mhsUser.id,
      paket_kode: 'premium_semester',
      paket_nama: 'Premium Semester',
      nominal: 100000,
      durasi_hari: 180,
      metode: 'manual',
      status: STATUS_TX.PENDING,
      kadaluarsa_pada: masaDepan,
      created_at: sekarangIso,
      updated_at: sekarangIso,
    });

    const jumlahExpired = await paymentSvc.expireOverdueTransactions({ userId: mhsUser.id });
    assert.equal(jumlahExpired, 1);
    assert.equal(db.findTransactionById(txOverdue.id).status, STATUS_TX.EXPIRED);
    assert.equal(db.findTransactionById(txWaiting.id).status, STATUS_TX.WAITING_VERIFICATION);
    assert.equal(db.findTransactionById(txFuture.id).status, STATUS_TX.PENDING);

    // 4. Upload bukti pada transaksi expired (termasuk yang baru lewat waktu) -> AppError 400 TRANSACTION_EXPIRED
    const txOverdue2 = db.createTransaction({
      id: 'INV-20261206-WBEXP002',
      user_id: mhsUser.id,
      paket_kode: 'premium_bulanan',
      paket_nama: 'Premium Bulanan',
      nominal: 25000,
      durasi_hari: 30,
      metode: 'manual',
      status: STATUS_TX.PENDING,
      kadaluarsa_pada: lampau,
      created_at: lampau,
      updated_at: lampau,
    });
    await assert.rejects(
      () => paymentSvc.uploadManualProof(mhsUser, txOverdue2.id, { size: 16, originalname: 'a.png', path: '' }, ''),
      (err) => err instanceof AppError && err.statusCode === 400 && err.detail?.code === 'TRANSACTION_EXPIRED',
    );
    assert.equal(db.findTransactionById(txOverdue2.id).status, STATUS_TX.EXPIRED);

    // 5. Admin approve transaksi expired -> AppError 400 TRANSACTION_EXPIRED
    await assert.rejects(
      () => paymentSvc.verifyManualTransaction(admin, txOverdue2.id, { aksi: 'approve' }),
      (err) => err instanceof AppError && err.statusCode === 400 && err.detail?.code === 'TRANSACTION_EXPIRED',
    );

    // 6. Cegah duplikat pending untuk paket yang sama (txFuture masih pending untuk premium_semester -> 409)
    await assert.rejects(
      () => paymentSvc.createCheckout(mhsUser, { paket_kode: 'premium_semester', metode: 'manual' }),
      (err) => err instanceof AppError && err.statusCode === 409 && err.detail?.code === 'DUPLICATE_PENDING_TRANSACTION',
    );

    // 7. Setelah txFuture dibatalkan, checkout baru untuk premium_semester diizinkan
    await paymentSvc.cancelTransaction(mhsUser, txFuture.id);
    const coBaru = await paymentSvc.createCheckout(mhsUser, { paket_kode: 'premium_semester', metode: 'manual' });
    assert.equal(coBaru.transaction.status, STATUS_TX.PENDING);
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

  it('WB-07.2: wajibLogin & wajibAdmin menempuh semua cabang penolakan dan penerimaan', async () => {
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
    const runMw = async (mw, req) => {
      let calledErr = null;
      let calledNext = false;
      await mw(req, {}, (err) => { calledNext = true; calledErr = err || null; });
      return { calledNext, calledErr };
    };
    const mkReq = (tok) => ({ get: (h) => (h.toLowerCase() === 'authorization' && tok ? `Bearer ${tok}` : '') });

    // 1. Tanpa token -> 401
    assert.equal((await runMw(wajibLogin, mkReq(''))).calledErr.statusCode, 401);

    // 2. Token valid milik user aktif -> lulus
    const { token: tokAktif } = tokenService.buatTokenSesi(activeUser);
    const reqAktif = mkReq(tokAktif);
    assert.equal((await runMw(wajibLogin, reqAktif)).calledErr, null);
    assert.equal(reqAktif.pengguna.id, 'USR-A');

    // 3. Token sudah di-revoke -> 401
    revoked.add(security.hashToken(tokAktif));
    assert.equal((await runMw(wajibLogin, mkReq(tokAktif))).calledErr.statusCode, 401);

    // 4. User nonaktif -> 403
    const { token: tokNonaktif } = tokenService.buatTokenSesi(inactiveUser);
    assert.equal((await runMw(wajibLogin, mkReq(tokNonaktif))).calledErr.statusCode, 403);

    // 5. User sudah dihapus dari DB -> 401
    const { token: tokDeleted } = tokenService.buatTokenSesi({ id: 'USR-GONE', nama: 'G', email: 'g@e.com', peran: 'Mahasiswa' });
    assert.equal((await runMw(wajibLogin, mkReq(tokDeleted))).calledErr.statusCode, 401);

    // 6. wajibAdmin: Mahasiswa -> 403, Administrator -> lulus
    assert.equal((await runMw(wajibAdmin, { pengguna: activeUser })).calledErr.statusCode, 403);
    assert.equal((await runMw(wajibAdmin, { pengguna: { peran: cfg.PERAN_ADMIN } })).calledErr, null);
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

/* ============================================================================
 * WB-08: White Box Testing — Struktur Dokumen Proposal vs Laporan TA
 * ========================================================================== */
describe('WB-08: White Box — Struktur Dokumen Proposal (5 bagian) vs Laporan TA (8 bagian)', () => {
  const cfg = loadConfig();
  const mockDb = { getAiConfig: () => null, hasAiConfig: () => false, saveAiConfig: () => {} };
  const aiConfigService = createAiConfigService({ config: cfg, db: mockDb });
  const extractorService = createExtractorService(cfg);
  const llmService = createLlmService({ config: cfg, aiConfigService, extractorService });

  it('WB-08.1: strukturUntukJenis membedakan Proposal (5 bagian) dan Laporan Tugas Akhir (8 bagian)', () => {
    const proposal = strukturUntukJenis('Proposal Tugas Akhir');
    assert.deepEqual(proposal, [
      'Cover / Halaman Judul',
      'Bab I Pendahuluan',
      'Bab II Tinjauan Pustaka',
      'Bab III Metodologi',
      'Daftar Pustaka',
    ]);

    const laporan = strukturUntukJenis('Laporan Tugas Akhir');
    assert.deepEqual(laporan, [
      'Cover / Halaman Judul',
      'Abstrak',
      'Bab I Pendahuluan',
      'Bab II Tinjauan Pustaka',
      'Bab III Metodologi',
      'Bab IV Hasil dan Pembahasan',
      'Bab V Kesimpulan dan Saran',
      'Daftar Pustaka',
    ]);

    // Varian alias input
    assert.equal(strukturUntukJenis('proposal').length, 5);
    assert.equal(strukturUntukJenis('skripsi').length, 8);
    assert.equal(strukturUntukJenis('Tugas Akhir').length, 8);
  });

  it('WB-08.2: promptSistem, normalisasiHasilLLM, bagianKurangLengkap, dan simulasikanAnalisis adaptif terhadap jenis dokumen', () => {
    const promptProposal = llmService.promptSistem('Proposal Tugas Akhir', {
      abaikanDaftarPustaka: true,
      abaikanKutipan: true,
    });
    assert.ok(promptProposal.includes('Daftar Pustaka'));
    assert.ok(!promptProposal.includes('Bab IV Hasil dan Pembahasan'));
    assert.ok(promptProposal.includes('Abaikan isi bagian Daftar Pustaka'));
    assert.ok(promptProposal.includes('Abaikan kutipan langsung'));

    const promptLaporan = llmService.promptSistem('Laporan Tugas Akhir');
    assert.ok(promptLaporan.includes('Abstrak'));
    assert.ok(promptLaporan.includes('Bab IV Hasil dan Pembahasan'));
    assert.ok(promptLaporan.includes('Bab V Kesimpulan dan Saran'));
    assert.ok(promptLaporan.includes('Daftar Pustaka'));

    // Normalisasi alias Laporan Tugas Akhir (8 bagian)
    const normLaporan = llmService.normalisasiHasilLLM({
      overall_similarity_score: 18,
      structure_analysis: {
        cover: true,
        abstract: true,
        'bab 1': true,
        'landasan teori': true,
        metodologi: true,
        'hasil penelitian': true,
        penutup: false,
        referensi: true,
      },
      flagged_passages: [],
    }, 'Laporan Tugas Akhir');
    assert.equal(Object.keys(normLaporan.structure_analysis).length, 8);
    assert.equal(normLaporan.structure_analysis.Abstrak, true);
    assert.equal(normLaporan.structure_analysis['Bab IV Hasil dan Pembahasan'], true);
    assert.equal(normLaporan.structure_analysis['Bab V Kesimpulan dan Saran'], false);
    assert.equal(normLaporan.structure_analysis['Daftar Pustaka'], true);

    // Deteksi bagian kurang lengkap untuk Laporan
    const kurang = llmService.bagianKurangLengkap({
      overall_similarity_score: 10,
      structure_analysis: { cover: true, 'bab i': true },
      flagged_passages: [],
    }, 'Laporan Tugas Akhir');
    assert.ok(kurang.includes('structure_analysis["Abstrak"]'));
    assert.ok(kurang.includes('structure_analysis["Bab IV Hasil dan Pembahasan"]'));
    assert.ok(kurang.includes('structure_analysis["Daftar Pustaka"]'));

    // Simulasi menghasilkan 5 kunci untuk Proposal & 8 kunci untuk Laporan
    assert.equal(Object.keys(llmService.simulasikanAnalisis('Proposal Tugas Akhir').structure_analysis).length, 5);
    assert.equal(Object.keys(llmService.simulasikanAnalisis('Laporan Tugas Akhir').structure_analysis).length, 8);
  });
});

/* ============================================================================
 * WB-09: White Box Testing — Referensi Akademik Terbuka (Crossref / OpenAlex)
 * ========================================================================== */
describe('WB-09: White Box — Service Referensi Akademik Eksternal (backend/services/externalReferences.js)', () => {
  const baseCfg = loadConfig({
    EXTERNAL_REF_CHECK_ENABLED: 'true',
    EXTERNAL_REF_PROVIDER: 'crossref',
    EXTERNAL_REF_TIMEOUT_MS: '2000',
  });

  it('WB-09.1: ekstrakKueriKunci menghasilkan 1-3 frasa kunci dan mode nonaktif tidak memanggil jaringan', async () => {
    const kueri = ekstrakKueriKunci({
      judul: 'Deteksi Plagiarisme Proposal Tugas Akhir Menggunakan Large Language Model',
      teks: [
        'Bab I Pendahuluan.',
        'Penelitian ini merancang metode deteksi kemiripan dokumen akademik menggunakan kecerdasan buatan dan n-gram shingling.',
        'Evaluasi dilakukan terhadap kumpulan skripsi mahasiswa informatika untuk mengukur presisi serta recall deteksi parafrase.',
      ].join('\n'),
    });
    assert.ok(kueri.length >= 2 && kueri.length <= 3);

    let dipanggil = 0;
    const svc = createExternalReferencesService({
      config: baseCfg,
      fetchImpl: async () => { dipanggil += 1; return { ok: true, json: async () => ({}) }; },
    });
    const off = await svc.cariReferensiEksternal({
      judul: 'Deteksi Plagiarisme Proposal',
      teks: 'Isi dokumen panjang untuk pengujian.',
      enabled: false,
    });
    assert.equal(off.aktif, false);
    assert.equal(off.status, 'nonaktif');
    assert.equal(dipanggil, 0);
  });

  it('WB-09.2: mock Crossref & OpenAlex sukses mengembalikan daftar publikasi terdeduplikasi beserta relevansi', async () => {
    const mockCrossrefFetch = async () => ({
      ok: true,
      json: async () => ({
        message: {
          items: [
            {
              DOI: '10.1000/plag-llm-2024',
              title: ['Deteksi Plagiarisme Dokumen Akademik Menggunakan Large Language Model'],
              author: [{ given: 'Budi', family: 'Santoso' }, { given: 'Ani', family: 'Wijaya' }],
              issued: { 'date-parts': [[2024]] },
              'container-title': ['Jurnal Informatika Nusantara'],
              URL: 'https://doi.org/10.1000/plag-llm-2024',
            },
            {
              DOI: '10.1000/tidak-relevan',
              title: ['Pertanian Padi Organik Dataran Rendah'],
              author: [{ given: 'Tono', family: 'S' }],
              issued: { 'date-parts': [[2020]] },
            },
          ],
        },
      }),
    });

    const svcCrossref = createExternalReferencesService({
      config: baseCfg,
      fetchImpl: mockCrossrefFetch,
    });
    const resCr = await svcCrossref.cariReferensiEksternal({
      judul: 'Deteksi Plagiarisme Dokumen Akademik Menggunakan Large Language Model',
      teks: 'Sistem deteksi plagiarisme dokumen akademik memanfaatkan kecerdasan buatan dan Large Language Model.',
      provider: 'crossref',
    });
    assert.equal(resCr.status, 'berhasil');
    assert.equal(resCr.penyedia, 'crossref');
    assert.equal(resCr.referensi.length, 1);
    assert.equal(resCr.referensi[0].doi, '10.1000/plag-llm-2024');
    assert.equal(resCr.referensi[0].penulis, 'Budi Santoso, Ani Wijaya');
    assert.equal(resCr.referensi[0].tahun, 2024);
    assert.equal(resCr.referensi[0].sumber, 'Crossref');
    assert.ok(resCr.referensi[0].skor_relevansi >= 60);

    // Uji OpenAlex parser + mode auto fallback dari Crossref gagal -> OpenAlex sukses
    const mockFallbackFetch = async (url) => {
      if (String(url).includes('crossref')) {
        throw new Error('Crossref down');
      }
      return {
        ok: true,
        json: async () => ({
          results: [
            {
              id: 'https://openalex.org/W123456',
              doi: 'https://doi.org/10.2000/openalex-plag',
              title: 'Plagiarisme Proposal Tugas Akhir Berbasis Kecerdasan Buatan',
              publication_year: 2025,
              authorships: [{ author: { display_name: 'Siti Rahma' } }],
              primary_location: {
                landing_page_url: 'https://example.edu/paper/123',
                source: { display_name: 'Open Journal of Computing' },
              },
            },
          ],
        }),
      };
    };

    const svcAuto = createExternalReferencesService({
      config: baseCfg,
      fetchImpl: mockFallbackFetch,
    });
    const resAuto = await svcAuto.cariReferensiEksternal({
      judul: 'Plagiarisme Proposal Tugas Akhir Berbasis Kecerdasan Buatan',
      teks: 'Analisis plagiarisme proposal tugas akhir berbasis kecerdasan buatan pada perguruan tinggi.',
      provider: 'auto',
    });
    assert.equal(resAuto.status, 'berhasil');
    assert.equal(resAuto.penyedia, 'openalex');
    assert.equal(resAuto.referensi.length, 1);
    assert.equal(resAuto.referensi[0].sumber, 'OpenAlex');
    assert.equal(resAuto.referensi[0].doi, '10.2000/openalex-plag');
    assert.equal(resAuto.referensi[0].tahun, 2025);
  });

  it('WB-09.3: fallback aman non-blocking saat error jaringan maupun timeout', async () => {
    const svcErr = createExternalReferencesService({
      config: baseCfg,
      fetchImpl: async () => { throw new Error('ENOTFOUND api.crossref.org'); },
    });
    const resErr = await svcErr.cariReferensiEksternal({
      judul: 'Deteksi Plagiarisme Proposal Tugas Akhir',
      teks: 'Pengujian ketahanan layanan referensi akademik eksternal saat jaringan offline.',
    });
    assert.equal(resErr.aktif, true);
    assert.equal(resErr.status, 'gagal_non_blocking');
    assert.deepEqual(resErr.referensi, []);
    assert.ok(resErr.catatan.includes('Analisis utama tetap berhasil'));

    const svcTimeout = createExternalReferencesService({
      config: baseCfg,
      fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      }),
    });
    const resTimeout = await svcTimeout.cariReferensiEksternal({
      judul: 'Deteksi Plagiarisme Proposal Tugas Akhir',
      teks: 'Pengujian batas waktu singkat agar unggahan dokumen tidak pernah macet.',
      timeoutMs: 250,
    });
    assert.equal(resTimeout.aktif, true);
    assert.equal(resTimeout.status, 'timeout_non_blocking');
    assert.deepEqual(resTimeout.referensi, []);
  });
});

/* ============================================================================
 * WB-10: White Box Testing — SQLite Query, Filter, Aggregation & Pagination
 * ========================================================================== */
describe('WB-10: White Box — SQLite queryResults, Agregasi & Pagination (backend/db/sqlite.js)', () => {
  let tmpDir;
  let db;
  let cfg;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ippl-wb-sql-'));
    cfg = loadConfig({ DATA_DIR: tmpDir });
    db = createDatabase(cfg);

    const sampel = [
      {
        id: 'PLG-20261201-00000001',
        created_at: '2026-12-01T10:00:00.000Z',
        overall_similarity_score: 15,
        classification_level: 'Rendah',
        analysis_engine: 'simulasi',
        structure_analysis: { 'Cover / Halaman Judul': true, 'Daftar Pustaka': true },
        flagged_passages: [],
        document_metadata: {
          user_id: 'USR-A', user_email: 'a@e.com', nim: '11240001', nama: 'Andi',
          judul: 'Proposal Sistem Informasi Akademik', jenis_dokumen: 'Proposal Tugas Akhir',
        },
        berkas: { nama_asli: 'si-akademik.pdf', nama_tersimpan: 'f1.pdf', ukuran_byte: 1000, ukuran: '1000 B' },
      },
      {
        id: 'PLG-20261203-00000002',
        created_at: '2026-12-03T10:00:00.000Z',
        overall_similarity_score: 35,
        classification_level: 'Sedang',
        analysis_engine: 'simulasi',
        structure_analysis: { 'Cover / Halaman Judul': true, Abstrak: true },
        flagged_passages: [{ text: 'Kutipan sedang', similarity_percentage: 35, source_reference: 'Sumber A' }],
        document_metadata: {
          user_id: 'USR-A', user_email: 'a@e.com', nim: '11240001', nama: 'Andi',
          judul: 'Laporan Akhir Deteksi Plagiarisme', jenis_dokumen: 'Laporan Tugas Akhir',
        },
        berkas: { nama_asli: 'laporan-plag.pdf', nama_tersimpan: 'f2.pdf', ukuran_byte: 2500, ukuran: '2.4 KB' },
      },
      {
        id: 'PLG-20261205-00000003',
        created_at: '2026-12-05T10:00:00.000Z',
        overall_similarity_score: 72,
        classification_level: 'Tinggi',
        analysis_engine: 'simulasi',
        structure_analysis: { 'Cover / Halaman Judul': true },
        flagged_passages: [
          { text: 'Kutipan tinggi 1', similarity_percentage: 80, source_reference: 'Sumber B' },
          { text: 'Kutipan tinggi 2', similarity_percentage: 65, source_reference: 'Sumber C' },
        ],
        document_metadata: {
          user_id: 'USR-B', user_email: 'b@e.com', nim: '11240002', nama: 'Budi',
          judul: 'Laporan Akhir Jaringan Komputer', jenis_dokumen: 'Laporan Tugas Akhir',
        },
        berkas: { nama_asli: 'jaringan.pdf', nama_tersimpan: 'f3.pdf', ukuran_byte: 4000, ukuran: '3.9 KB' },
      },
    ];
    for (const item of sampel) db.insertResult(item);
  });

  after(() => {
    if (db) db.close();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('WB-10.1: queryResults melakukan filter, pencarian q, rentang tanggal, paging, dan isolasi user langsung di SQL', () => {
    // Isolasi user non-admin (USR-A hanya melihat 2 miliknya)
    const userA = { id: 'USR-A', peran: cfg.PERAN_MAHASISWA };
    const resA = db.queryResults({ limit: 1, offset: 0 }, userA);
    assert.equal(resA.total, 2);
    assert.equal(resA.data.length, 1);
    assert.equal(resA.data[0].id, 'PLG-20261203-00000002');
    assert.equal(resA.data[0].flagged_passages.length, 1);

    const resAPage2 = db.queryResults({ limit: 1, offset: 1 }, userA);
    assert.equal(resAPage2.total, 2);
    assert.equal(resAPage2.data.length, 1);
    assert.equal(resAPage2.data[0].id, 'PLG-20261201-00000001');

    // Admin melihat seluruh 3 rekaman, filter tanggal dari/sampai + pencarian q + klasifikasi
    const admin = { id: 'USR-ADMIN', peran: cfg.PERAN_ADMIN };
    const byDate = db.queryResults({ dari: '2026-12-02', sampai: '2026-12-04' }, admin);
    assert.equal(byDate.total, 1);
    assert.equal(byDate.data[0].id, 'PLG-20261203-00000002');

    const bySearch = db.queryResults({ q: 'Jaringan' }, admin);
    assert.equal(bySearch.total, 1);
    assert.equal(bySearch.data[0].id, 'PLG-20261205-00000003');
    assert.equal(bySearch.data[0].flagged_passages.length, 2);

    const byLevel = db.queryResults({ klasifikasi: 'Tinggi' }, admin);
    assert.equal(byLevel.total, 1);
    assert.equal(byLevel.data[0].overall_similarity_score, 72);

    const sortedAsc = db.queryResults({ sort: 'skor-asc' }, admin);
    assert.deepEqual(sortedAsc.data.map((r) => r.overall_similarity_score), [15, 35, 72]);
  });

  it('WB-10.2: getHistorySummary, queryAdminDocuments, queryAdminUsers & getUserActivityStats mengagregasi akurat di SQL', () => {
    const sum = db.getHistorySummary();
    assert.equal(sum.total, 3);
    assert.equal(sum.dokumen_unik, 3);
    assert.equal(sum.ringkasan_klasifikasi.Rendah, 1);
    assert.equal(sum.ringkasan_klasifikasi.Sedang, 1);
    assert.equal(sum.ringkasan_klasifikasi.Tinggi, 1);
    assert.equal(sum.rata_rata_skor, Math.round((15 + 35 + 72) / 3));

    const docsPage = db.queryAdminDocuments({ jenis_dokumen: 'laporan', limit: 1, offset: 0 });
    assert.equal(docsPage.total, 2);
    assert.equal(docsPage.data.length, 1);
    assert.equal(docsPage.jumlah_byte_total, 6500);
    assert.equal(docsPage.ringkasan.diperiksa, 2);
    assert.equal(docsPage.data[0].jumlah_temuan, 2);

    const actStats = db.getUserActivityStats();
    assert.equal(actStats.length, 2);

    const usersPage = db.queryAdminUsers({ limit: 1, offset: 0, urut: 'nama' });
    assert.equal(usersPage.total, 2); // 2 seeded accounts
    assert.equal(usersPage.data.length, 1);
    assert.equal(usersPage.ringkasan.total_dokumen, 3);
  });
});

/* ============================================================================
 * WB-11: White Box Testing — Perbaikan 10 Bug QA
 * ========================================================================== */
describe('WB-11: White Box — Korpus is_same_user, Anti-Mock LLM, Anti-Loopback Vercel & Batas 4 MB', () => {
  it('WB-11.1: corpusSimilarity menandai is_same_user saat user_id ATAU user_email cocok, dan mengecualikan excludeDokumenId', () => {
    const teksSama = 'Penelitian ini mengembangkan sistem deteksi plagiarisme proposal dan laporan tugas akhir menggunakan kecerdasan buatan.';
    const mockDb = {
      getCorpusVersion: () => 1,
      listCorpusDocuments: () => [
        {
          dokumen_id: 'PLG-SELF-ID',
          user_id: 'USR-OLD-1',
          user_email: 'Budi@Example.com',
          judul: 'Revisi Lama Milik Email Sama',
          jenis_dokumen: 'Proposal Tugas Akhir',
          created_at: '2026-12-01T00:00:00Z',
          teks_lengkap: teksSama,
        },
        {
          dokumen_id: 'PLG-CURRENT',
          user_id: 'USR-LAIN',
          user_email: 'lain@example.com',
          judul: 'Dokumen Saat Ini',
          jenis_dokumen: 'Proposal Tugas Akhir',
          created_at: '2026-12-09T00:00:00Z',
          teks_lengkap: teksSama,
        },
      ],
    };

    const corpusSvc = createCorpusSimilarityService({ db: mockDb });
    const res = corpusSvc.analisisKemiripanKorpus({
      teks: teksSama,
      userId: 'USR-NEW-2', // ID berbeda (mis. setelah re-register / beda instance), tapi email sama!
      userEmail: 'budi@example.com',
      excludeDokumenId: 'PLG-CURRENT',
    });

    assert.equal(res.skor_korpus, 0);
    assert.equal(res.jumlah_dokumen_cocok, 0);
    assert.equal(res.revisi_sendiri.length, 1);
    assert.equal(res.revisi_sendiri[0].dokumen_id, 'PLG-SELF-ID');
    assert.equal(res.revisi_sendiri[0].is_same_user, true);
  });

  it('WB-11.2: llmService fallback tidak memuat kutipan mock dan error koneksi tidak membocorkan 127.0.0.1', async () => {
    const cfg = loadConfig({
      LLM_API_KEY: 'sk-test-12345678',
      LLM_BASE_URL: 'http://127.0.0.1:1/v1',
      LLM_TIMEOUT_MS: '1000',
      LLM_FALLBACK_SIMULASI: 'false',
    });
    const mockDb = { getAiConfig: () => null, hasAiConfig: () => false, saveAiConfig: () => true };
    const aiSvc = createAiConfigService({ config: cfg, db: mockDb });
    const llmSvc = createLlmService({
      config: cfg,
      aiConfigService: aiSvc,
      extractorService: { ringkasEkstraksi: (e) => ({ format: e.format, jumlah_kata: e.kata }) },
    });

    const fallback = llmSvc.simulasikanAnalisis(
      'Proposal Tugas Akhir',
      'Proposal Tugas Akhir\nBab I Pendahuluan\nLatar belakang masalah.\nDaftar Pustaka\nReferensi.',
    );
    assert.equal(fallback.overall_similarity_score, 0);
    assert.deepEqual(fallback.flagged_passages, []);
    assert.equal(fallback.structure_analysis['Bab I Pendahuluan'], true);
    assert.equal(fallback.structure_analysis['Daftar Pustaka'], true);
    assert.equal(fallback.structure_analysis['Bab III Metodologi'], false);

    // Uji error koneksi ke 127.0.0.1 tidak membocorkan IP/port ke pesan klien
    await assert.rejects(
      () => llmSvc.panggilLLM({ system: 'test', user: 'test' }),
      (err) => err instanceof AppError
        && !String(err.message).includes('127.0.0.1')
        && !String(err.message).includes(':1/v1'),
    );
  });

  it('WB-11.3: config & aiConfigService membatasi 4 MB + menolak endpoint loopback di Vercel serta hanya izinkan PDF/DOCX', async () => {
    const cfgVercel = loadConfig({
      VERCEL: '1',
      LLM_API_KEY: 'sk-test-12345678',
      LLM_BASE_URL: 'http://127.0.0.1:20128/v1',
    });
    assert.deepEqual(cfgVercel.ALLOWED_EXT, ['.pdf', '.docx']);
    assert.equal(cfgVercel.EFFECTIVE_FREE_MAX_FILE_MB, 4);
    assert.equal(cfgVercel.EFFECTIVE_PREMIUM_MAX_FILE_MB, 4);
    assert.equal(cfgVercel.EFFECTIVE_MAX_FILE_MB, 4);

    let saved = null;
    const mockDb = {
      getAiConfig: () => saved,
      hasAiConfig: () => saved !== null,
      saveAiConfig: (c) => { saved = { ...c }; },
    };
    const aiSvc = createAiConfigService({ config: cfgVercel, db: mockDb });
    assert.equal(await aiSvc.llmSiap(), false);

    await assert.rejects(
      () => aiSvc.updateKonfigAi({
        aktif: true,
        penyedia: 'ollama',
        endpoint: 'http://localhost:11434/v1',
        model: 'llama3.1',
      }, 'admin@example.com'),
      (err) => err instanceof AppError && err.statusCode === 400 && err.detail?.field === 'endpoint',
    );
  });
});
