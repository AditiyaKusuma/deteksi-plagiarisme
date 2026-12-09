<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileSearch,
  FolderOpen,
  Info,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import StatCard from '@/components/StatCard.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingState from '@/components/LoadingState.vue';
import UiAlert from '@/components/UiAlert.vue';
import SimilarityBadge from '@/components/SimilarityBadge.vue';
import { request, errorMessage } from '@/lib/api';
import { formatBytes, formatDateTimeShort, scoreLevel } from '@/lib/format';
import { btn, inputClass, badge } from '@/lib/ui';

const route = useRoute();

const PAGE_SIZE = 20;
const ambang = reactive({ tinggi: 50, sedang: 20 });
const rows = ref([]);
const total = ref(0);
const uniqueDocs = ref(0);
const serverAverage = ref(null);
const serverSummary = ref(null);
const error = ref(null);
const loading = ref(true);
const search = ref('');
const filterLevel = ref('');
const sort = ref('terbaru');
const page = ref(1);
const isDev = import.meta.env.DEV;
const demoMode = ref('normal');

const detailOpen = ref(false);
const detail = ref(null);

const nimFromQuery = computed(() => String(route.query.nim || '').trim());

let searchTimer = null;

function levelOf(score) {
  return scoreLevel(Number(score) || 0, ambang.tinggi, ambang.sedang);
}

function sourceBreakdown(findings) {
  let internet = 0;
  let journal = 0;
  let internal = 0;
  let hasReference = false;

  (findings || []).forEach((item) => {
    const weight = Math.round(Number(item?.similarity_percentage) || 0);
    const reference = String(item?.source_reference || '').trim();
    if (!reference) {
      internal += weight;
      return;
    }

    hasReference = true;
    if (
      /^https?:\/\//i.test(reference) ||
      /\b[a-z0-9-]+\.(com|net|org|id|ac\.id|co\.id|sch\.id|go\.id)\b/i.test(reference)
    ) {
      internet += weight;
    } else if (/jurnal|journal|doi|repositor|prosiding|skripsi|tesis/i.test(reference)) {
      journal += weight;
    } else {
      internal += weight;
    }
  });

  if (!hasReference) return [];
  return [
    { label: 'Sumber Internet', value: internet, bar: 'bg-rose-500' },
    { label: 'Jurnal / Repositori', value: journal, bar: 'bg-amber-500' },
    { label: 'Dokumen Internal', value: internal, bar: 'bg-sky-500' },
  ];
}

function summarizeStructure(structure) {
  if (!structure || typeof structure !== 'object') return null;
  const keys = Object.keys(structure);
  if (!keys.length) return null;

  const detected = keys.filter((key) => structure[key] === true).length;
  return {
    status: detected === keys.length ? 'Lengkap' : 'Perlu perhatian',
    detected,
    total: keys.length,
  };
}

function normalize(record) {
  const meta = record?.document_metadata || {};
  const file = record?.berkas || {};
  const findings = Array.isArray(record?.flagged_passages) ? record.flagged_passages : [];

  return {
    id: record?.id ? String(record.id) : '',
    createdAt: record?.created_at || null,
    time: formatDateTimeShort(record?.created_at),
    score: Math.round(Number(record?.overall_similarity_score) || 0),
    engine: record?.analysis_engine || '',
    document: {
      title: meta.judul || 'Tanpa judul',
      nim: String(meta.nim || ''),
      name: meta.nama || '',
      jenis: meta.jenis_dokumen || '',
      file: file.nama_asli || '',
      size:
        file.ukuran || (typeof file.ukuran_byte === 'number' ? formatBytes(file.ukuran_byte) : ''),
    },
    breakdown: sourceBreakdown(findings),
    structure: summarizeStructure(record?.structure_analysis),
    findings: findings.map((item, index) => ({
      number: index + 1,
      percentage: Math.round(Number(item?.similarity_percentage) || 0),
      text: String(item?.text || ''),
      source: String(item?.source_reference || '').trim(),
    })),
  };
}

