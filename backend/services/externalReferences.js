'use strict';

const { normalisasiTeks, tokenisasiKata, ekstrakKataBermakna } = require('./corpusSimilarity');

const MAKS_KUERI_DEFAULT = 3;
const MAKS_REFERENSI_HASIL = 5;
const AMBANG_RELEVANSI_MIN = 15;
const USER_AGENT = 'deteksi-plagiarisme-api/0.7 (academic-reference-check)';

/**
 * Mengekstrak 1–3 frasa/kalimat kunci utama dari judul dan isi dokumen
 * untuk dicocokkan terhadap basis data publikasi ilmiah (Crossref / OpenAlex).
 */
function ekstrakKueriKunci({ judul = '', teks = '', maxKueri = MAKS_KUERI_DEFAULT } = {}) {
  const daftar = [];
  const sudahAda = new Set();

  const tambahKueri = (raw) => {
    const rapi = String(raw || '').replace(/\s+/g, ' ').trim();
    if (rapi.length < 10) return;
    const kata = rapi.split(' ');
    const ringkas = kata.slice(0, 16).join(' ').slice(0, 160).trim();
    const bermakna = ekstrakKataBermakna(ringkas);
    if (bermakna.length < 3) return;

    const kunci = bermakna.slice(0, 6).join(' ');
    if (sudahAda.has(kunci)) return;
    sudahAda.add(kunci);
    daftar.push(ringkas);
  };

  if (judul) tambahKueri(judul);

  const kalimat = String(teks || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 30);

  // Pilih kalimat informatif (8..35 kata, bukan heading pendek / angka halaman)
  const kandidatKalimat = [];
  for (const k of kalimat) {
    const jumlahKata = tokenisasiKata(k).length;
    if (jumlahKata < 8 || jumlahKata > 40) continue;
    if (/^--\s*\d+\s+of\s+\d+\s*--$/i.test(k)) continue;
    const bermakna = ekstrakKataBermakna(k);
    if (bermakna.length < 5) continue;
    kandidatKalimat.push({ teks: k, skor: bermakna.length });
  }

  kandidatKalimat.sort((a, b) => b.skor - a.skor);
  for (const item of kandidatKalimat) {
    if (daftar.length >= maxKueri) break;
    tambahKueri(item.teks);
  }

  return daftar.slice(0, maxKueri);
}

function hitungSkorRelevansi(judulPublikasi, kueri, kataBermaknaDokumenSet) {
  const kataPub = Array.from(new Set(ekstrakKataBermakna(judulPublikasi)));
  if (!kataPub.length) return 0;

  const kataKueriSet = new Set(ekstrakKataBermakna(kueri));
  let cocokKueri = 0;
  let cocokDok = 0;
  for (const kata of kataPub) {
    if (kataKueriSet.has(kata)) cocokKueri += 1;
    if (kataBermaknaDokumenSet.has(kata)) cocokDok += 1;
  }

  const rasioKueri = kataKueriSet.size > 0
    ? cocokKueri / Math.min(kataPub.length, kataKueriSet.size)
    : 0;
  const rasioDok = cocokDok / kataPub.length;
  const gabungan = Math.max(rasioKueri, rasioDok * 0.85);
  return Math.min(100, Math.round(gabungan * 100));
}

function formatPenulisCrossref(authors) {
  if (!Array.isArray(authors) || !authors.length) return 'Penulis tidak tercantum';
  const nama = authors
    .slice(0, 3)
    .map((a) => [a.given, a.family].filter(Boolean).join(' ').trim() || a.name || '')
    .filter(Boolean);
  if (!nama.length) return 'Penulis tidak tercantum';
  return authors.length > 3 ? `${nama.join(', ')} dkk.` : nama.join(', ');
}

function tahunCrossref(item) {
  const sumber = item?.issued?.['date-parts']?.[0]?.[0]
    || item?.published?.['date-parts']?.[0]?.[0]
    || item?.created?.['date-parts']?.[0]?.[0]
    || null;
  const angka = Number(sumber);
  return Number.isFinite(angka) && angka > 1900 ? angka : null;
}

