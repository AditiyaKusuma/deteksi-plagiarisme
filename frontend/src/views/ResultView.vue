<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  CloudUpload,
  Columns2,
  Cpu,
  Database,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Filter,
  Globe,
  Hash,
  Highlighter,
  History,
  Info,
  ListChecks,
  Loader2,
  Printer,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-vue-next';
import SimilarityBadge from '@/components/SimilarityBadge.vue';
import LoadingState from '@/components/LoadingState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import {
  request,
  downloadResultFile,
  fetchResultText,
  errorMessage,
} from '@/lib/api';
import {
  formatBytes,
  formatDateTime,
  levelForKey,
  levelKeyFromLabel,
} from '@/lib/format';
import {
  buildCsv,
  buildHighlightSegments,
  downloadBlobFile,
  highlightToneClass,
} from '@/lib/highlight';
import { btn, badge } from '@/lib/ui';

const route = useRoute();
const EM = '—';

const loading = ref(true);
const error = ref('');
const record = ref(null);
const rawRecord = ref(null);
const sort = ref('desc');
const downloading = ref(false);
const downloadError = ref('');

// Tab: 'ringkasan' | 'pratinjau'
const activeTab = ref('ringkasan');

// Pratinjau Teks & Highlight
const textLoading = ref(false);
const textError = ref('');
const textLoadedForId = ref('');
const documentText = ref('');
const documentWordCount = ref(0);
const textHighlights = ref([]);
const activeHighlightIdx = ref(-1);
const previewContainer = ref(null);

// Modal perbandingan side-by-side korpus internal
const compareOpen = ref(false);
const compareDoc = ref(null);

// Timestamp saat mencetak
const printTimestamp = ref(formatDateTime(new Date().toISOString()));

const resultId = computed(() => String(route.params.id || ''));

const level = computed(() =>
  levelForKey(levelKeyFromLabel(record.value?.classification, record.value?.score)),
);

const structurePresent = computed(
  () => record.value?.structure.filter((item) => item.present).length || 0,
);
const structureTotal = computed(() => record.value?.structure.length || 0);
const structurePercent = computed(() =>
  structureTotal.value ? Math.round((structurePresent.value / structureTotal.value) * 100) : 0,
);

const findings = computed(() => {
  const list = [...(record.value?.findings || [])];
  if (sort.value === 'desc') list.sort((a, b) => b.percentage - a.percentage);
  else if (sort.value === 'asc') list.sort((a, b) => a.percentage - b.percentage);
  return list;
});

const simulation = computed(() => /simulasi|mock/i.test(record.value?.engine || ''));

const donut = computed(() => {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const score = Math.min(Math.max(Number(record.value?.score) || 0, 0), 100);

  return {
    radius,
    circumference,
    score,
    indicator: {
      dasharray: `${(score / 100) * circumference} ${circumference}`,
      dashoffset: '0',
    },
    rest: {
      dasharray: `${((100 - score) / 100) * circumference} ${circumference}`,
      dashoffset: `${-(score / 100) * circumference}`,
    },
  };
});

const textSegments = computed(() =>
  buildHighlightSegments(documentText.value, textHighlights.value),
);

const highlightedSegments = computed(() =>
  textSegments.value.filter((seg) => seg.highlighted),
);

const selectedHighlight = computed(() => {
  if (activeHighlightIdx.value < 0) return highlightedSegments.value[0] || null;
  return (
    highlightedSegments.value.find((seg) => seg.highlightIndex === activeHighlightIdx.value)
    || highlightedSegments.value[0]
    || null
  );
});