async function loadThresholds() {
  try {
    const info = await request('/api/health', { auth: false });
    const cfg = info?.ai_config || {};
    if (typeof cfg.ambang_tinggi === 'number') ambang.tinggi = cfg.ambang_tinggi;
    if (typeof cfg.ambang_sedang === 'number') ambang.sedang = cfg.ambang_sedang;
  } catch {
    /* ambang bawaan tetap dipakai */
  }
}

async function loadHistory() {
  if (demoMode.value !== 'normal') {
    error.value = null;
    loading.value = false;
    return;
  }

  loading.value = true;
  error.value = null;

  const query = {
    limit: PAGE_SIZE,
    offset: (page.value - 1) * PAGE_SIZE,
    sort: sort.value,
  };
  if (search.value.trim()) query.q = search.value.trim();
  if (filterLevel.value) query.klasifikasi = filterLevel.value;
  if (nimFromQuery.value) query.nim = nimFromQuery.value;

  try {
    const result = await request('/api/admin/histories', { query });
    rows.value = (result?.data || []).map(normalize);
    total.value = typeof result?.total === 'number' ? result.total : rows.value.length;
    uniqueDocs.value = typeof result?.dokumen_unik === 'number' ? result.dokumen_unik : rows.value.length;
    serverAverage.value =
      typeof result?.rata_rata_skor === 'number' ? result.rata_rata_skor : null;
    serverSummary.value = result?.ringkasan_klasifikasi || null;
  } catch (err) {
    rows.value = [];
    total.value = 0;
    uniqueDocs.value = 0;
    serverAverage.value = null;
    serverSummary.value = null;
    error.value = err;
  } finally {
    loading.value = false;
  }
}

function refresh() {
  demoMode.value = 'normal';
  loadHistory();
}

const hasFilter = computed(() => Boolean(search.value.trim() || filterLevel.value || nimFromQuery.value));
const hasFailure = computed(() => demoMode.value === 'gagal' || Boolean(error.value));
const hasEmpty = computed(
  () =>
    !hasFailure.value &&
    !loading.value &&
    (demoMode.value === 'kosong' || (total.value === 0 && !hasFilter.value)),
);
const searchEmpty = computed(
  () => !hasFailure.value && !loading.value && total.value === 0 && hasFilter.value,
);
const showTable = computed(() => !hasFailure.value && !hasEmpty.value && !searchEmpty.value && !loading.value);

const visibleRows = computed(() => (hasFailure.value || demoMode.value === 'kosong' ? [] : rows.value));

const pageCount = computed(() => Math.max(Math.ceil(total.value / PAGE_SIZE), 1));
const currentPage = computed(() => Math.min(Math.max(page.value, 1), pageCount.value));
const pageNumbers = computed(() => {
  const list = [];
  for (let i = Math.max(1, currentPage.value - 2); i <= Math.min(pageCount.value, currentPage.value + 2); i += 1) {
    list.push(i);
  }
  return list;
});

function goToPage(target) {
  const next = Math.min(Math.max(target, 1), pageCount.value);
  if (next === page.value) return;
  page.value = next;
  loadHistory();
}

const stats = computed(() => {
  if (hasFailure.value || demoMode.value === 'kosong') {
    return {
      total: '0',
      average: '—',
      high: '0',
      documents: '0',
      low: '0',
      medium: '0',
      highCount: '0',
      lowBar: 0,
      mediumBar: 0,
      highBar: 0,
    };
  }

  const low = Number(serverSummary.value?.Rendah) || 0;
  const medium = Number(serverSummary.value?.Sedang) || 0;
  const high = Number(serverSummary.value?.Tinggi) || 0;
  const basis = low + medium + high || 1;

  return {
    total: String(total.value),
    average: serverAverage.value != null ? `${Math.round(serverAverage.value)}%` : '—',
    high: String(high),
    documents: String(uniqueDocs.value),
    low: String(low),
    medium: String(medium),
    highCount: String(high),
    lowBar: Math.round((low / basis) * 100),
    mediumBar: Math.round((medium / basis) * 100),
    highBar: Math.round((high / basis) * 100),
  };
});