function parseItemCrossref(item, kueri, kataDokSet) {
  const judul = Array.isArray(item?.title) ? String(item.title[0] || '').trim() : String(item?.title || '').trim();
  if (!judul) return null;
  const doi = item?.DOI ? String(item.DOI).trim() : null;
  const url = item?.URL ? String(item.URL).trim() : (doi ? `https://doi.org/${doi}` : null);
  const penerbit = Array.isArray(item?.['container-title']) && item['container-title'][0]
    ? String(item['container-title'][0]).trim()
    : (item?.publisher ? String(item.publisher).trim() : null);

  return {
    judul,
    penulis: formatPenulisCrossref(item?.author),
    tahun: tahunCrossref(item),
    penerbit,
    doi,
    url,
    sumber: 'Crossref',
    skor_relevansi: hitungSkorRelevansi(judul, kueri, kataDokSet),
    kueri,
  };
}

function formatPenulisOpenAlex(authorships) {
  if (!Array.isArray(authorships) || !authorships.length) return 'Penulis tidak tercantum';
  const nama = authorships
    .slice(0, 3)
    .map((a) => a?.author?.display_name || a?.raw_author_name || '')
    .filter(Boolean);
  if (!nama.length) return 'Penulis tidak tercantum';
  return authorships.length > 3 ? `${nama.join(', ')} dkk.` : nama.join(', ');
}

function parseItemOpenAlex(item, kueri, kataDokSet) {
  const judul = String(item?.title || item?.display_name || '').trim();
  if (!judul) return null;
  const rawDoi = item?.doi ? String(item.doi).trim() : '';
  const doi = rawDoi ? rawDoi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '') : null;
  const url = item?.primary_location?.landing_page_url
    || (doi ? `https://doi.org/${doi}` : null)
    || (item?.id ? String(item.id) : null);
  const penerbit = item?.primary_location?.source?.display_name || null;
  const tahunAngka = Number(item?.publication_year);

  return {
    judul,
    penulis: formatPenulisOpenAlex(item?.authorships),
    tahun: Number.isFinite(tahunAngka) && tahunAngka > 1900 ? tahunAngka : null,
    penerbit,
    doi,
    url,
    sumber: 'OpenAlex',
    skor_relevansi: hitungSkorRelevansi(judul, kueri, kataDokSet),
    kueri,
  };
}

