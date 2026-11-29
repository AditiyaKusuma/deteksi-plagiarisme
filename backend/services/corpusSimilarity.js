'use strict';

const crypto = require('crypto');

const MAKS_KARAKTER_KORPUS = 200000;
const AMBANG_MIN_KEMIRIPAN_PERSEN = 5;
const MAKS_DOKUMEN_COCOK = 5;
const MAKS_REVISI_SENDIRI = 3;
const MAKS_KUTIPAN_PER_DOKUMEN = 3;
const MAKS_TEMUAN_KORPUS_GABUNGAN = 6;
const MAKS_TOTAL_TEMUAN = 15;

/**
 * Menormalkan teks untuk perbandingan leksikal yang tahan terhadap perbedaan
 * huruf besar/kecil, tanda baca, dan spasi berlebih.
 */
function normalisasiTeks(teks) {
  return String(teks || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenisasiKata(teks) {
  const bersih = normalisasiTeks(teks);
  if (!bersih) return [];
  return bersih.split(' ').filter(Boolean);
}

function hitungHashTeks(teks) {
  const bersih = normalisasiTeks(teks);
  return crypto.createHash('sha256').update(bersih).digest('hex');
}

function potongTeksKorpus(teks) {
  const mentah = String(teks || '').replace(/\r\n?/g, '\n').trim();
  if (mentah.length <= MAKS_KARAKTER_KORPUS) return mentah;
  return mentah.slice(0, MAKS_KARAKTER_KORPUS);
}

function ukuranShingle(jumlahToken) {
  if (jumlahToken >= 25) return 5;
  if (jumlahToken >= 12) return 4;
  if (jumlahToken >= 6) return 3;
  return Math.max(1, jumlahToken);
}

function buatShingles(tokens, k) {
  const hasil = new Set();
  if (!Array.isArray(tokens) || !tokens.length) return hasil;
  const ukuran = Math.max(1, Math.min(k, tokens.length));
  for (let i = 0; i <= tokens.length - ukuran; i += 1) {
    hasil.add(tokens.slice(i, i + ukuran).join(' '));
  }
  return hasil;
}

function pecahSegmen(teks) {
  const mentah = String(teks || '').replace(/\r\n?/g, '\n').trim();
  if (!mentah) return [];

  const potongan = mentah
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (potongan.length <= 1) {
    return [mentah.replace(/\s+/g, ' ').trim()];
  }

  // Gabungkan segmen yang sangat pendek (< 5 kata) jika masih ada segmen layak lainnya
  const layak = potongan.filter((s) => tokenisasiKata(s).length >= 5);
  return layak.length ? layak : potongan;
}

function ekstrakKutipanCocok(segmenTarget, candidateTokens, kUtama) {
  if (!segmenTarget.length || !candidateTokens.length) return [];

  const kSeg = Math.min(kUtama, 3);
  const candidateShinglesSeg = buatShingles(candidateTokens, kSeg);
  const candidateWordSet = new Set(candidateTokens);

  const hasil = [];
  const sudahAda = new Set();

  for (const segmen of segmenTarget) {
    const tokens = tokenisasiKata(segmen);
    if (tokens.length < 4) continue;

    let rasio = 0;
    if (tokens.length >= kSeg && candidateShinglesSeg.size > 0) {
      const segShingles = buatShingles(tokens, kSeg);
      let cocok = 0;
      for (const sh of segShingles) {
        if (candidateShinglesSeg.has(sh)) cocok += 1;
      }
      rasio = segShingles.size > 0 ? cocok / segShingles.size : 0;
    } else {
      let cocok = 0;
      for (const tok of tokens) {
        if (candidateWordSet.has(tok)) cocok += 1;
      }
      rasio = tokens.length > 0 ? cocok / tokens.length : 0;
    }

    const persen = Math.round(rasio * 100);
    if (persen < 50) continue;

    const kunci = tokens.join(' ');
    if (sudahAda.has(kunci)) continue;
    sudahAda.add(kunci);

    const teksRingkas = segmen.length > 320 ? `${segmen.slice(0, 317).trimEnd()}...` : segmen;
    hasil.push({
      text: teksRingkas,
      similarity_percentage: Math.min(100, Math.max(1, persen)),
      _len: tokens.length,
    });
  }

  hasil.sort((a, b) => (b.similarity_percentage - a.similarity_percentage) || (b._len - a._len));
  return hasil.slice(0, MAKS_KUTIPAN_PER_DOKUMEN).map(({ text, similarity_percentage }) => ({
    text,
    similarity_percentage,
  }));
}

function createCorpusSimilarityService({ db }) {
  /**
   * Membandingkan teks dokumen baru terhadap seluruh dokumen yang sudah tersimpan
   * di database (korpus internal).
   *
   * - Dokumen milik pengguna LAIN berkontribusi ke `skor_korpus` dan menaikkan
   *   skor indikasi plagiarisme akhir.
   * - Dokumen milik pengguna YANG SAMA tetap dilaporkan pada `revisi_sendiri`
   *   sebagai informasi revisi tanpa menaikkan skor plagiarisme.
   */
  function analisisKemiripanKorpus({ teks, userId = null, userEmail = null, excludeDokumenId = null }) {
    const teksUtuh = potongTeksKorpus(teks);
    const targetTokens = tokenisasiKata(teksUtuh);
    const targetHash = hitungHashTeks(teksUtuh);
    const emailNorm = userEmail ? String(userEmail).trim().toLowerCase() : null;

    const kandidat = db.listCorpusDocuments(excludeDokumenId);
    const totalPembanding = kandidat.length;

    if (!targetTokens.length || !totalPembanding) {
      return {
        aktif: true,
        total_dokumen_pembanding: totalPembanding,
        skor_korpus: 0,
        skor_revisi_sendiri: 0,
        jumlah_dokumen_cocok: 0,
        dokumen_cocok: [],
        revisi_sendiri: [],
        teks_hash: targetHash,
      };
    }

    const k = ukuranShingle(targetTokens.length);
    const targetShingles = buatShingles(targetTokens, k);
    const segmenTarget = pecahSegmen(teksUtuh);

    const matchedShinglesOtherUsers = new Set();
    const cocokOrangLain = [];
    const cocokSendiri = [];

    for (const doc of kandidat) {
      const teksKandidat = String(doc.teks_lengkap || '').trim();
      if (!teksKandidat) continue;

      const candTokens = tokenisasiKata(teksKandidat);
      if (candTokens.length < 4) continue;

      const isSameUser = Boolean(
        (userId && doc.user_id && String(userId) === String(doc.user_id))
        || (!userId && emailNorm && doc.user_email && emailNorm === String(doc.user_email).trim().toLowerCase()),
      );

      const candHash = doc.teks_hash || hitungHashTeks(teksKandidat);
      let containment = 0;
      let jaccard = 0;
      let overlapShingles = [];

      if (candHash && candHash === targetHash) {
        containment = 1;
        jaccard = 1;
        overlapShingles = Array.from(targetShingles);
      } else {
        const kBanding = Math.min(k, candTokens.length);
        const setTarget = kBanding === k ? targetShingles : buatShingles(targetTokens, kBanding);
        const setCand = buatShingles(candTokens, kBanding);

        if (!setTarget.size || !setCand.size) continue;

        let irisan = 0;
        for (const sh of setTarget) {
          if (setCand.has(sh)) {
            irisan += 1;
            if (kBanding === k && !isSameUser) {
              overlapShingles.push(sh);
            }
          }
        }

        if (irisan === 0) continue;
        containment = irisan / setTarget.size;
        const gabungan = setTarget.size + setCand.size - irisan;
        jaccard = gabungan > 0 ? irisan / gabungan : 0;
      }

      const persentase = Math.min(100, Math.round(containment * 100));
      const persentaseJaccard = Math.min(100, Math.round(jaccard * 100));

      if (persentase < AMBANG_MIN_KEMIRIPAN_PERSEN) continue;

      if (!isSameUser) {
        for (const sh of overlapShingles) {
          matchedShinglesOtherUsers.add(sh);
        }
      }

      const kutipanCocok = ekstrakKutipanCocok(segmenTarget, candTokens, k);

      // Metadata aman privasi: tidak pernah mengekspos email/NIM pemilik lain
      const entri = {
        dokumen_id: doc.dokumen_id,
        judul: doc.judul || 'Dokumen Tanpa Judul',
        jenis_dokumen: doc.jenis_dokumen || 'Dokumen',
        created_at: doc.created_at || null,
        persentase,
        jaccard: persentaseJaccard,
        is_same_user: isSameUser,
        jumlah_kutipan_cocok: kutipanCocok.length,
        kutipan_cocok: kutipanCocok,
      };

      if (isSameUser) {
        cocokSendiri.push(entri);
      } else {
        cocokOrangLain.push(entri);
      }
    }

    cocokOrangLain.sort((a, b) => (b.persentase - a.persentase) || (b.jaccard - a.jaccard));
    cocokSendiri.sort((a, b) => (b.persentase - a.persentase) || (b.jaccard - a.jaccard));

    const maxSingleOther = cocokOrangLain.length ? cocokOrangLain[0].persentase : 0;
    const aggregateOther = targetShingles.size > 0
      ? Math.min(100, Math.round((matchedShinglesOtherUsers.size / targetShingles.size) * 100))
      : 0;
    const skorKorpus = Math.max(maxSingleOther, aggregateOther);
    const skorRevisiSendiri = cocokSendiri.length ? cocokSendiri[0].persentase : 0;

    return {
      aktif: true,
      total_dokumen_pembanding: totalPembanding,
      skor_korpus: skorKorpus,
      skor_revisi_sendiri: skorRevisiSendiri,
      jumlah_dokumen_cocok: cocokOrangLain.length,
      dokumen_cocok: cocokOrangLain.slice(0, MAKS_DOKUMEN_COCOK),
      revisi_sendiri: cocokSendiri.slice(0, MAKS_REVISI_SENDIRI),
      teks_hash: targetHash,
    };
  }

  /**
   * Menggabungkan hasil analisis LLM dengan hasil perbandingan korpus internal
   * secara hybrid. Skor akhir memakai nilai maksimum antara LLM dan Korpus
   * (sehingga salinan dari dokumen mahasiswa lain pasti menaikkan skor).
   */
  function gabungkanDenganAnalisisLlm({
    analisis,
    corpus,
    klasifikasiFn,
    tampilSumber = true,
  }) {
    const skorLlm = Math.min(100, Math.max(0, Math.round(Number(analisis?.overall_similarity_score) || 0)));
    const skorKorpus = Math.min(100, Math.max(0, Math.round(Number(corpus?.skor_korpus) || 0)));
    const skorAkhir = Math.max(skorLlm, skorKorpus);
    const klasifikasiAkhir = typeof klasifikasiFn === 'function'
      ? klasifikasiFn(skorAkhir)
      : (analisis?.classification_level || 'Rendah');

    const temuanKorpus = [];
    const kunciSudahAda = new Set();

    if (Array.isArray(corpus?.dokumen_cocok)) {
      for (const doc of corpus.dokumen_cocok) {
        if (temuanKorpus.length >= MAKS_TEMUAN_KORPUS_GABUNGAN) break;
        const labelSumber = tampilSumber
          ? `Dokumen Internal: "${doc.judul}" (${doc.jenis_dokumen}, ID ${doc.dokumen_id})`
          : null;

        const daftarKutipan = Array.isArray(doc.kutipan_cocok) && doc.kutipan_cocok.length
          ? doc.kutipan_cocok
          : [{
              text: `Kemiripan keseluruhan ${doc.persentase}% terhadap dokumen pembanding internal.`,
              similarity_percentage: doc.persentase,
            }];

        for (const kutipan of daftarKutipan) {
          if (temuanKorpus.length >= MAKS_TEMUAN_KORPUS_GABUNGAN) break;
          const kunci = normalisasiTeks(kutipan.text);
          if (!kunci || kunciSudahAda.has(kunci)) continue;
          kunciSudahAda.add(kunci);

          temuanKorpus.push({
            text: kutipan.text,
            similarity_percentage: kutipan.similarity_percentage,
            source_reference: labelSumber,
          });
        }
      }
    }

    const temuanLlm = Array.isArray(analisis?.flagged_passages) ? analisis.flagged_passages : [];
    const temuanGabungan = [...temuanKorpus];
    for (const item of temuanLlm) {
      if (temuanGabungan.length >= MAKS_TOTAL_TEMUAN) break;
      const kunci = normalisasiTeks(item?.text);
      if (kunci && kunciSudahAda.has(kunci)) continue;
      if (kunci) kunciSudahAda.add(kunci);
      temuanGabungan.push({
        ...item,
        source_reference: tampilSumber ? (item.source_reference ?? null) : null,
      });
    }

    const ringkasanKorpus = {
      aktif: true,
      metode: 'n-gram shingling (containment + jaccard)',
      skor_llm: skorLlm,
      skor_korpus: skorKorpus,
      skor_akhir: skorAkhir,
      skor_revisi_sendiri: corpus?.skor_revisi_sendiri || 0,
      dinaikkan_oleh_korpus: skorKorpus > skorLlm,
      total_dokumen_pembanding: corpus?.total_dokumen_pembanding || 0,
      jumlah_dokumen_cocok: corpus?.jumlah_dokumen_cocok || 0,
      dokumen_cocok: (corpus?.dokumen_cocok || []).map((doc) => ({
        ...doc,
        judul: tampilSumber ? doc.judul : 'Dokumen Internal (Sumber Disembunyikan)',
      })),
      revisi_sendiri: corpus?.revisi_sendiri || [],
    };

    return {
      analisisGabungan: {
        ...analisis,
        overall_similarity_score: skorAkhir,
        classification_level: klasifikasiAkhir,
        flagged_passages: temuanGabungan,
        corpus_similarity: ringkasanKorpus,
      },
      ringkasanKorpus,
    };
  }

  return {
    analisisKemiripanKorpus,
    gabungkanDenganAnalisisLlm,
    hitungHashTeks,
    potongTeksKorpus,
  };
}

module.exports = {
  createCorpusSimilarityService,
  normalisasiTeks,
  tokenisasiKata,
  hitungHashTeks,
  potongTeksKorpus,
};