const infoText = computed(() => {
  if (loading.value) return 'Memuat data riwayat…';
  if (hasFailure.value) return 'Data riwayat tidak dapat ditampilkan.';
  if (hasEmpty.value) return 'Riwayat pemeriksaan belum tersedia.';
  if (searchEmpty.value) return 'Tidak ada riwayat yang sesuai dengan pencarian atau filter.';
  const start = (currentPage.value - 1) * PAGE_SIZE + 1;
  const end = start + visibleRows.value.length - 1;
  return `Menampilkan ${start}–${end} dari ${total.value} riwayat${
    nimFromQuery.value ? ` untuk NIM ${nimFromQuery.value}` : ''
  }.`;
});

const failureMessage = computed(() => {
  if (!hasFailure.value) return '';
  if (demoMode.value === 'gagal') return 'Alat bantu demo: kegagalan pengambilan data.';
  return errorMessage(error.value);
});

const thresholdInfo = computed(
  () =>
    `Ambang batas aktif: rendah < ${ambang.sedang}%, sedang ${ambang.sedang}–${ambang.tinggi - 1}%, tinggi ≥ ${ambang.tinggi}%.`,
);

const detailLevel = computed(() => (detail.value ? levelOf(detail.value.score) : null));
const documentsLink = computed(() => ({
  path: '/admin/dokumen',
  query: { nim: detail.value?.document.nim || undefined },
}));
const resultLink = computed(() => `/hasil/${encodeURIComponent(detail.value?.id || '')}`);

function openDetail(row) {
  detail.value = row;
  detailOpen.value = true;
}

function printPage() {
  window.print();
}

watch(search, () => {
  page.value = 1;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadHistory, 350);
});

watch([filterLevel, sort, demoMode, nimFromQuery], () => {
  page.value = 1;
  loadHistory();
});

onMounted(async () => {
  await loadThresholds();
  await loadHistory();
});

onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
});
</script>