function createExternalReferencesService({ config, fetchImpl = fetch }) {
  async function fetchJsonDenganBatas(url, signal) {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.json();
  }

  async function cariDiCrossref(kueri, signal, kataDokSet) {
    const base = config.EXTERNAL_REF_CROSSREF_URL || 'https://api.crossref.org/works';
    const params = new URLSearchParams({
      'query.bibliographic': kueri,
      rows: '3',
      select: 'DOI,title,author,published,issued,URL,container-title,score',
    });
    const data = await fetchJsonDenganBatas(`${base}?${params.toString()}`, signal);
    const items = Array.isArray(data?.message?.items) ? data.message.items : [];
    return items.map((item) => parseItemCrossref(item, kueri, kataDokSet)).filter(Boolean);
  }

  async function cariDiOpenAlex(kueri, signal, kataDokSet) {
    const base = config.EXTERNAL_REF_OPENALEX_URL || 'https://api.openalex.org/works';
    const params = new URLSearchParams({
      search: kueri,
      'per-page': '3',
      select: 'id,doi,title,publication_year,authorships,primary_location,relevance_score',
    });
    const data = await fetchJsonDenganBatas(`${base}?${params.toString()}`, signal);
    const items = Array.isArray(data?.results) ? data.results : [];
    return items.map((item) => parseItemOpenAlex(item, kueri, kataDokSet)).filter(Boolean);
  }

  /**
   * Menjalankan pengecekan referensi akademik terbuka secara non-blocking.
   * Tidak pernah melempar galat ke pemanggil agar analisis utama selalu berhasil.
   */
  async function cariReferensiEksternal({
    judul = '',
    teks = '',
    enabled = config.EXTERNAL_REF_CHECK_ENABLED,
    provider = config.EXTERNAL_REF_PROVIDER || 'crossref',
    timeoutMs = config.EXTERNAL_REF_TIMEOUT_MS || 4500,
  } = {}) {
    const penyedia = ['crossref', 'openalex', 'auto'].includes(String(provider || '').toLowerCase())
      ? String(provider).toLowerCase()
      : 'crossref';

    if (!enabled) {
      return {
        aktif: false,
        status: 'nonaktif',
        penyedia,
        kueri: [],
        total_ditemukan: 0,
        referensi: [],
        durasi_ms: 0,
        catatan: 'Pengecekan referensi akademik eksternal sedang dinonaktifkan.',
      };
    }

    const kueri = ekstrakKueriKunci({ judul, teks, maxKueri: MAKS_KUERI_DEFAULT });
    if (!kueri.length) {
      return {
        aktif: true,
        status: 'tanpa_kueri',
        penyedia,
        kueri: [],
        total_ditemukan: 0,
        referensi: [],
        durasi_ms: 0,
        catatan: 'Tidak cukup frasa kunci untuk melakukan pencarian referensi eksternal.',
      };
    }

    const mulai = Date.now();
    const batasMs = Math.min(Math.max(Number(timeoutMs) || 4500, 200), 15000);
    const controller = new AbortController();
    const pewaktu = setTimeout(() => controller.abort(), batasMs);

    try {
      const kataDokSet = new Set(ekstrakKataBermakna(`${judul} ${teks.slice(0, 6000)}`));

      const jalankanPenyedia = async (nama) => {
        const hasilSemua = await Promise.allSettled(
          kueri.map((q) => (nama === 'openalex'
            ? cariDiOpenAlex(q, controller.signal, kataDokSet)
            : cariDiCrossref(q, controller.signal, kataDokSet))),
        );
        const sukses = hasilSemua.filter((r) => r.status === 'fulfilled');
        if (!sukses.length) {
          const alasan = hasilSemua[0]?.reason?.message || 'gagal menghubungi layanan';
          throw new Error(alasan);
        }
        return sukses.flatMap((r) => r.value);
      };

      let mentah = [];
      let penyediaDipakai = penyedia === 'openalex' ? 'openalex' : 'crossref';
      try {
        mentah = await jalankanPenyedia(penyediaDipakai);
      } catch (errUtama) {
        if (penyedia === 'auto' && !controller.signal.aborted) {
          penyediaDipakai = 'openalex';
          mentah = await jalankanPenyedia('openalex');
        } else {
          throw errUtama;
        }
      }

      // Deduplikasi berdasarkan DOI atau judul ternormalisasi, saring relevansi minimal
      const peta = new Map();
      for (const item of mentah) {
        if (item.skor_relevansi < AMBANG_RELEVANSI_MIN) continue;
        const kunci = item.doi ? `doi:${item.doi.toLowerCase()}` : `title:${normalisasiTeks(item.judul)}`;
        const lama = peta.get(kunci);
        if (!lama || item.skor_relevansi > lama.skor_relevansi) {
          peta.set(kunci, item);
        }
      }

      const referensi = Array.from(peta.values())
        .sort((a, b) => (b.skor_relevansi - a.skor_relevansi) || ((b.tahun || 0) - (a.tahun || 0)))
        .slice(0, MAKS_REFERENSI_HASIL);

      return {
        aktif: true,
        status: 'berhasil',
        penyedia: penyediaDipakai,
        kueri,
        total_ditemukan: referensi.length,
        referensi,
        durasi_ms: Date.now() - mulai,
        catatan: null,
      };
    } catch (err) {
      const timeout = err?.name === 'AbortError' || controller.signal.aborted;
      return {
        aktif: true,
        status: timeout ? 'timeout_non_blocking' : 'gagal_non_blocking',
        penyedia,
        kueri,
        total_ditemukan: 0,
        referensi: [],
        durasi_ms: Date.now() - mulai,
        catatan: timeout
          ? `Pencarian referensi akademik eksternal melewati batas waktu ${batasMs} ms (analisis utama tetap berhasil).`
          : `Layanan referensi akademik eksternal tidak dapat dijangkau (${err?.message || 'error jaringan'}). Analisis utama tetap berhasil.`,
      };
    } finally {
      clearTimeout(pewaktu);
    }
  }

  return {
    ekstrakKueriKunci,
    cariReferensiEksternal,
  };
}

module.exports = {
  createExternalReferencesService,
  ekstrakKueriKunci,
  hitungSkorRelevansi,
};