function readBackup() {
  const stateBackup = window.history?.state?.hasilAnalisis;
  if (stateBackup && typeof stateBackup === 'object') {
    return stateBackup;
  }
  try {
    const raw = window.sessionStorage.getItem('hasilAnalisis');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function normalize(rec) {
  const meta = rec?.document_metadata || {};
  const file = rec?.berkas || {};
  const score = Number(rec?.overall_similarity_score);

  const structure = Object.entries(rec?.structure_analysis || {}).map(([name, present]) => ({
    name,
    present: present === true,
  }));

  const findingsList = (Array.isArray(rec?.flagged_passages) ? rec.flagged_passages : []).map(
    (item) => {
      const percent = Number(item?.similarity_percentage);
      return {
        percentage: Number.isNaN(percent) ? 0 : percent,
        text: item?.text || '',
        source: item?.source_reference || '',
      };
    },
  );

  const rawCorpus = rec?.corpus_similarity && typeof rec.corpus_similarity === 'object'
    ? rec.corpus_similarity
    : null;
  const corpus = rawCorpus
    ? {
        metode: rawCorpus.metode || '',
        skorLlm: Number(rawCorpus.skor_llm) || 0,
        skorKorpus: Number(rawCorpus.skor_korpus) || 0,
        skorRevisiSendiri: Number(rawCorpus.skor_revisi_sendiri) || 0,
        dinaikkanOlehKorpus: rawCorpus.dinaikkan_oleh_korpus === true,
        totalPembanding: Number(rawCorpus.total_dokumen_pembanding) || 0,
        jumlahCocok: Number(rawCorpus.jumlah_dokumen_cocok) || 0,
        jumlahTemuanParafrase: Number(rawCorpus.jumlah_temuan_parafrase) || 0,
        dokumenCocok: Array.isArray(rawCorpus.dokumen_cocok) ? rawCorpus.dokumen_cocok : [],
        revisiSendiri: Array.isArray(rawCorpus.revisi_sendiri) ? rawCorpus.revisi_sendiri : [],
      }
    : null;

  const rawFilter = rec?.filter_pengecualian || rawCorpus?.filter_pengecualian || null;
  const filterPengecualian = rawFilter && typeof rawFilter === 'object'
    ? {
        abaikanDaftarPustaka: rawFilter.abaikan_daftar_pustaka === true,
        abaikanKutipan: rawFilter.abaikan_kutipan === true,
        daftarPustakaDipangkas: rawFilter.daftar_pustaka_dipangkas === true,
        jumlahKutipanDihapus: Number(rawFilter.jumlah_kutipan_dihapus) || 0,
      }
    : null;

  const rawExt = rec?.external_references && typeof rec.external_references === 'object'
    ? rec.external_references
    : null;
  const externalReferences = rawExt
    ? {
        aktif: rawExt.aktif === true,
        status: rawExt.status || '',
        penyedia: rawExt.penyedia || 'crossref',
        kueri: Array.isArray(rawExt.kueri) ? rawExt.kueri : [],
        totalDitemukan: Number(rawExt.total_ditemukan) || 0,
        referensi: Array.isArray(rawExt.referensi) ? rawExt.referensi : [],
        durasiMs: Number(rawExt.durasi_ms) || 0,
        catatan: rawExt.catatan || null,
      }
    : null;

  const savedToHistory = rec?.riwayat_tersimpan !== false;
  const fileAvailable = savedToHistory && Boolean(file.nama_tersimpan);

  return {
    id: rec?.id || resultId.value,
    savedToHistory,
    fileAvailable,
    score: Number.isNaN(score) ? 0 : score,
    classification: rec?.classification_level || '',
    engine: rec?.analysis_engine || '',
    createdAt: rec?.created_at || null,
    time: formatDateTime(rec?.created_at),
    document: {
      title: meta.judul || EM,
      nim: meta.nim || EM,
      name: meta.nama || EM,
      jenis: meta.jenis_dokumen || EM,
      file: file.nama_asli || EM,
      size:
        file.ukuran ||
        (typeof file.ukuran_byte === 'number' ? formatBytes(file.ukuran_byte) : EM),
    },
    structure,
    findings: findingsList,
    corpus,
    filterPengecualian,
    externalReferences,
  };
}

function setError(message) {
  record.value = null;
  rawRecord.value = null;
  error.value = message;
}

function resetTextState() {
  textLoading.value = false;
  textError.value = '';
  textLoadedForId.value = '';
  documentText.value = '';
  documentWordCount.value = 0;
  textHighlights.value = [];
  activeHighlightIdx.value = -1;
}

async function load() {
  loading.value = true;
  error.value = '';
  downloadError.value = '';
  activeTab.value = 'ringkasan';
  compareOpen.value = false;
  compareDoc.value = null;
  resetTextState();

  if (!resultId.value) {
    setError('ID hasil analisis tidak ditemukan pada URL. Buka halaman ini lewat tombol "Lihat Hasil" pada riwayat.');
    loading.value = false;
    return;
  }

  // Bila hasil baru selesai dianalisis saat mode simpanRiwayat dinonaktifkan Admin,
  // langsung tampilkan dari sessionStorage/state agar tidak memicu galat 404 ke server.
  const backup = readBackup();
  if (backup && String(backup.id) === resultId.value && backup.riwayat_tersimpan === false) {
    rawRecord.value = backup;
    record.value = normalize(backup);
    loading.value = false;
    return;
  }

  try {
    const rec = await request(`/api/results/${encodeURIComponent(resultId.value)}`, {
      timeout: 60000,
    });
    rawRecord.value = rec;
    record.value = normalize(rec);
  } catch (err) {
    if (backup && String(backup.id) === resultId.value) {
      rawRecord.value = backup;
      record.value = normalize(backup);
      loading.value = false;
      return;
    }

    if (err?.status === 404) {
      setError(
        `Hasil analisis dengan ID ${resultId.value} tidak ditemukan di server. `
        + 'Kemungkinan data sudah dihapus atau mode penyimpanan riwayat sedang dinonaktifkan oleh Administrator.',
      );
    } else if (err?.network) {
      setError('Tidak dapat menghubungi server. Pastikan backend sudah berjalan (npm start).');
    } else {
      setError(errorMessage(err));
    }
  } finally {
    loading.value = false;
  }
}

async function loadDocumentText(force = false) {
  if (!record.value?.id) return;
  if (!record.value.savedToHistory) {
    textError.value = 'Teks lengkap tidak tersimpan di server karena mode Simpan Riwayat dinonaktifkan oleh Administrator.';
    return;
  }
  if (!force && textLoadedForId.value === record.value.id && documentText.value) return;

  textLoading.value = true;
  textError.value = '';
  try {
    const data = await fetchResultText(record.value.id);
    documentText.value = String(data?.teks_lengkap || '');
    documentWordCount.value = Number(data?.jumlah_kata) || 0;
    textHighlights.value = Array.isArray(data?.highlights) ? data.highlights : [];
    textLoadedForId.value = record.value.id;
    activeHighlightIdx.value = -1;
  } catch (err) {
    textError.value = errorMessage(err);
  } finally {
    textLoading.value = false;
  }
}

function openPreviewTab() {
  activeTab.value = 'pratinjau';
  loadDocumentText();
}

async function jumpToNextHighlight() {
  const total = highlightedSegments.value.length;
  if (!total) return;

  const nextIdx = activeHighlightIdx.value < 0 || activeHighlightIdx.value >= total - 1
    ? 0
    : activeHighlightIdx.value + 1;
  activeHighlightIdx.value = nextIdx;

  await nextTick();
  const root = previewContainer.value || document;
  const el = root.querySelector(`[data-highlight-idx="${nextIdx}"]`);
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function selectHighlight(idx) {
  activeHighlightIdx.value = idx;
}

function openCompareModal(doc) {
  compareDoc.value = doc;
  compareOpen.value = true;
}

function closeCompareModal() {
  compareOpen.value = false;
  compareDoc.value = null;
}

function cetak() {
  printTimestamp.value = formatDateTime(new Date().toISOString());
  nextTick(() => {
    window.print();
  });
}

function eksporJson() {
  if (!record.value) return;
  const payload = rawRecord.value || record.value;
  const content = JSON.stringify(payload, null, 2);
  downloadBlobFile(content, `hasil-analisis-${record.value.id}.json`, 'application/json;charset=utf-8');
}

function eksporCsv() {
  if (!record.value) return;
  const rec = record.value;
  const headers = [
    'ID Hasil',
    'Judul Dokumen',
    'Nama',
    'NIM',
    'Jenis Dokumen',
    'Waktu Pemeriksaan',
    'Skor Kemiripan (%)',
    'Klasifikasi',
    'Skor AI (%)',
    'Skor Korpus Internal (%)',
    'Struktur Lengkap',
    'Jumlah Temuan',
    'Mesin Analisis',
    'No Temuan',
    'Persentase Temuan (%)',
    'Sumber / Referensi',
    'Kutipan Terindikasi',
  ];

  const baseCols = [
    rec.id,
    rec.document.title,
    rec.document.name,
    rec.document.nim,
    rec.document.jenis,
    rec.time,
    Math.round(rec.score),
    rec.classification || level.value.full,
    rec.corpus ? rec.corpus.skorLlm : Math.round(rec.score),
    rec.corpus ? rec.corpus.skorKorpus : 0,
    structureTotal.value ? `${structurePresent.value}/${structureTotal.value}` : '-',
    rec.findings.length,
    rec.engine || '-',
  ];

  const rows = rec.findings.length
    ? rec.findings.map((f, idx) => [
        ...baseCols,
        idx + 1,
        Math.round(f.percentage),
        f.source || '-',
        f.text || '',
      ])
    : [[...baseCols, '-', '-', '-', 'Tidak ada kutipan yang ditandai']];

  const csv = buildCsv(headers, rows);
  downloadBlobFile(csv, `ringkasan-analisis-${rec.id}.csv`, 'text/csv;charset=utf-8');
}

async function unduhBerkas() {
  if (!record.value?.id || !record.value.fileAvailable || downloading.value) return;
  downloading.value = true;
  downloadError.value = '';
  try {
    await downloadResultFile(record.value.id, record.value.document.file || 'dokumen.pdf');
  } catch (err) {
    downloadError.value = errorMessage(err);
  } finally {
    downloading.value = false;
  }
}

function isExternalUrl(value) {
  return /^https?:\/\//i.test(String(value || ''));
}

function matchTypeLabel(tipe) {
  if (tipe === 'parafrase') return 'Parafrase';
  if (tipe === 'kombinasi') return 'Leksikal + Parafrase';
  return 'Leksikal';
}

watch(resultId, load, { immediate: true });
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
    <!-- ==================== LAPORAN CETAK FORMAL (A4) ==================== -->
    <article v-if="record" class="hidden print:block text-slate-900">
      <header class="border-b-2 border-slate-900 pb-4">
        <p class="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
          Sistem Deteksi Plagiarisme Akademik
        </p>
        <h1 class="mt-1 text-xl font-extrabold tracking-tight text-slate-950">
          Laporan Hasil Pemeriksaan Orisinalitas Dokumen Tugas Akhir
        </h1>
        <div class="mt-2.5 flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-slate-600">
          <span><strong>ID Hasil:</strong> {{ record.id }}</span>
          <span><strong>Waktu Periksa:</strong> {{ record.time }}</span>
          <span><strong>Waktu Cetak:</strong> {{ printTimestamp }}</span>
          <span><strong>Mesin:</strong> {{ record.engine || EM }}</span>
        </div>
      </header>

      <!-- Informasi Dokumen (Cetak) -->
      <section class="mt-5 print-avoid-break">
        <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700">1. Informasi Dokumen</h2>
        <table class="mt-2 w-full border border-slate-300 text-xs">
          <tbody>
            <tr class="border-b border-slate-200">
              <th class="w-40 bg-slate-50 px-3 py-1.5 text-left font-semibold text-slate-700">Judul Dokumen</th>
              <td class="px-3 py-1.5 font-semibold text-slate-900" colspan="3">{{ record.document.title }}</td>
            </tr>
            <tr class="border-b border-slate-200">
              <th class="bg-slate-50 px-3 py-1.5 text-left font-semibold text-slate-700">Nama Mahasiswa</th>
              <td class="px-3 py-1.5">{{ record.document.name }}</td>
              <th class="w-32 bg-slate-50 px-3 py-1.5 text-left font-semibold text-slate-700">NIM</th>
              <td class="px-3 py-1.5">{{ record.document.nim }}</td>
            </tr>
            <tr class="border-b border-slate-200">
              <th class="bg-slate-50 px-3 py-1.5 text-left font-semibold text-slate-700">Jenis Dokumen</th>
              <td class="px-3 py-1.5">{{ record.document.jenis }}</td>
              <th class="bg-slate-50 px-3 py-1.5 text-left font-semibold text-slate-700">Berkas</th>
              <td class="px-3 py-1.5">
                {{ record.document.file }}
                <template v-if="record.document.size !== EM"> ({{ record.document.size }})</template>
              </td>
            </tr>
            <tr v-if="record.filterPengecualian">
              <th class="bg-slate-50 px-3 py-1.5 text-left font-semibold text-slate-700">Filter Analisis</th>
              <td class="px-3 py-1.5" colspan="3">
                Daftar Pustaka:
                <strong>{{ record.filterPengecualian.abaikanDaftarPustaka ? 'Diabaikan' : 'Disertakan' }}</strong>
                &nbsp;&middot;&nbsp;
                Kutipan Langsung:
                <strong>{{ record.filterPengecualian.abaikanKutipan ? 'Diabaikan' : 'Disertakan' }}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- Ringkasan Skor AI vs Korpus (Cetak) -->
      <section class="mt-5 print-avoid-break">
        <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700">
          2. Ringkasan Skor Kemiripan (AI vs Korpus Internal)
        </h2>
        <table class="mt-2 w-full border border-slate-300 text-xs">
          <thead>
            <tr class="border-b border-slate-300 bg-slate-100 text-left">
              <th class="px-3 py-1.5 font-bold">Skor Akhir</th>
              <th class="px-3 py-1.5 font-bold">Klasifikasi</th>
              <th class="px-3 py-1.5 font-bold">Skor Analisis AI</th>
              <th class="px-3 py-1.5 font-bold">Skor Korpus Internal</th>
              <th class="px-3 py-1.5 font-bold">Bagian Orisinal</th>
              <th class="px-3 py-1.5 font-bold">Total Temuan</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="px-3 py-2 text-base font-extrabold text-slate-950">{{ Math.round(record.score) }}%</td>
              <td class="px-3 py-2 font-semibold">{{ level.full }}</td>
              <td class="px-3 py-2">{{ record.corpus ? `${record.corpus.skorLlm}%` : `${Math.round(record.score)}%` }}</td>
              <td class="px-3 py-2">
                {{ record.corpus ? `${record.corpus.skorKorpus}% (${record.corpus.jumlahCocok} dok. cocok)` : '—' }}
              </td>
              <td class="px-3 py-2">{{ Math.max(0, 100 - Math.round(record.score)) }}%</td>
              <td class="px-3 py-2">{{ record.findings.length }} bagian</td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- Checklist Struktur Dokumen (Cetak) -->
      <section v-if="structureTotal" class="mt-5 print-avoid-break">
        <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700">
          3. Checklist Kelengkapan Struktur Dokumen ({{ structurePresent }}/{{ structureTotal }} &mdash; {{ structurePercent }}%)
        </h2>
        <table class="mt-2 w-full border border-slate-300 text-xs">
          <thead>
            <tr class="border-b border-slate-300 bg-slate-100 text-left">
              <th class="w-10 px-3 py-1.5 font-bold">No</th>
              <th class="px-3 py-1.5 font-bold">Komponen Struktur ({{ record.document.jenis }})</th>
              <th class="w-36 px-3 py-1.5 font-bold">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(item, idx) in record.structure"
              :key="`print-str-${item.name}`"
              class="border-b border-slate-200"
            >
              <td class="px-3 py-1.5">{{ idx + 1 }}</td>
              <td class="px-3 py-1.5 font-medium">{{ item.name }}</td>
              <td class="px-3 py-1.5 font-semibold" :class="item.present ? 'text-emerald-700' : 'text-rose-700'">
                {{ item.present ? 'Terdeteksi' : 'Tidak Ditemukan' }}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- Daftar Kutipan Terindikasi (Cetak) -->
      <section class="mt-5">
        <h2 class="text-xs font-bold uppercase tracking-wider text-slate-700">
          4. Daftar Kutipan Terindikasi Kemiripan ({{ findings.length }})
        </h2>
        <table v-if="findings.length" class="mt-2 w-full border border-slate-300 text-xs">
          <thead>
            <tr class="border-b border-slate-300 bg-slate-100 text-left">
              <th class="w-10 px-3 py-1.5 font-bold">No</th>
              <th class="w-20 px-3 py-1.5 font-bold">Skor</th>
              <th class="px-3 py-1.5 font-bold">Kutipan &amp; Indikasi Sumber</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(finding, index) in findings"
              :key="`print-find-${index}`"
              class="border-b border-slate-200 align-top"
            >
              <td class="px-3 py-2">{{ index + 1 }}</td>
              <td class="px-3 py-2 font-bold">{{ Math.round(finding.percentage) }}%</td>
              <td class="px-3 py-2">
                <p class="leading-relaxed">“{{ finding.text || 'Kutipan tidak tersedia.' }}”</p>
                <p v-if="finding.source" class="mt-1 text-[10px] text-slate-600">
                  <strong>Sumber / Pembanding:</strong> {{ finding.source }}
                </p>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="mt-2 rounded border border-slate-200 px-3 py-2 text-xs text-slate-600">
          Tidak ditemukan bagian dengan indikasi kemiripan tinggi.
        </p>
      </section>

      <!-- Catatan Metodologi & Verifikasi (Cetak) -->
      <section class="mt-5 rounded border border-slate-300 bg-slate-50 px-3.5 py-3 text-[11px] leading-relaxed text-slate-700 print-avoid-break">
        <h2 class="text-xs font-bold uppercase tracking-wider text-slate-800">
          5. Catatan Metodologi &amp; Verifikasi Akademik
        </h2>
        <ul class="mt-1.5 list-disc space-y-1 pl-4">
          <li>
            Laporan ini disusun berdasarkan analisis semantik AI dan pencocokan korpus internal (n-gram shingle &amp; deteksi parafrase kalimat).
          </li>
          <li>
            Skor kemiripan merupakan <strong>indikasi awal</strong> untuk membantu penelaahan akademik dan bukan keputusan akhir plagiarisme; verifikasi akhir tetap berada pada dosen pembimbing atau komite akademik.
          </li>
          <li v-if="simulation">
            Perhatian: Hasil ini dihasilkan oleh <strong>mode simulasi</strong> karena layanan AI belum mengembalikan analisis nyata.
          </li>
        </ul>
      </section>
    </article>

    <!-- ==================== TAMPILAN INTERAKTIF LAYAR ==================== -->
    <div class="print:hidden">
      <!-- Header -->
      <div class="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between no-print">
        <div>
          <RouterLink
            to="/riwayat"
            class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-brand-700"
          >
            <ArrowLeft class="h-3.5 w-3.5" />
            Riwayat Pemeriksaan
          </RouterLink>
          <h1 class="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Hasil Analisis Plagiarisme
          </h1>
          <p v-if="record" class="mt-2 text-sm text-slate-600">
            {{ record.document.jenis }} &middot; NIM {{ record.document.nim }}
            <template v-if="record.document.name !== EM"> &middot; {{ record.document.name }}</template>
            &middot; diperiksa {{ record.time }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-if="record"
            type="button"
            :class="btn('secondary', 'sm')"
            :disabled="downloading || !record.fileAvailable"
            :title="
              !record.savedToHistory
                ? 'Berkas tidak disimpan karena mode Simpan Riwayat dinonaktifkan oleh Administrator.'
                : !record.fileAvailable
                  ? 'Berkas asli tidak tersedia di server.'
                  : 'Unduh berkas dokumen asli'
            "
            @click="unduhBerkas"
          >
            <Loader2 v-if="downloading" class="h-4 w-4 animate-spin" />
            <Download v-else class="h-4 w-4" />
            {{
              record.fileAvailable
                ? 'Unduh Berkas'
                : (!record.savedToHistory ? 'Berkas Tidak Disimpan' : 'Berkas Tidak Tersedia')
            }}
          </button>
          <button
            v-if="record"
            type="button"
            :class="btn('secondary', 'sm')"
            title="Ekspor seluruh data hasil analisis sebagai JSON"
            @click="eksporJson"
          >
            <FileCode2 class="h-4 w-4" />
            Ekspor JSON
          </button>
          <button
            v-if="record"
            type="button"
            :class="btn('secondary', 'sm')"
            title="Ekspor ringkasan dan daftar temuan sebagai CSV"
            @click="eksporCsv"
          >
            <FileSpreadsheet class="h-4 w-4" />
            Ekspor CSV
          </button>
          <button type="button" :class="btn('secondary', 'sm')" @click="cetak">
            <Printer class="h-4 w-4" />
            Cetak / PDF
          </button>
          <RouterLink to="/upload" :class="btn('primary', 'sm')">
            <CloudUpload class="h-4 w-4" />
            Periksa Dokumen Lain
          </RouterLink>
        </div>
      </div>

      <div
        v-if="record && !record.savedToHistory"
        class="mb-5 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm leading-relaxed text-amber-900 no-print"
      >
        <Info class="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div>
          <p class="font-bold text-amber-950">Hasil analisis tidak disimpan ke riwayat server</p>
          <p class="mt-0.5 text-xs text-amber-800">
            Mode <strong>Simpan Riwayat</strong> sedang dinonaktifkan oleh Administrator. Hasil ini hanya tersedia
            sementara pada sesi browser saat ini, tidak tersimpan di halaman Riwayat, dan berkas asli tidak disimpan di
            server (tombol <strong>Unduh Berkas</strong> dinonaktifkan). Gunakan tombol <strong>Cetak / PDF</strong> atau
            <strong>Ekspor JSON/CSV</strong> bila kamu perlu menyimpan salinan hasil analisis.
          </p>
        </div>
      </div>

      <div
        v-if="downloadError"
        class="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 no-print"
      >
        {{ downloadError }}
      </div>

      <!-- Loading -->
      <div v-if="loading" class="card">
        <LoadingState text="Memuat hasil analisis…" />
      </div>

      <!-- Error -->
      <div v-else-if="error" class="card p-6 sm:p-8">
        <div class="flex items-start gap-4">
          <span class="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-600">
            <ShieldAlert class="h-5 w-5" />
          </span>
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-bold text-slate-900">Hasil tidak dapat ditampilkan</h2>
            <p class="mt-1 text-sm leading-relaxed text-slate-600">{{ error }}</p>
            <div class="mt-5 flex flex-wrap gap-2">
              <button type="button" :class="btn('primary', 'md')" @click="load">
                <RefreshCw class="h-4 w-4" />
                Coba Lagi
              </button>
              <RouterLink to="/riwayat" :class="btn('secondary', 'md')">Kembali ke Riwayat</RouterLink>
              <RouterLink to="/upload" :class="btn('ghost', 'md')">Unggah Dokumen</RouterLink>
            </div>
          </div>
        </div>
      </div>

      <!-- Konten -->
      <div v-else-if="record" class="grid gap-6 lg:grid-cols-12">
        <!-- Kolom kiri -->
        <div class="space-y-6 lg:col-span-8">
          <!-- Tab switcher -->
          <div
            class="inline-flex w-full rounded-2xl bg-slate-100 p-1 sm:w-auto"
            role="tablist"
            aria-label="Tampilan hasil analisis"
          >
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'ringkasan'"
              class="flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition sm:flex-none"
              :class="
                activeTab === 'ringkasan'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              "
              @click="activeTab = 'ringkasan'"
            >
              <ListChecks class="h-4 w-4" />
              Ringkasan &amp; Temuan
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'pratinjau'"
              class="flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition sm:flex-none"
              :class="
                activeTab === 'pratinjau'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              "
              @click="openPreviewTab"
            >
              <Highlighter class="h-4 w-4" />
              Pratinjau Teks &amp; Highlight
            </button>
          </div>

          <!-- ==================== TAB 2: PRATINJAU TEKS & HIGHLIGHT ==================== -->
          <section v-if="activeTab === 'pratinjau'" class="card p-5 sm:p-6">
            <div class="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex items-center gap-2">
                <span class="grid h-9 w-9 place-items-center rounded-xl bg-amber-50 text-amber-600">
                  <Highlighter class="h-5 w-5" />
                </span>
                <div>
                  <h2 class="text-sm font-bold text-slate-900">Pratinjau Teks &amp; Highlight</h2>
                  <p class="text-xs text-slate-500">
                    <template v-if="documentWordCount">
                      {{ documentWordCount.toLocaleString('id-ID') }} kata &middot;
                    </template>
                    {{ highlightedSegments.length }} segmen terindikasi ditandai pada teks.
                  </p>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  :class="btn('primary', 'sm')"
                  :disabled="!highlightedSegments.length"
                  @click="jumpToNextHighlight"
                >
                  <ArrowDown class="h-3.5 w-3.5" />
                  Lompat ke bagian terindikasi
                  <span v-if="highlightedSegments.length" class="ml-0.5 text-[11px] opacity-90">
                    ({{ activeHighlightIdx >= 0 ? activeHighlightIdx + 1 : 0 }}/{{ highlightedSegments.length }})
                  </span>
                </button>
                <button
                  type="button"
                  :class="btn('ghost', 'sm')"
                  :disabled="textLoading"
                  @click="loadDocumentText(true)"
                >
                  <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': textLoading }" />
                  Muat Ulang
                </button>
              </div>
            </div>

            <!-- Legenda warna -->
            <div class="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
              <span class="font-semibold text-slate-500">Tingkat Kemiripan:</span>
              <span class="inline-flex items-center gap-1.5">
                <span class="h-3 w-3 rounded bg-rose-200 ring-1 ring-rose-500"></span>
                Tinggi (&ge; 50%)
              </span>
              <span class="inline-flex items-center gap-1.5">
                <span class="h-3 w-3 rounded bg-amber-200 ring-1 ring-amber-500"></span>
                Sedang (20–49%)
              </span>
              <span class="inline-flex items-center gap-1.5">
                <span class="h-3 w-3 rounded bg-sky-200 ring-1 ring-sky-500"></span>
                Rendah (&lt; 20%)
              </span>
            </div>

            <!-- Detail segmen aktif -->
            <div
              v-if="selectedHighlight && !textLoading && !textError"
              class="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <SimilarityBadge :score="selectedHighlight.similarity" />
                  <span :class="badge(selectedHighlight.origin === 'corpus' ? 'violet' : 'blue')">
                    {{ selectedHighlight.origin === 'corpus' ? 'Korpus Internal' : 'Analisis AI' }}
                  </span>
                  <span v-if="selectedHighlight.tipe === 'parafrase'" :class="badge('amber')">
                    Parafrase
                  </span>
                </div>
                <span class="text-[11px] font-semibold text-slate-500">
                  Temuan #{{ (selectedHighlight.highlightIndex ?? 0) + 1 }} dari {{ highlightedSegments.length }}
                </span>
              </div>
              <p v-if="selectedHighlight.source" class="mt-1.5 text-xs text-slate-600">
                <strong>Sumber / Pembanding:</strong> {{ selectedHighlight.source }}
              </p>
            </div>

            <LoadingState v-if="textLoading" text="Memuat teks dokumen…" class="mt-4" />

            <div
              v-else-if="textError"
              class="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800"
            >
              <Info class="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{{ textError }}</span>
            </div>

            <div
              v-else-if="!documentText"
              class="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-5 py-10 text-center text-xs text-slate-500"
            >
              Teks dokumen tidak tersedia untuk pratinjau.
            </div>

            <!-- Teks dokumen aman (tanpa v-html) -->
            <div
              v-else
              ref="previewContainer"
              data-testid="document-text-preview"
              class="mt-4 max-h-[65vh] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl border border-slate-200 bg-white p-5 font-sans text-sm leading-7 text-slate-800"
            >
              <template v-for="seg in textSegments" :key="seg.key">
                <mark
                  v-if="seg.highlighted"
                  :data-highlight-idx="seg.highlightIndex"
                  :title="`${Math.round(seg.similarity)}%${seg.source ? ` — ${seg.source}` : ''}`"
                  class="cursor-pointer rounded px-0.5 py-0.5 transition"
                  :class="highlightToneClass(seg.similarity, seg.highlightIndex === activeHighlightIdx)"
                  @click="selectHighlight(seg.highlightIndex)"
                >{{ seg.text }}</mark>
                <span v-else>{{ seg.text }}</span>
              </template>
            </div>
          </section>

          <!-- ==================== TAB 1: RINGKASAN & TEMUAN ==================== -->
          <template v-else>
            <!-- Informasi dokumen -->
            <section class="card print-card p-5 sm:p-6">
              <div class="flex items-center gap-2">
                <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
                  <FileText class="h-5 w-5" />
                </span>
                <h2 class="text-sm font-bold text-slate-900">Informasi Dokumen</h2>
              </div>

              <h3 class="mt-5 text-lg font-bold leading-snug text-slate-900">
                {{ record.document.title }}
              </h3>

              <dl class="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
                <div>
                  <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">NIM</dt>
                  <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ record.document.nim }}</dd>
                </div>
                <div>
                  <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Nama</dt>
                  <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ record.document.name }}</dd>
                </div>
                <div>
                  <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Jenis Dokumen</dt>
                  <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ record.document.jenis }}</dd>
                </div>
                <div>
                  <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Waktu Pemeriksaan</dt>
                  <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ record.time }}</dd>
                </div>
                <div class="sm:col-span-2">
                  <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Berkas</dt>
                  <dd class="mt-0.5 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                    {{ record.document.file }}
                    <span v-if="record.document.size !== EM" :class="badge('slate')">
                      {{ record.document.size }}
                    </span>
                  </dd>
                </div>
                <div v-if="record.filterPengecualian" class="sm:col-span-2">
                  <dt class="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    <Filter class="h-3 w-3" />
                    Filter Pengecualian Analisis
                  </dt>
                  <dd class="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                    <span :class="badge(record.filterPengecualian.abaikanDaftarPustaka ? 'emerald' : 'slate')">
                      Daftar Pustaka:
                      {{
                        record.filterPengecualian.abaikanDaftarPustaka
                          ? (record.filterPengecualian.daftarPustakaDipangkas ? 'Diabaikan (dipangkas)' : 'Diabaikan')
                          : 'Disertakan'
                      }}
                    </span>
                    <span :class="badge(record.filterPengecualian.abaikanKutipan ? 'emerald' : 'slate')">
                      Kutipan Langsung:
                      {{
                        record.filterPengecualian.abaikanKutipan
                          ? (record.filterPengecualian.jumlahKutipanDihapus > 0
                            ? `Diabaikan (${record.filterPengecualian.jumlahKutipanDihapus} kutipan)`
                            : 'Diabaikan')
                          : 'Disertakan'
                      }}
                    </span>
                  </dd>
                </div>
              </dl>
            </section>

            <!-- Perbandingan Korpus Internal (Dokumen Pembanding) -->
            <section v-if="record.corpus" class="card print-card p-5 sm:p-6">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-2">
                  <span class="grid h-9 w-9 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
                    <Database class="h-5 w-5" />
                  </span>
                  <div>
                    <h2 class="text-sm font-bold text-slate-900">Perbandingan Korpus Internal</h2>
                    <p class="text-xs text-slate-500">
                      Dibandingkan terhadap {{ record.corpus.totalPembanding }} dokumen pembanding di database.
                    </p>
                  </div>
                </div>
                <SimilarityBadge :score="record.corpus.skorKorpus" />
              </div>

              <div
                v-if="record.corpus.dinaikkanOlehKorpus"
                class="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-relaxed text-rose-800"
              >
                <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <span>
                  <strong>Terdeteksi kemiripan antar-dokumen:</strong> Skor akhir dinaikkan dari
                  <strong>{{ record.corpus.skorLlm }}%</strong> (AI) menjadi
                  <strong>{{ Math.round(record.score) }}%</strong> berdasarkan kecocokan
                  <strong>{{ record.corpus.skorKorpus }}%</strong> terhadap dokumen pengguna lain di database internal.
                </span>
              </div>

              <div v-if="record.corpus.dokumenCocok.length" class="mt-4 space-y-3">
                <p class="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Dokumen Pembanding yang Cocok ({{ record.corpus.jumlahCocok }})
                </p>
                <article
                  v-for="doc in record.corpus.dokumenCocok"
                  :key="doc.dokumen_id"
                  class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <h3 class="text-sm font-bold text-slate-900">{{ doc.judul }}</h3>
                      <p class="mt-0.5 text-xs text-slate-500">
                        {{ doc.jenis_dokumen }} &middot; ID {{ doc.dokumen_id }}
                        <template v-if="doc.created_at"> &middot; {{ formatDateTime(doc.created_at) }}</template>
                      </p>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                      <SimilarityBadge :score="doc.persentase" />
                      <span
                        v-if="doc.tipe_kecocokan"
                        :class="badge(doc.tipe_kecocokan === 'parafrase' ? 'amber' : doc.tipe_kecocokan === 'kombinasi' ? 'violet' : 'blue')"
                      >
                        {{ matchTypeLabel(doc.tipe_kecocokan) }}
                      </span>
                      <span :class="badge('slate')">Jaccard {{ doc.jaccard }}%</span>
                      <button
                        type="button"
                        :class="btn('secondary', 'sm')"
                        @click="openCompareModal(doc)"
                      >
                        <Columns2 class="h-3.5 w-3.5" />
                        Bandingkan Kutipan
                      </button>
                    </div>
                  </div>

                  <div v-if="Array.isArray(doc.kutipan_cocok) && doc.kutipan_cocok.length" class="mt-3 space-y-2">
                    <blockquote
                      v-for="(q, qIdx) in doc.kutipan_cocok"
                      :key="qIdx"
                      class="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-700"
                    >
                      <span class="mr-1.5 font-bold text-rose-600">[{{ q.similarity_percentage }}%]</span>
                      <span
                        v-if="q.tipe === 'parafrase'"
                        class="mr-1.5 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800"
                      >
                        Parafrase
                      </span>
                      “{{ q.text }}”
                    </blockquote>
                  </div>
                </article>
              </div>

              <div
                v-else
                class="mt-4 flex items-center gap-2.5 rounded-xl border border-emerald-200/70 bg-emerald-50/60 px-3.5 py-3 text-xs text-emerald-800"
              >
                <CheckCircle2 class="h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  Tidak ditemukan kemiripan signifikan terhadap dokumen milik pengguna lain pada database internal.
                </span>
              </div>

              <div
                v-if="record.corpus.revisiSendiri.length"
                class="mt-4 rounded-xl border border-sky-200/80 bg-sky-50/70 p-3.5"
              >
                <div class="flex items-center gap-1.5 text-xs font-bold text-sky-900">
                  <History class="h-3.5 w-3.5 text-sky-600" />
                  Revisi Dokumen Milik Sendiri (Tidak Menaikkan Skor Plagiarisme)
                </div>
                <ul class="mt-2 space-y-1.5">
                  <li
                    v-for="rev in record.corpus.revisiSendiri"
                    :key="rev.dokumen_id"
                    class="flex flex-wrap items-center justify-between gap-2 text-xs text-sky-800"
                  >
                    <span class="font-medium">{{ rev.judul }} <span class="text-sky-600">({{ rev.dokumen_id }})</span></span>
                    <span :class="badge('blue')">{{ rev.persentase }}% mirip</span>
                  </li>
                </ul>
              </div>
            </section>

            <!-- Referensi Akademik Terbuka (Crossref / OpenAlex) -->
            <section
              v-if="record.externalReferences && record.externalReferences.aktif"
              class="card print-card p-5 sm:p-6"
            >
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-2">
                  <span class="grid h-9 w-9 place-items-center rounded-xl bg-cyan-50 text-cyan-600">
                    <Globe class="h-5 w-5" />
                  </span>
                  <div>
                    <h2 class="text-sm font-bold text-slate-900">Referensi Akademik Terbuka</h2>
                    <p class="text-xs text-slate-500">
                      Pencocokan otomatis publikasi nyata melalui
                      <strong class="capitalize">{{ record.externalReferences.penyedia }}</strong>.
                    </p>
                  </div>
                </div>
                <span :class="badge(record.externalReferences.referensi.length ? 'blue' : 'slate')">
                  {{ record.externalReferences.referensi.length }} publikasi relevan
                </span>
              </div>

              <div v-if="record.externalReferences.referensi.length" class="mt-4 space-y-3">
                <article
                  v-for="(refItem, rIdx) in record.externalReferences.referensi"
                  :key="refItem.doi || `${rIdx}-${refItem.judul}`"
                  class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <h3 class="text-sm font-bold leading-snug text-slate-900">
                        <BookOpen class="mr-1.5 inline h-3.5 w-3.5 text-cyan-600" />
                        {{ refItem.judul }}
                      </h3>
                      <p class="mt-1 text-xs text-slate-600">
                        {{ refItem.penulis }}
                        <template v-if="refItem.tahun"> &middot; {{ refItem.tahun }}</template>
                        <template v-if="refItem.penerbit"> &middot; {{ refItem.penerbit }}</template>
                      </p>
                    </div>
                    <div class="flex items-center gap-1.5">
                      <span :class="badge(refItem.skor_relevansi >= 60 ? 'amber' : 'blue')">
                        Relevansi {{ refItem.skor_relevansi }}%
                      </span>
                      <span :class="badge('slate')">{{ refItem.sumber }}</span>
                    </div>
                  </div>

                  <div v-if="refItem.url || refItem.doi" class="mt-2.5 flex flex-wrap items-center gap-3 text-xs">
                    <a
                      v-if="refItem.url"
                      :href="refItem.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline"
                    >
                      <ArrowUpRight class="h-3.5 w-3.5" />
                      {{ refItem.doi ? `DOI: ${refItem.doi}` : 'Buka Publikasi' }}
                    </a>
                  </div>
                </article>
              </div>

              <div
                v-else
                class="mt-4 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600"
              >
                <Info class="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <span>
                  {{
                    record.externalReferences.catatan
                      || 'Tidak ditemukan publikasi akademik terbuka yang sangat relevan pada pencarian otomatis.'
                  }}
                </span>
              </div>
            </section>

            <!-- Temuan -->
            <section class="card print-card p-5 sm:p-6">
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="flex items-center gap-2">
                  <span class="grid h-9 w-9 place-items-center rounded-xl bg-rose-50 text-rose-600">
                    <ListChecks class="h-5 w-5" />
                  </span>
                  <div>
                    <h2 class="text-sm font-bold text-slate-900">Temuan Kemiripan</h2>
                    <p class="text-xs text-slate-500">
                      {{ record.findings.length }} bagian ditandai oleh analisis.
                    </p>
                  </div>
                </div>

                <select v-model="sort" class="field-input mt-0 w-full sm:w-52 no-print">
                  <option value="desc">Kemiripan tertinggi</option>
                  <option value="asc">Kemiripan terendah</option>
                  <option value="asli">Urutan asli dari server</option>
                </select>
              </div>

              <div v-if="!record.findings.length" class="mt-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-5 py-10 text-center">
                <CheckCircle2 class="mx-auto h-8 w-8 text-emerald-500" />
                <p class="mt-3 text-sm font-semibold text-slate-800">Tidak ada bagian yang ditandai</p>
                <p class="mt-1 text-xs text-slate-500">
                  Analisis tidak menemukan bagian dengan indikasi kemiripan tinggi.
                </p>
              </div>

              <div v-else class="mt-5 space-y-4">
                <article
                  v-for="(finding, index) in findings"
                  :key="`${index}-${finding.source}`"
                  class="rounded-2xl border border-slate-200 bg-white p-4"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-2">
                      <span class="grid h-6 w-6 place-items-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
                        {{ index + 1 }}
                      </span>
                      <SimilarityBadge :score="finding.percentage" />
                    </div>
                    <span v-if="finding.source" class="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                      <ArrowUpRight class="h-3.5 w-3.5" />
                      <a
                        v-if="isExternalUrl(finding.source)"
                        :href="finding.source"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="hover:text-brand-700 hover:underline"
                      >
                        {{ finding.source }}
                      </a>
                      <span v-else>{{ finding.source }}</span>
                    </span>
                  </div>

                  <blockquote class="mt-3 rounded-xl bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-700">
                    “{{ finding.text || 'Kutipan tidak tersedia.' }}”
                  </blockquote>
                </article>
              </div>
            </section>
          </template>
        </div>

        <!-- Kolom kanan -->
        <div class="space-y-6 lg:col-span-4">
          <!-- Skor -->
          <section class="card print-card p-5 sm:p-6">
            <h2 class="text-sm font-bold text-slate-900">Skor Kemiripan</h2>

            <div class="mt-5 flex flex-col items-center">
              <div class="relative h-44 w-44">
                <svg viewBox="0 0 160 160" class="h-full w-full -rotate-90" aria-hidden="true">
                  <circle cx="80" cy="80" :r="donut.radius" fill="none" stroke="#e2e8f0" stroke-width="14" />
                  <circle
                    cx="80"
                    cy="80"
                    :r="donut.radius"
                    fill="none"
                    :stroke="level.hex"
                    stroke-width="14"
                    :stroke-dasharray="donut.indicator.dasharray"
                    :stroke-dashoffset="donut.indicator.dashoffset"
                    stroke-linecap="round"
                  />
                </svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span class="text-4xl font-bold tracking-tight text-slate-900">
                    {{ Math.round(record.score) }}%
                  </span>
                  <span class="mt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                    Kemiripan
                  </span>
                </div>
              </div>

              <span class="mt-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset" :class="level.badge">
                <span class="h-1.5 w-1.5 rounded-full" :class="level.dot"></span>
                {{ level.full }}
              </span>
            </div>

            <dl class="mt-6 space-y-2 border-t border-slate-100 pt-4 text-sm">
              <div class="flex items-center justify-between gap-3">
                <dt class="text-slate-500">Teks terindikasi</dt>
                <dd class="font-bold" :class="level.text">{{ Math.round(record.score) }}%</dd>
              </div>
              <div class="flex items-center justify-between gap-3">
                <dt class="text-slate-500">Bagian orisinal</dt>
                <dd class="font-bold text-slate-700">{{ Math.max(0, 100 - Math.round(record.score)) }}%</dd>
              </div>
              <div class="flex items-center justify-between gap-3">
                <dt class="text-slate-500">Bagian ditandai</dt>
                <dd class="font-bold text-slate-700">{{ record.findings.length }}</dd>
              </div>
              <template v-if="record.corpus">
                <div class="flex items-center justify-between gap-3 border-t border-slate-100 pt-2">
                  <dt class="text-slate-500">Skor analisis AI</dt>
                  <dd class="font-semibold text-slate-700">{{ record.corpus.skorLlm }}%</dd>
                </div>
                <div class="flex items-center justify-between gap-3">
                  <dt class="text-slate-500">Skor korpus internal</dt>
                  <dd
                    class="font-bold"
                    :class="record.corpus.skorKorpus >= 50 ? 'text-rose-600' : record.corpus.skorKorpus >= 20 ? 'text-amber-600' : 'text-emerald-600'"
                  >
                    {{ record.corpus.skorKorpus }}%
                  </dd>
                </div>
              </template>
            </dl>

            <p class="mt-4 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
              <Info class="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Skor ini merupakan indikasi awal, bukan keputusan akhir tentang plagiarisme.
            </p>
          </section>

          <!-- Struktur -->
          <section class="card print-card p-5 sm:p-6">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2">
                <span class="grid h-9 w-9 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                  <ClipboardList class="h-5 w-5" />
                </span>
                <h2 class="text-sm font-bold text-slate-900">Struktur Dokumen</h2>
              </div>
              <span class="text-xs font-bold text-slate-500">
                {{ structureTotal ? `${structurePresent}/${structureTotal}` : EM }}
              </span>
            </div>

            <template v-if="structureTotal">
              <div class="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
                <div
                  class="h-full rounded-full transition-all"
                  :class="structurePercent === 100 ? 'bg-emerald-500' : structurePercent >= 50 ? 'bg-amber-500' : 'bg-rose-500'"
                  :style="{ width: `${structurePercent}%` }"
                ></div>
              </div>
              <p class="mt-1.5 text-xs text-slate-500">
                {{ structurePercent }}% bagian terdeteksi ({{ record.document.jenis }}).
              </p>

              <ul class="mt-4 max-h-96 space-y-1.5 overflow-y-auto pr-1">
                <li
                  v-for="item in record.structure"
                  :key="item.name"
                  class="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs"
                  :class="item.present ? 'bg-emerald-50/60' : 'bg-rose-50/50'"
                >
                  <span class="font-medium text-slate-700">{{ item.name }}</span>
                  <CheckCircle2 v-if="item.present" class="h-4 w-4 shrink-0 text-emerald-500" />
                  <XCircle v-else class="h-4 w-4 shrink-0 text-rose-500" />
                </li>
              </ul>
            </template>

            <p v-else class="mt-4 text-sm text-slate-500">Data struktur dokumen tidak tersedia.</p>
          </section>

          <!-- Detail analisis -->
          <section class="card print-card p-5">
            <h2 class="text-sm font-bold text-slate-900">Detail Analisis</h2>
            <dl class="mt-4 space-y-3 text-xs">
              <div class="flex items-start justify-between gap-3">
                <dt class="flex items-center gap-1.5 text-slate-500">
                  <Hash class="h-3.5 w-3.5" />
                  ID Hasil
                </dt>
                <dd class="break-all text-right font-semibold text-slate-700">{{ record.id }}</dd>
              </div>
              <div class="flex items-start justify-between gap-3">
                <dt class="flex items-center gap-1.5 text-slate-500">
                  <Cpu class="h-3.5 w-3.5" />
                  Mesin Analisis
                </dt>
                <dd class="text-right font-semibold text-slate-700">{{ record.engine || EM }}</dd>
              </div>
              <div class="flex items-start justify-between gap-3">
                <dt class="text-slate-500">Waktu</dt>
                <dd class="text-right font-semibold text-slate-700">{{ record.time }}</dd>
              </div>
            </dl>

            <p v-if="simulation" class="mt-4 rounded-xl bg-violet-50 px-3 py-2.5 text-xs leading-relaxed text-violet-700">
              <Cpu class="mr-1 inline h-3.5 w-3.5" />
              Hasil ini dihasilkan oleh <strong>mode simulasi</strong> karena layanan AI belum
              mengembalikan analisis nyata.
            </p>
          </section>
        </div>
      </div>
    </div>

    <!-- Modal Perbandingan Side-by-Side Korpus Internal -->
    <ModalDialog
      :open="compareOpen"
      title="Perbandingan Kutipan Side-by-Side"
      :subtitle="compareDoc ? `Membandingkan dokumen mahasiswa dengan ${compareDoc.judul}` : ''"
      size="xl"
      @close="closeCompareModal"
    >
      <div v-if="record && compareDoc" class="grid gap-5 md:grid-cols-2">
        <!-- Kiri: Dokumen Mahasiswa -->
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
          <div class="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <p class="text-[11px] font-bold uppercase tracking-wider text-brand-700">Dokumen Mahasiswa</p>
              <h3 class="mt-0.5 text-sm font-bold text-slate-900">{{ record.document.title }}</h3>
              <p class="text-xs text-slate-500">{{ record.document.jenis }} &middot; NIM {{ record.document.nim }}</p>
            </div>
            <SimilarityBadge :score="record.score" />
          </div>

          <div class="mt-3 space-y-2.5">
            <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Kutipan Terindikasi dari Dokumen Ini
            </p>
            <blockquote
              v-for="(q, idx) in (compareDoc.kutipan_cocok || [])"
              :key="`side-left-${idx}`"
              class="rounded-xl border border-rose-200/80 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-800"
            >
              <div class="mb-1 flex flex-wrap items-center gap-1.5">
                <span class="font-bold text-rose-600">Bagian #{{ idx + 1 }}</span>
                <span :class="badge(q.similarity_percentage >= 50 ? 'rose' : 'amber')">
                  {{ q.similarity_percentage }}% cocok
                </span>
                <span v-if="q.tipe === 'parafrase'" :class="badge('amber')">Parafrase</span>
              </div>
              “{{ q.text }}”
            </blockquote>
            <p
              v-if="!compareDoc.kutipan_cocok || !compareDoc.kutipan_cocok.length"
              class="rounded-xl border border-dashed border-slate-200 bg-white p-3 text-xs text-slate-500"
            >
              Kecocokan dihitung dari tingkat kemiripan n-gram keseluruhan dokumen.
            </p>
          </div>
        </div>

        <!-- Kanan: Dokumen Pembanding Korpus -->
        <div class="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4">
          <div class="flex items-center justify-between gap-2 border-b border-indigo-200/80 pb-3">
            <div>
              <p class="text-[11px] font-bold uppercase tracking-wider text-indigo-700">Dokumen Pembanding Korpus</p>
              <h3 class="mt-0.5 text-sm font-bold text-slate-900">{{ compareDoc.judul }}</h3>
              <p class="text-xs text-slate-500">
                {{ compareDoc.jenis_dokumen }} &middot; ID {{ compareDoc.dokumen_id }}
                <template v-if="compareDoc.created_at"> &middot; {{ formatDateTime(compareDoc.created_at) }}</template>
              </p>
            </div>
            <SimilarityBadge :score="compareDoc.persentase" />
          </div>

          <dl class="mt-3 grid grid-cols-2 gap-2.5 text-xs">
            <div class="rounded-xl border border-indigo-100 bg-white px-3 py-2">
              <dt class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Kemiripan Korpus</dt>
              <dd class="mt-0.5 text-sm font-bold text-slate-900">{{ compareDoc.persentase }}%</dd>
            </div>
            <div class="rounded-xl border border-indigo-100 bg-white px-3 py-2">
              <dt class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Indeks Jaccard</dt>
              <dd class="mt-0.5 text-sm font-bold text-slate-900">{{ compareDoc.jaccard }}%</dd>
            </div>
            <div class="col-span-2 rounded-xl border border-indigo-100 bg-white px-3 py-2">
              <dt class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Tipe Kecocokan</dt>
              <dd class="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  :class="badge(compareDoc.tipe_kecocokan === 'parafrase' ? 'amber' : compareDoc.tipe_kecocokan === 'kombinasi' ? 'violet' : 'blue')"
                >
                  {{ matchTypeLabel(compareDoc.tipe_kecocokan) }}
                </span>
                <span class="text-xs text-slate-600">
                  Identitas pribadi pemilik dokumen pembanding disembunyikan demi privasi akademik.
                </span>
              </dd>
            </div>
          </dl>

          <div class="mt-3 rounded-xl border border-indigo-200/70 bg-white p-3 text-xs leading-relaxed text-slate-600">
            <p class="font-semibold text-slate-800">Rekomendasi Tindak Lanjut</p>
            <p class="mt-1">
              Tinjau kembali bagian yang ditandai pada kolom kiri. Pastikan setiap gagasan, kutipan, atau parafrase telah
              dicantumkan rujukan sumber resminya sesuai kaidah penulisan ilmiah.
            </p>
          </div>
        </div>
      </div>

      <template #footer>
        <button
          type="button"
          :class="btn('secondary', 'sm')"
          @click="closeCompareModal(); openPreviewTab()"
        >
          <Highlighter class="h-3.5 w-3.5" />
          Lihat di Pratinjau Teks
        </button>
        <button type="button" :class="btn('primary', 'sm')" @click="closeCompareModal">
          Tutup
        </button>
      </template>
    </ModalDialog>
  </div>
</template>
