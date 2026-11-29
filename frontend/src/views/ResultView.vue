<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  CloudUpload,
  Cpu,
  Database,
  Download,
  FileText,
  Hash,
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
import { request, downloadResultFile, errorMessage } from '@/lib/api';
import {
  formatBytes,
  formatDateTime,
  levelForKey,
  levelKeyFromLabel,
} from '@/lib/format';
import { btn, badge } from '@/lib/ui';

const route = useRoute();
const EM = '—';

const loading = ref(true);
const error = ref('');
const record = ref(null);
const sort = ref('desc');
const downloading = ref(false);
const downloadError = ref('');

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

function readBackup() {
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
        skorLlm: Number(rawCorpus.skor_llm) || 0,
        skorKorpus: Number(rawCorpus.skor_korpus) || 0,
        skorRevisiSendiri: Number(rawCorpus.skor_revisi_sendiri) || 0,
        dinaikkanOlehKorpus: rawCorpus.dinaikkan_oleh_korpus === true,
        totalPembanding: Number(rawCorpus.total_dokumen_pembanding) || 0,
        jumlahCocok: Number(rawCorpus.jumlah_dokumen_cocok) || 0,
        dokumenCocok: Array.isArray(rawCorpus.dokumen_cocok) ? rawCorpus.dokumen_cocok : [],
        revisiSendiri: Array.isArray(rawCorpus.revisi_sendiri) ? rawCorpus.revisi_sendiri : [],
      }
    : null;

  return {
    id: rec?.id || resultId.value,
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
  };
}

function setError(message) {
  record.value = null;
  error.value = message;
}

async function load() {
  loading.value = true;
  error.value = '';

  if (!resultId.value) {
    setError('ID hasil analisis tidak ditemukan pada URL. Buka halaman ini lewat tombol "Lihat Hasil" pada riwayat.');
    loading.value = false;
    return;
  }

  try {
    const rec = await request(`/api/results/${encodeURIComponent(resultId.value)}`, {
      timeout: 60000,
    });
    record.value = normalize(rec);
  } catch (err) {
    const backup = readBackup();
    if (backup && String(backup.id) === resultId.value) {
      record.value = normalize(backup);
      loading.value = false;
      return;
    }

    if (err?.status === 404) {
      setError(
        `Hasil analisis dengan ID ${resultId.value} tidak ditemukan di server. Kemungkinan data sudah dihapus.`,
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

function cetak() {
  window.print();
}

async function unduhBerkas() {
  if (!record.value?.id || downloading.value) return;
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

watch(resultId, load, { immediate: true });
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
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
          :class="btn('secondary', 'md')"
          :disabled="downloading"
          @click="unduhBerkas"
        >
          <Loader2 v-if="downloading" class="h-4 w-4 animate-spin" />
          <Download v-else class="h-4 w-4" />
          Unduh Berkas
        </button>
        <button type="button" :class="btn('secondary', 'md')" @click="cetak">
          <Printer class="h-4 w-4" />
          Cetak
        </button>
        <RouterLink to="/upload" :class="btn('primary', 'md')">
          <CloudUpload class="h-4 w-4" />
          Periksa Dokumen Lain
        </RouterLink>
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
                <div class="flex items-center gap-1.5">
                  <SimilarityBadge :score="doc.persentase" />
                  <span :class="badge('slate')">Jaccard {{ doc.jaccard }}%</span>
                </div>
              </div>

              <div v-if="Array.isArray(doc.kutipan_cocok) && doc.kutipan_cocok.length" class="mt-3 space-y-2">
                <blockquote
                  v-for="(q, qIdx) in doc.kutipan_cocok"
                  :key="qIdx"
                  class="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-700"
                >
                  <span class="mr-1.5 font-bold text-rose-600">[{{ q.similarity_percentage }}%]</span>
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
            <p class="mt-1.5 text-xs text-slate-500">{{ structurePercent }}% bagian terdeteksi.</p>

            <ul class="mt-4 max-h-72 space-y-1.5 overflow-y-auto pr-1">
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
</template>
