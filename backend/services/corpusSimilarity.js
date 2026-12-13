'use strict';

const crypto = require('crypto');

const MAKS_KARAKTER_KORPUS = 200000;
const AMBANG_MIN_KEMIRIPAN_PERSEN = 5;
const MAKS_DOKUMEN_COCOK = 5;
const MAKS_REVISI_SENDIRI = 3;
const MAKS_KUTIPAN_PER_DOKUMEN = 3;
const MAKS_TEMUAN_KORPUS_GABUNGAN = 6;
const MAKS_TOTAL_TEMUAN = 15;
const MIN_KATA_BERMAKNA_PARAFRASE = 6;
const MIN_IRISAN_PARAFRASE = 5;
const AMBANG_PARAFRASE_JACCARD = 0.5;

const STOPWORDS_ID = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'pada', 'dalam', 'untuk', 'guna', 'dengan',
  'oleh', 'sebagai', 'adalah', 'merupakan', 'ialah', 'yaitu', 'yakni', 'atau',
  'serta', 'tetapi', 'tapi', 'namun', 'melainkan', 'karena', 'sebab', 'sehingga',
  'agar', 'supaya', 'jika', 'apabila', 'bila', 'maka', 'bahwa', 'ini', 'itu',
  'tersebut', 'para', 'sebuah', 'suatu', 'dapat', 'bisa', 'akan', 'telah', 'sudah',
  'sedang', 'belum', 'tidak', 'tak', 'bukan', 'sangat', 'lebih', 'paling', 'juga',
  'pun', 'saja', 'hanya', 'masih', 'harus', 'perlu', 'secara', 'antara', 'terhadap',
  'tentang', 'mengenai', 'atas', 'bawah', 'melalui', 'berdasarkan', 'ada', 'adanya',
  'menjadi', 'memiliki', 'mempunyai', 'seperti', 'misalnya', 'contoh', 'bagi',
  'sampai', 'hingga', 'saat', 'ketika', 'sebelum', 'sesudah', 'setelah', 'selama',
  'bahwa', 'kami', 'kita', 'mereka', 'anda', 'saya', 'nya', 'dll', 'dsb', 'dkk',
  'the', 'of', 'and', 'to', 'in', 'is', 'for', 'on', 'with', 'as', 'by', 'at',
  'an', 'be', 'this', 'that', 'are', 'from', 'or', 'it', 'was', 'were', 'has',
]);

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