<template>
  <div>
    <PageHeader
      eyebrow="Panel Admin"
      title="Riwayat Pemeriksaan"
      description="Seluruh riwayat pemeriksaan dokumen yang tersimpan pada sistem beserta hasil analisisnya."
    >
      <template #actions>
        <button type="button" :class="btn('secondary', 'md')" @click="printPage">
          <Printer class="h-4 w-4" />
          Cetak
        </button>
        <button type="button" :class="btn('secondary', 'md')" :disabled="loading" @click="refresh">
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
          Muat Ulang
        </button>
      </template>
    </PageHeader>

    <div v-if="nimFromQuery" class="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
      <Info class="h-4 w-4" />
      Menampilkan riwayat untuk NIM <strong>{{ nimFromQuery }}</strong>.
      <RouterLink to="/admin/riwayat" class="ml-auto font-semibold underline">Hapus filter</RouterLink>
    </div>

    <!-- Ringkasan -->
    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Total Pemeriksaan"
        :value="stats.total"
        hint="Seluruh pemeriksaan yang tercatat di sistem."
        :icon="FileSearch"
        tone="blue"
        :loading="loading"
      />
      <StatCard
        label="Rata-rata Kemiripan"
        :value="stats.average"
        hint="Dihitung dari riwayat yang ditampilkan."
        :icon="BarChart3"
        tone="amber"
        :loading="loading"
      />
      <StatCard
        label="Indikasi Tinggi"
        :value="stats.high"
        hint="Pemeriksaan dengan skor pada ambang tinggi."
        :icon="ShieldAlert"
        tone="rose"
        :loading="loading"
      />
      <StatCard
        label="Dokumen Diperiksa"
        :value="stats.documents"
        hint="Jumlah judul dokumen unik pada hasil filter."
        :icon="FolderOpen"
        tone="violet"
        :loading="loading"
      />
    </div>

    <!-- Distribusi -->
    <section class="card mt-6 p-5">
      <div class="flex items-center gap-2">
        <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
          <BarChart3 class="h-5 w-5" />
        </span>
        <div>
          <h2 class="text-sm font-bold text-slate-900">Distribusi Tingkat Indikasi</h2>
          <p class="text-xs text-slate-500">Berdasarkan riwayat yang sedang ditampilkan.</p>
        </div>
      </div>

      <div class="mt-5 space-y-3">
        <div class="flex items-center gap-3">
          <span class="w-20 shrink-0 text-xs font-semibold text-slate-600">Rendah</span>
          <div class="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
            <div class="h-full rounded-full bg-emerald-500 transition-all" :style="{ width: `${stats.lowBar}%` }"></div>
          </div>
          <span class="w-10 text-right text-xs font-bold text-slate-700">{{ stats.low }}</span>
        </div>
        <div class="flex items-center gap-3">
          <span class="w-20 shrink-0 text-xs font-semibold text-slate-600">Sedang</span>
          <div class="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
            <div class="h-full rounded-full bg-amber-500 transition-all" :style="{ width: `${stats.mediumBar}%` }"></div>
          </div>
          <span class="w-10 text-right text-xs font-bold text-slate-700">{{ stats.medium }}</span>
        </div>
        <div class="flex items-center gap-3">
          <span class="w-20 shrink-0 text-xs font-semibold text-slate-600">Tinggi</span>
          <div class="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100">
            <div class="h-full rounded-full bg-rose-500 transition-all" :style="{ width: `${stats.highBar}%` }"></div>
          </div>
          <span class="w-10 text-right text-xs font-bold text-slate-700">{{ stats.highCount }}</span>
        </div>
      </div>

      <p class="mt-4 flex items-start gap-1.5 text-xs leading-relaxed text-slate-500">
        <Info class="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {{ thresholdInfo }}
      </p>
    </section>

    <!-- Daftar riwayat -->
    <section class="card mt-6 overflow-hidden">
      <div class="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <Clock3 class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">Daftar Riwayat</h2>
            <p class="text-xs text-slate-500">{{ infoText }}</p>
          </div>
        </div>
        <span :class="badge('slate')">Server &middot; /api/admin/histories</span>
      </div>

      <div class="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/60 px-4 py-3 lg:flex-row lg:items-center lg:px-5 no-print">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="search"
            type="search"
            :class="inputClass(false, 'mt-0 pl-9')"
            placeholder="Cari judul atau NIM…"
          />
        </div>

        <select v-model="filterLevel" :class="inputClass(false, 'mt-0 lg:w-52')">
          <option value="">Semua tingkat</option>
          <option value="rendah">Rendah (&lt; {{ ambang.sedang }}%)</option>
          <option value="sedang">Sedang ({{ ambang.sedang }}–{{ ambang.tinggi - 1 }}%)</option>
          <option value="tinggi">Tinggi (≥ {{ ambang.tinggi }}%)</option>
        </select>

        <select v-model="sort" :class="inputClass(false, 'mt-0 lg:w-48')">
          <option value="terbaru">Terbaru</option>
          <option value="terlama">Terlama</option>
          <option value="skor-desc">Skor Tertinggi</option>
          <option value="skor-asc">Skor Terendah</option>
        </select>

        <select v-if="isDev" v-model="demoMode" :class="inputClass(false, 'mt-0 lg:w-48 no-print')">
          <option value="normal">Mode: data normal</option>
          <option value="kosong">Mode: data kosong</option>
          <option value="gagal">Mode: gagal memuat</option>
        </select>
      </div>

      <LoadingState v-if="loading" text="Memuat riwayat pemeriksaan…" />

      <div v-else-if="hasFailure" class="p-4 sm:p-5">
        <UiAlert variant="danger" title="Data riwayat gagal diambil" :message="failureMessage">
          <button
            v-if="demoMode !== 'gagal'"
            type="button"
            :class="btn('secondary', 'sm', 'mt-3')"
            :disabled="loading"
            @click="loadHistory"
          >
            <RefreshCw class="h-3.5 w-3.5" />
            Coba Lagi
          </button>
        </UiAlert>
      </div>

      <EmptyState
        v-else-if="hasEmpty"
        :icon="Clock3"
        title="Riwayat pemeriksaan belum tersedia"
        description="Belum ada pemeriksaan dokumen yang tersimpan pada sistem."
      />

      <EmptyState
        v-else-if="searchEmpty"
        :icon="Search"
        title="Riwayat tidak ditemukan"
        description="Tidak ada riwayat yang sesuai dengan pencarian atau filter."
      >
        <button type="button" :class="btn('secondary', 'sm')" @click="search = ''; filterLevel = ''">
          Reset Filter
        </button>
      </EmptyState>

      <div v-else-if="showTable" class="overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead class="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3 font-semibold">Waktu Pemeriksaan</th>
              <th class="px-4 py-3 font-semibold">Dokumen</th>
              <th class="px-4 py-3 font-semibold">NIM</th>
              <th class="px-4 py-3 font-semibold">Jenis</th>
              <th class="px-4 py-3 text-center font-semibold">Skor</th>
              <th class="px-4 py-3 font-semibold">Tingkat</th>
              <th class="px-5 py-3 text-right font-semibold no-print">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="row in visibleRows" :key="row.id" class="transition hover:bg-slate-50/70">
              <td class="px-5 py-3 text-xs text-slate-500">{{ row.time }}</td>
              <td class="px-4 py-3">
                <p class="max-w-xs truncate font-semibold text-slate-900">{{ row.document.title }}</p>
                <p class="max-w-xs truncate text-xs text-slate-500">
                  {{ row.document.file || '—' }}
                </p>
              </td>
              <td class="px-4 py-3 text-sm text-slate-600">{{ row.document.nim || '—' }}</td>
              <td class="px-4 py-3">
                <span :class="badge(row.document.jenis.toLowerCase().includes('laporan') ? 'violet' : 'blue')">
                  {{ row.document.jenis || '—' }}
                </span>
              </td>
              <td class="px-4 py-3 text-center">
                <SimilarityBadge :score="row.score" :high="ambang.tinggi" :medium="ambang.sedang" />
              </td>
              <td class="px-4 py-3">
                <span class="inline-flex items-center gap-1.5 text-xs font-semibold" :class="levelOf(row.score).text">
                  <span class="h-1.5 w-1.5 rounded-full" :class="levelOf(row.score).dot"></span>
                  {{ levelOf(row.score).label }}
                </span>
              </td>
              <td class="px-5 py-3 text-right no-print">
                <button type="button" :class="btn('subtle', 'sm')" @click="openDetail(row)">
                  Detail
                </button>
              </td>
            </tr>
          </tbody>
        </table>

        <div v-if="pageCount > 1" class="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 no-print">
          <p class="text-xs text-slate-500">{{ infoText }}</p>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-lg text-slate-500 ring-1 ring-inset ring-slate-200 transition hover:bg-slate-100 disabled:opacity-40"
              :disabled="currentPage === 1"
              aria-label="Halaman sebelumnya"
              @click="goToPage(currentPage - 1)"
            >
              <ChevronLeft class="h-4 w-4" />
            </button>
            <button
              v-for="number in pageNumbers"
              :key="number"
              type="button"
              class="grid h-8 min-w-8 place-items-center rounded-lg px-2 text-xs font-semibold transition"
              :class="
                number === currentPage
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-600 ring-1 ring-inset ring-slate-200 hover:bg-slate-100'
              "
              @click="goToPage(number)"
            >
              {{ number }}
            </button>
            <button
              type="button"
              class="grid h-8 w-8 place-items-center rounded-lg text-slate-500 ring-1 ring-inset ring-slate-200 transition hover:bg-slate-100 disabled:opacity-40"
              :disabled="currentPage === pageCount"
              aria-label="Halaman berikutnya"
              @click="goToPage(currentPage + 1)"
            >
              <ChevronRight class="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Modal detail -->
    <ModalDialog
      :open="detailOpen"
      title="Informasi Hasil Pemeriksaan"
      :subtitle="detail ? `${detail.document.title}` : ''"
      size="lg"
      @close="detailOpen = false"
    >
      <template v-if="detail">
        <dl class="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          <div>
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Waktu Pemeriksaan</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ detail.time }}</dd>
          </div>
          <div>
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">NIM</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ detail.document.nim || '—' }}</dd>
          </div>
          <div class="sm:col-span-2">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Judul Dokumen</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ detail.document.title }}</dd>
          </div>
          <div v-if="detail.document.name">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Nama Mahasiswa</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ detail.document.name }}</dd>
          </div>
          <div>
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Jenis Dokumen</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ detail.document.jenis || '—' }}</dd>
          </div>
          <div class="sm:col-span-2">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Berkas</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">
              {{ detail.document.file || '—' }}
              <span v-if="detail.document.size" class="font-normal text-slate-500"> &middot; {{ detail.document.size }}</span>
            </dd>
          </div>
          <div>
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Skor Kemiripan</dt>
            <dd class="mt-1">
              <span v-if="detailLevel" class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset" :class="detailLevel.badge">
                {{ detail.score }}% &middot; Indikasi {{ detailLevel.label }}
              </span>
            </dd>
          </div>
          <div>
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Jumlah Temuan</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ detail.findings.length }} temuan</dd>
          </div>
          <div v-if="detail.engine">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Mesin Analisis</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">{{ detail.engine }}</dd>
          </div>
          <div v-if="detail.structure" class="sm:col-span-2">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Struktur Dokumen</dt>
            <dd class="mt-0.5 text-sm font-semibold text-slate-800">
              {{ detail.structure.status }} &middot;
              {{ detail.structure.detected }} dari {{ detail.structure.total }} bagian terdeteksi
            </dd>
          </div>
        </dl>

        <h3 class="mt-6 flex items-center gap-2 text-sm font-bold text-slate-900">
          <BarChart3 class="h-4 w-4 text-brand-600" />
          Rincian Sumber Kemiripan
        </h3>

        <div v-if="detail.breakdown.length" class="mt-3 space-y-2.5">
          <div v-for="item in detail.breakdown" :key="item.label" class="flex items-center gap-3">
            <span class="w-36 shrink-0 text-xs font-medium text-slate-600">{{ item.label }}</span>
            <div class="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
              <div class="h-full rounded-full" :class="item.bar" :style="{ width: `${Math.min(item.value, 100)}%` }"></div>
            </div>
            <span class="w-10 text-right text-xs font-bold text-slate-700">{{ item.value }}%</span>
          </div>
        </div>
        <p v-else class="mt-2 text-sm text-slate-500">Rincian sumber tidak tersedia pada rekaman ini.</p>

        <h3 class="mt-6 flex items-center gap-2 text-sm font-bold text-slate-900">
          <FileSearch class="h-4 w-4 text-brand-600" />
          Temuan Kemiripan
        </h3>

        <div v-if="detail.findings.length" class="mt-3 space-y-3">
          <article v-for="item in detail.findings" :key="item.number" class="rounded-xl border border-slate-200 p-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-sm font-semibold text-slate-800">Temuan #{{ item.number }}</span>
              <SimilarityBadge :score="item.percentage" :high="ambang.tinggi" :medium="ambang.sedang" />
            </div>
            <p class="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
              “{{ item.text.length > 220 ? `${item.text.slice(0, 220)}…` : item.text }}”
            </p>
            <p class="mt-2 flex items-center gap-1 text-xs text-slate-500">
              <FolderOpen class="h-3.5 w-3.5" />
              <span v-if="item.source">Perkiraan sumber: {{ item.source }}</span>
              <span v-else>Sumber tidak dicatat.</span>
            </p>
          </article>
        </div>
        <p v-else class="mt-2 text-sm text-slate-500">Tidak ada temuan kemiripan yang tercatat pada pemeriksaan ini.</p>
      </template>

      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" @click="detailOpen = false">
          Tutup
        </button>
        <RouterLink :to="documentsLink" :class="btn('secondary', 'sm')" @click="detailOpen = false">
          <FolderOpen class="h-4 w-4" />
          Lihat Dokumen
        </RouterLink>
        <RouterLink v-if="detail?.id" :to="resultLink" :class="btn('primary', 'sm')" @click="detailOpen = false">
          Lihat Hasil Lengkap
        </RouterLink>
      </template>
    </ModalDialog>
  </div>
</template>