function ekstrakKataBermakna(teks) {
  return tokenisasiKata(teks).filter((kata) => kata.length >= 3 && !STOPWORDS_ID.has(kata));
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

/**
 * Pra-pemrosesan teks untuk mengurangi false positive dari Daftar Pustaka
 * dan kutipan langsung di dalam tanda petik.
 */
function bersihkanTeksUntukAnalisis(teks, {
  abaikanDaftarPustaka = true,
  abaikanKutipan = true,
} = {}) {
  let hasil = String(teks || '').replace(/\r\n?/g, '\n');
  let daftarPustakaDipangkas = false;
  let jumlahKutipanDihapus = 0;

  if (abaikanDaftarPustaka && hasil.trim()) {
    // 1. Cari heading Daftar Pustaka / Referensi / Bibliography pada baris tersendiri (ambil kemunculan terakhir
    // agar tidak terpotong oleh entri Daftar Isi di awal dokumen).
    const reHeadingBaris = /(^|\n)[ \t]*(?:(?:bab\s+[ivx\d]+\s*[:.-]?\s*)?(?:daftar\s+pustaka|daftar\s+referensi|referensi|bibliography|references))[ \t]*:?(?=[ \t]*(?:\n|$))/gi;
    let cocokTerakhir = null;
    let m;
    while ((m = reHeadingBaris.exec(hasil)) !== null) {
      cocokTerakhir = m;
    }

    // 2. Fallback untuk ekstraksi PDF 1 baris (inline "Daftar Pustaka:" / "References:")
    if (!cocokTerakhir) {
      const reHeadingInline = /(^|[.!?\n]["”’']?\s*)(?:daftar\s+pustaka|daftar\s+referensi|bibliography|references)\s*:/gi;
      while ((m = reHeadingInline.exec(hasil)) !== null) {
        cocokTerakhir = m;
      }
    }

    if (cocokTerakhir) {
      const panjangAwalan = cocokTerakhir[1] ? cocokTerakhir[1].length : 0;
      const awalPotong = cocokTerakhir.index + panjangAwalan;
      const sebelum = hasil.slice(0, awalPotong).trim();
      const sesudah = hasil.slice(cocokTerakhir.index + cocokTerakhir[0].length).trim();
      // Pastikan memang ada isi pustaka di belakang heading
      if (sesudah.length > 0) {
        hasil = sebelum;
        daftarPustakaDipangkas = true;
      }
    }
  }

  if (abaikanKutipan && hasil.trim()) {
    // Batasi panjang kutipan 4..600 karakter tanpa baris kosong ganda agar tanda petik
    // tak berpasangan tidak menghapus sisa dokumen.
    const reKutipanLurus = /"((?:[^"\n]|\n(?!\n)){4,600})"/g;
    const reKutipanLengkung = /“((?:[^”\n]|\n(?!\n)){4,600})”/g;

    hasil = hasil.replace(reKutipanLurus, () => {
      jumlahKutipanDihapus += 1;
      return ' ';
    });
    hasil = hasil.replace(reKutipanLengkung, () => {
      jumlahKutipanDihapus += 1;
      return ' ';
    });
  }

  hasil = hasil.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

  return {
    teks: hasil,
    opsi: {
      abaikan_daftar_pustaka: Boolean(abaikanDaftarPustaka),
      abaikan_kutipan: Boolean(abaikanKutipan),
    },
    daftar_pustaka_dipangkas: daftarPustakaDipangkas,
    jumlah_kutipan_dihapus: jumlahKutipanDihapus,
  };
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

function hitungKemiripanParafraseSegmen(setTarget, daftarSetKandidat) {
  if (setTarget.size < MIN_KATA_BERMAKNA_PARAFRASE || !daftarSetKandidat.length) {
    return { jaccard: 0, irisan: 0 };
  }

  let terbaikJaccard = 0;
  let terbaikIrisan = 0;

  for (const setCand of daftarSetKandidat) {
    if (setCand.size < MIN_KATA_BERMAKNA_PARAFRASE) continue;
    let irisan = 0;
    for (const kata of setTarget) {
      if (setCand.has(kata)) irisan += 1;
    }
    if (irisan < MIN_IRISAN_PARAFRASE) continue;

    const gabungan = setTarget.size + setCand.size - irisan;
    const jaccard = gabungan > 0 ? irisan / gabungan : 0;
    if (jaccard > terbaikJaccard) {
      terbaikJaccard = jaccard;
      terbaikIrisan = irisan;
    }
  }

  return { jaccard: terbaikJaccard, irisan: terbaikIrisan };
}

function ekstrakKutipanCocok(segmenTarget, candidateTokens, kUtama, segmenKandidat = []) {
  if (!segmenTarget.length || !candidateTokens.length) return [];

  const kSeg = Math.min(kUtama, 3);
  const candidateShinglesSeg = buatShingles(candidateTokens, kSeg);
  const candidateWordSet = new Set(candidateTokens);
  const daftarSetKandidat = Array.isArray(segmenKandidat)
    ? segmenKandidat
      .map((s) => new Set(ekstrakKataBermakna(s)))
      .filter((set) => set.size >= MIN_KATA_BERMAKNA_PARAFRASE)
    : [];

  const hasil = [];
  const sudahAda = new Set();

  for (const segmen of segmenTarget) {
    const tokens = tokenisasiKata(segmen);
    if (tokens.length < 4) continue;

    let rasio;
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

    let persen = Math.round(rasio * 100);
    let tipe = 'leksikal';

    // Jika pencocokan leksikal n-gram belum mencapai 50%, cek parafrase ringan
    // berbasis bag-of-words Jaccard kata bermakna (minimal 6 kata bermakna).
    if (persen < 50 && daftarSetKandidat.length > 0) {
      const setTarget = new Set(ekstrakKataBermakna(segmen));
      if (setTarget.size >= MIN_KATA_BERMAKNA_PARAFRASE) {
        const para = hitungKemiripanParafraseSegmen(setTarget, daftarSetKandidat);
        if (para.irisan >= MIN_IRISAN_PARAFRASE && para.jaccard >= AMBANG_PARAFRASE_JACCARD) {
          persen = Math.round(para.jaccard * 100);
          tipe = 'parafrase';
        }
      }
    }

    if (persen < 50) continue;

    const kunci = tokens.join(' ');
    if (sudahAda.has(kunci)) continue;
    sudahAda.add(kunci);

    const teksRingkas = segmen.length > 320 ? `${segmen.slice(0, 317).trimEnd()}...` : segmen;
    hasil.push({
      text: teksRingkas,
      similarity_percentage: Math.min(100, Math.max(1, persen)),
      tipe,
      _len: tokens.length,
    });
  }

  hasil.sort((a, b) => (b.similarity_percentage - a.similarity_percentage) || (b._len - a._len));
  return hasil.slice(0, MAKS_KUTIPAN_PER_DOKUMEN).map(({ text, similarity_percentage, tipe }) => ({
    text,
    similarity_percentage,
    tipe,
  }));
}

function hitungSkorParafraseDokumen(segmenTargetInfo, daftarSetKandidat, totalBobotTarget) {
  if (!segmenTargetInfo.length || !daftarSetKandidat.length || totalBobotTarget <= 0) {
    return 0;
  }

  let bobotCocok = 0;
  for (const info of segmenTargetInfo) {
    if (info.kataBermaknaSet.size < MIN_KATA_BERMAKNA_PARAFRASE) continue;
    const para = hitungKemiripanParafraseSegmen(info.kataBermaknaSet, daftarSetKandidat);
    if (para.irisan >= MIN_IRISAN_PARAFRASE && para.jaccard >= AMBANG_PARAFRASE_JACCARD) {
      bobotCocok += info.jumlahKata * para.jaccard;
    }
  }

  return Math.min(100, Math.round((bobotCocok / totalBobotTarget) * 100));
}

const MAKS_CACHE_KORPUS = 500;
const BATCH_YIELD_KORPUS = 20;

function createCorpusSimilarityService({ db }) {
  // Cache token, shingle, dan segmen bermakna per dokumen_id + filterKey agar dokumen
  // lama tidak ditokenisasi ulang pada setiap unggahan baru.
  const dokumenCache = new Map();
  let lastCorpusVersion = typeof db?.getCorpusVersion === 'function' ? db.getCorpusVersion() : -1;
  let cacheHits = 0;
  let cacheMisses = 0;

  function invalidateCache(dokumenId = null) {
    if (!dokumenId) {
      dokumenCache.clear();
      return;
    }
    const prefix = `${String(dokumenId)}::`;
    for (const key of dokumenCache.keys()) {
      if (key.startsWith(prefix)) dokumenCache.delete(key);
    }
  }

  function getCacheStats() {
    return {
      size: dokumenCache.size,
      hits: cacheHits,
      misses: cacheMisses,
    };
  }

  function sinkronkanCacheDenganKorpus(kandidat) {
    const versiSaatIni = typeof db?.getCorpusVersion === 'function' ? db.getCorpusVersion() : null;
    if (versiSaatIni !== null && versiSaatIni === lastCorpusVersion) {
      return;
    }

    const idAktif = new Set(kandidat.map((d) => String(d.dokumen_id || '')));
    for (const [key, val] of dokumenCache.entries()) {
      if (!idAktif.has(val.dokumenId)) {
        dokumenCache.delete(key);
      }
    }
    if (versiSaatIni !== null) lastCorpusVersion = versiSaatIni;
  }

  function ambilIndeksKandidat(doc, { abaikanDaftarPustaka, abaikanKutipan, filterKey }) {
    const teksKandidatMentah = String(doc.teks_lengkap || '').trim();
    if (!teksKandidatMentah) return null;

    const rawHash = doc.teks_hash || hitungHashTeks(teksKandidatMentah);
    const cacheKey = `${String(doc.dokumen_id || '')}::${filterKey}`;
    const existing = dokumenCache.get(cacheKey);

    if (existing && existing.rawHash === rawHash) {
      cacheHits += 1;
      // Refresh posisi LRU
      dokumenCache.delete(cacheKey);
      dokumenCache.set(cacheKey, existing);
      return existing;
    }

    cacheMisses += 1;
    const teksKandidat = (abaikanDaftarPustaka || abaikanKutipan)
      ? bersihkanTeksUntukAnalisis(teksKandidatMentah, {
          abaikanDaftarPustaka,
          abaikanKutipan,
        }).teks
      : teksKandidatMentah;

    const tokens = tokenisasiKata(teksKandidat);
    const compareHash = (abaikanDaftarPustaka || abaikanKutipan)
      ? hitungHashTeks(teksKandidat)
      : rawHash;
    const segmen = pecahSegmen(teksKandidat);
    const daftarSetKandidat = segmen
      .map((s) => new Set(ekstrakKataBermakna(s)))
      .filter((set) => set.size >= MIN_KATA_BERMAKNA_PARAFRASE);
    const meaningfulDocSet = new Set();
    for (const setSeg of daftarSetKandidat) {
      for (const w of setSeg) meaningfulDocSet.add(w);
    }

    const entry = {
      dokumenId: String(doc.dokumen_id || ''),
      rawHash,
      compareHash,
      tokens,
      segmen,
      daftarSetKandidat,
      meaningfulDocSet,
      shinglesByK: new Map(),
    };

    if (dokumenCache.size >= MAKS_CACHE_KORPUS) {
      const oldestKey = dokumenCache.keys().next().value;
      if (oldestKey !== undefined) dokumenCache.delete(oldestKey);
    }
    dokumenCache.set(cacheKey, entry);
    return entry;
  }

  function ambilShinglesKandidat(entry, kBanding) {
    let setCand = entry.shinglesByK.get(kBanding);
    if (!setCand) {
      setCand = buatShingles(entry.tokens, kBanding);
      entry.shinglesByK.set(kBanding, setCand);
    }
    return setCand;
  }

  function bangunKonteksTarget({
    teks,
    userId = null,
    userEmail = null,
    excludeDokumenId = null,
    abaikanDaftarPustaka = true,
    abaikanKutipan = true,
  }, kandidat) {
    const teksUtuh = potongTeksKorpus(teks);
    const targetHash = hitungHashTeks(teksUtuh);
    const praTarget = bersihkanTeksUntukAnalisis(teksUtuh, {
      abaikanDaftarPustaka,
      abaikanKutipan,
    });
    const teksAnalisis = praTarget.teks;
    const targetCompareHash = hitungHashTeks(teksAnalisis);
    const targetTokens = tokenisasiKata(teksAnalisis);
    const userIdNorm = userId ? String(userId).trim().toLowerCase() : null;
    const emailNorm = userEmail ? String(userEmail).trim().toLowerCase() : null;
    const excludeDokumenIdNorm = excludeDokumenId ? String(excludeDokumenId).trim().toLowerCase() : null;
    const filterKey = `${abaikanDaftarPustaka ? '1' : '0'}:${abaikanKutipan ? '1' : '0'}`;

    const filterPengecualian = {
      abaikan_daftar_pustaka: praTarget.opsi.abaikan_daftar_pustaka,
      abaikan_kutipan: praTarget.opsi.abaikan_kutipan,
      daftar_pustaka_dipangkas: praTarget.daftar_pustaka_dipangkas,
      jumlah_kutipan_dihapus: praTarget.jumlah_kutipan_dihapus,
    };

    const daftarKandidat = Array.isArray(kandidat) ? kandidat : [];
    sinkronkanCacheDenganKorpus(daftarKandidat);

    const k = ukuranShingle(targetTokens.length);
    const targetShingles = buatShingles(targetTokens, k);
    const segmenTarget = pecahSegmen(teksAnalisis);
    const segmenTargetInfo = segmenTarget.map((seg) => ({
      teks: seg,
      jumlahKata: tokenisasiKata(seg).length,
      kataBermaknaSet: new Set(ekstrakKataBermakna(seg)),
    }));
    const targetMeaningfulSet = new Set();
    for (const info of segmenTargetInfo) {
      if (info.kataBermaknaSet.size >= MIN_KATA_BERMAKNA_PARAFRASE) {
        for (const w of info.kataBermaknaSet) targetMeaningfulSet.add(w);
      }
    }
    const totalBobotTarget = segmenTargetInfo.reduce((acc, s) => acc + s.jumlahKata, 0) || targetTokens.length;

    return {
      targetHash,
      targetCompareHash,
      targetTokens,
      userId,
      userIdNorm,
      emailNorm,
      excludeDokumenIdNorm,
      abaikanDaftarPustaka,
      abaikanKutipan,
      filterKey,
      filterPengecualian,
      kandidat: daftarKandidat,
      k,
      targetShingles,
      segmenTarget,
      segmenTargetInfo,
      targetMeaningfulSet,
      totalBobotTarget,
    };
  }

  function siapkanKonteksTarget(params) {
    const kandidat = db.listCorpusDocuments(params?.excludeDokumenId || null);
    return bangunKonteksTarget(params || {}, kandidat);
  }

  async function siapkanKonteksTargetAsync(params) {
    const kandidat = await db.listCorpusDocuments(params?.excludeDokumenId || null);
    return bangunKonteksTarget(params || {}, kandidat);
  }

  function evaluasiSatuKandidat(doc, ctx, matchedShinglesOtherUsers, cocokOrangLain, cocokSendiri) {
    if (
      ctx.excludeDokumenIdNorm
      && String(doc.dokumen_id || '').trim().toLowerCase() === ctx.excludeDokumenIdNorm
    ) {
      return;
    }

    const entry = ambilIndeksKandidat(doc, ctx);
    if (!entry || entry.tokens.length < 4) return;

    const docUserId = doc.user_id ? String(doc.user_id).trim().toLowerCase() : null;
    const docEmail = doc.user_email ? String(doc.user_email).trim().toLowerCase() : null;
    const isSameUser = Boolean(
      (ctx.userIdNorm && docUserId && ctx.userIdNorm === docUserId)
      || (ctx.emailNorm && docEmail && ctx.emailNorm === docEmail),
    );

    let containment = 0;
    let jaccard = 0;
    let overlapShingles = [];

    if (entry.compareHash && entry.compareHash === ctx.targetCompareHash) {
      containment = 1;
      jaccard = 1;
      overlapShingles = Array.from(ctx.targetShingles);
    } else {
      const kBanding = Math.min(ctx.k, entry.tokens.length);
      const setTarget = kBanding === ctx.k ? ctx.targetShingles : buatShingles(ctx.targetTokens, kBanding);
      const setCand = ambilShinglesKandidat(entry, kBanding);

      if (setTarget.size && setCand.size) {
        let irisan = 0;
        for (const sh of setTarget) {
          if (setCand.has(sh)) {
            irisan += 1;
            if (kBanding === ctx.k && !isSameUser) {
              overlapShingles.push(sh);
            }
          }
        }

        if (irisan > 0) {
          containment = irisan / setTarget.size;
          const gabungan = setTarget.size + setCand.size - irisan;
          jaccard = gabungan > 0 ? irisan / gabungan : 0;
        }
      }
    }

    const persentaseLeksikal = Math.min(100, Math.round(containment * 100));
    const persentaseJaccard = Math.min(100, Math.round(jaccard * 100));

    // Pre-filter cepat tingkat dokumen: lewati perhitungan parafrase per-segmen jika
    // irisan kata bermakna tingkat dokumen < MIN_IRISAN_PARAFRASE.
    let layakParafrase = false;
    if (persentaseLeksikal < 100 && ctx.targetMeaningfulSet.size >= MIN_KATA_BERMAKNA_PARAFRASE
        && entry.meaningfulDocSet.size >= MIN_KATA_BERMAKNA_PARAFRASE) {
      let irisanDok = 0;
      const [lebihKecil, lebihBesar] = ctx.targetMeaningfulSet.size <= entry.meaningfulDocSet.size
        ? [ctx.targetMeaningfulSet, entry.meaningfulDocSet]
        : [entry.meaningfulDocSet, ctx.targetMeaningfulSet];
      for (const w of lebihKecil) {
        if (lebihBesar.has(w)) {
          irisanDok += 1;
          if (irisanDok >= MIN_IRISAN_PARAFRASE) {
            layakParafrase = true;
            break;
          }
        }
      }
    }

    const persentaseParafrase = layakParafrase
      ? hitungSkorParafraseDokumen(ctx.segmenTargetInfo, entry.daftarSetKandidat, ctx.totalBobotTarget)
      : 0;

    const persentase = Math.max(persentaseLeksikal, persentaseParafrase);
    if (persentase < AMBANG_MIN_KEMIRIPAN_PERSEN) return;

    if (!isSameUser) {
      for (const sh of overlapShingles) {
        matchedShinglesOtherUsers.add(sh);
      }
    }

    const kutipanCocok = ekstrakKutipanCocok(
      ctx.segmenTarget,
      entry.tokens,
      ctx.k,
      layakParafrase ? entry.segmen : [],
    );
    const adaParafrase = persentaseParafrase >= AMBANG_MIN_KEMIRIPAN_PERSEN
      || kutipanCocok.some((q) => q.tipe === 'parafrase');
    const adaLeksikal = persentaseLeksikal >= AMBANG_MIN_KEMIRIPAN_PERSEN;
    let tipeKecocokan = 'leksikal';
    if (adaParafrase && adaLeksikal) tipeKecocokan = 'kombinasi';
    else if (adaParafrase) tipeKecocokan = 'parafrase';

    const entri = {
      dokumen_id: doc.dokumen_id,
      judul: doc.judul || 'Dokumen Tanpa Judul',
      jenis_dokumen: doc.jenis_dokumen || 'Dokumen',
      created_at: doc.created_at || null,
      persentase,
      skor_leksikal: persentaseLeksikal,
      skor_parafrase: persentaseParafrase,
      jaccard: persentaseJaccard,
      tipe_kecocokan: tipeKecocokan,
      is_same_user: isSameUser,
      jumlah_kutipan_cocok: kutipanCocok.length,
      kutipan_cocok: kutipanCocok,
    };

    if (isSameUser) cocokSendiri.push(entri);
    else cocokOrangLain.push(entri);
  }

  function susunHasilKorpus(ctx, matchedShinglesOtherUsers, cocokOrangLain, cocokSendiri) {
    cocokOrangLain.sort((a, b) => (b.persentase - a.persentase) || (b.jaccard - a.jaccard));
    cocokSendiri.sort((a, b) => (b.persentase - a.persentase) || (b.jaccard - a.jaccard));

    const maxSingleOther = cocokOrangLain.length ? cocokOrangLain[0].persentase : 0;
    const aggregateOther = ctx.targetShingles.size > 0
      ? Math.min(100, Math.round((matchedShinglesOtherUsers.size / ctx.targetShingles.size) * 100))
      : 0;
    const skorKorpus = Math.max(maxSingleOther, aggregateOther);
    const skorRevisiSendiri = cocokSendiri.length ? cocokSendiri[0].persentase : 0;
    const jumlahTemuanParafrase = cocokOrangLain.reduce(
      (sum, d) => sum + d.kutipan_cocok.filter((q) => q.tipe === 'parafrase').length,
      0,
    );

    return {
      aktif: true,
      total_dokumen_pembanding: ctx.kandidat.length,
      skor_korpus: skorKorpus,
      skor_revisi_sendiri: skorRevisiSendiri,
      jumlah_dokumen_cocok: cocokOrangLain.length,
      jumlah_temuan_parafrase: jumlahTemuanParafrase,
      dokumen_cocok: cocokOrangLain.slice(0, MAKS_DOKUMEN_COCOK),
      revisi_sendiri: cocokSendiri.slice(0, MAKS_REVISI_SENDIRI),
      filter_pengecualian: ctx.filterPengecualian,
      teks_hash: ctx.targetHash,
    };
  }

  function hasilKosong(ctx) {
    return {
      aktif: true,
      total_dokumen_pembanding: ctx.kandidat.length,
      skor_korpus: 0,
      skor_revisi_sendiri: 0,
      jumlah_dokumen_cocok: 0,
      jumlah_temuan_parafrase: 0,
      dokumen_cocok: [],
      revisi_sendiri: [],
      filter_pengecualian: ctx.filterPengecualian,
      teks_hash: ctx.targetHash,
    };
  }

  /**
   * Versi sinkron (kompatibel penuh dengan seluruh unit test & pemanggil sinkron).
   */
  function analisisKemiripanKorpus(params) {
    const ctx = siapkanKonteksTarget(params || {});
    if (!ctx.targetTokens.length || !ctx.kandidat.length) {
      return hasilKosong(ctx);
    }

    const matchedShinglesOtherUsers = new Set();
    const cocokOrangLain = [];
    const cocokSendiri = [];

    for (const doc of ctx.kandidat) {
      evaluasiSatuKandidat(doc, ctx, matchedShinglesOtherUsers, cocokOrangLain, cocokSendiri);
    }

    return susunHasilKorpus(ctx, matchedShinglesOtherUsers, cocokOrangLain, cocokSendiri);
  }

  /**
   * Versi asinkron bertahap: yield ke event loop setiap BATCH_YIELD_KORPUS dokumen
   * agar korpus besar tidak memblokir permintaan HTTP lain.
   */
  async function analisisKemiripanKorpusAsync(params) {
    const ctx = await siapkanKonteksTargetAsync(params || {});
    if (!ctx.targetTokens.length || !ctx.kandidat.length) {
      return hasilKosong(ctx);
    }

    const matchedShinglesOtherUsers = new Set();
    const cocokOrangLain = [];
    const cocokSendiri = [];

    for (let i = 0; i < ctx.kandidat.length; i += 1) {
      evaluasiSatuKandidat(ctx.kandidat[i], ctx, matchedShinglesOtherUsers, cocokOrangLain, cocokSendiri);
      if ((i + 1) % BATCH_YIELD_KORPUS === 0 && i + 1 < ctx.kandidat.length) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    return susunHasilKorpus(ctx, matchedShinglesOtherUsers, cocokOrangLain, cocokSendiri);
  }

  /**
   * Menggabungkan hasil analisis LLM dengan hasil perbandingan korpus internal
   * secara hybrid. Skor akhir memakai nilai maksimum antara LLM dan Korpus
   * (sehingga salinan maupun parafrase ringan dari dokumen mahasiswa lain pasti menaikkan skor).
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

        const daftarKutipan = Array.isArray(doc.kutipan_cocok) && doc.kutipan_cocok.length
          ? doc.kutipan_cocok
          : [{
              text: `Kemiripan keseluruhan ${doc.persentase}% terhadap dokumen pembanding internal.`,
              similarity_percentage: doc.persentase,
              tipe: doc.tipe_kecocokan === 'parafrase' ? 'parafrase' : 'leksikal',
            }];

        for (const kutipan of daftarKutipan) {
          if (temuanKorpus.length >= MAKS_TEMUAN_KORPUS_GABUNGAN) break;
          const kunci = normalisasiTeks(kutipan.text);
          if (!kunci || kunciSudahAda.has(kunci)) continue;
          kunciSudahAda.add(kunci);

          const tipeMatch = kutipan.tipe === 'parafrase' ? 'parafrase' : 'leksikal';
          const tagTipe = tipeMatch === 'parafrase' ? ' [Parafrase]' : '';
          const labelSumber = tampilSumber
            ? `Dokumen Internal${tagTipe}: "${doc.judul}" (${doc.jenis_dokumen}, ID ${doc.dokumen_id})`
            : null;

          temuanKorpus.push({
            text: kutipan.text,
            similarity_percentage: kutipan.similarity_percentage,
            source_reference: labelSumber,
            match_type: tipeMatch,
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
      metode: 'n-gram shingling + deteksi parafrase bag-of-words (Jaccard)',
      skor_llm: skorLlm,
      skor_korpus: skorKorpus,
      skor_akhir: skorAkhir,
      skor_revisi_sendiri: corpus?.skor_revisi_sendiri || 0,
      dinaikkan_oleh_korpus: skorKorpus > skorLlm,
      total_dokumen_pembanding: corpus?.total_dokumen_pembanding || 0,
      jumlah_dokumen_cocok: corpus?.jumlah_dokumen_cocok || 0,
      jumlah_temuan_parafrase: corpus?.jumlah_temuan_parafrase || 0,
      filter_pengecualian: corpus?.filter_pengecualian || null,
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
    analisisKemiripanKorpusAsync,
    gabungkanDenganAnalisisLlm,
    bersihkanTeksUntukAnalisis,
    hitungHashTeks,
    potongTeksKorpus,
    invalidateCache,
    getCacheStats,
  };
}

module.exports = {
  createCorpusSimilarityService,
  bersihkanTeksUntukAnalisis,
  ekstrakKataBermakna,
  normalisasiTeks,
  tokenisasiKata,
  hitungHashTeks,
  potongTeksKorpus,
  STOPWORDS_ID,
};
