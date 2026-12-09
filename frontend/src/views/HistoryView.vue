<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  FileSearch,
  FileSpreadsheet,
  Gauge,
  History,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import StatCard from '@/components/StatCard.vue';
import SimilarityBadge from '@/components/SimilarityBadge.vue';
import FileTypeIcon from '@/components/FileTypeIcon.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingState from '@/components/LoadingState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import { request, errorMessage } from '@/lib/api';
import { formatBytes, formatDateTimeShort, scoreLevel } from '@/lib/format';
import { buildCsv, downloadBlobFile } from '@/lib/highlight';
import { btn, inputClass, badge } from '@/lib/ui';

const router = useRouter();
const PAGE_SIZE = 10;

const rows = ref([]);
const total = ref(0);
const summary = ref({ total: 0, rata_rata_skor: null, tinggi: 0 });
const loading = ref(true);
const error = ref(null);
const search = ref('');
const filterJenis = ref('');
const sort = ref('baru');
const page = ref(1);
const deleting = ref(false);
const exportingCsv = ref(false);
const confirmOpen = ref(false);
let searchTimer = null;

function normalize(row) {
  const meta = row?.document_metadata || {};
  const file = row?.berkas || {};
  const score = Number(row?.overall_similarity_score);

  return {
    id: String(row?.id || ''),
    score: Number.isNaN(score) ? 0 : score,
    classification: row?.classification_level || '',
    createdAt: row?.created_at || null,
    document: {
      title: meta.judul || '(tanpa judul)',
      nim: meta.nim || '—',
      jenis: meta.jenis_dokumen || '—',
      file: file.nama_asli || '—',
      size:
        file.ukuran ||
        (typeof file.ukuran_byte === 'number' ? formatBytes(file.ukuran_byte) : ''),
      checkedAt: formatDateTimeShort(row?.created_at),
    },
  };
}

async function loadHistory() {
  loading.value = true;
  error.value = null;

  const query = {
    limit: PAGE_SIZE,
    offset: (page.value - 1) * PAGE_SIZE,
    sort: sort.value,
  };
  if (search.value.trim()) query.q = search.value.trim();
  if (filterJenis.value) query.jenis_dokumen = filterJenis.value;

  try {
    const result = await request('/api/history', { query });
    rows.value = (result?.data || [])
      .map(normalize)
      .filter((row) => row.id && typeof row.score === 'number');
    total.value = typeof result?.total === 'number' ? result.total : rows.value.length;
    if (result?.ringkasan) {
      summary.value = {
        total: Number(result.ringkasan.total) || 0,
        rata_rata_skor: typeof result.ringkasan.rata_rata_skor === 'number'
          ? result.ringkasan.rata_rata_skor
          : null,
        tinggi: Number(result.ringkasan.tinggi) || 0,
      };
    } else {
      summary.value = { total: total.value, rata_rata_skor: null, tinggi: 0 };
    }
  } catch (err) {
    rows.value = [];
    total.value = 0;
    error.value = err;
  } finally {
    loading.value = false;
  }
}

const stats = computed(() => ({
  total: summary.value.total,
  average: summary.value.rata_rata_skor ?? 0,
  high: summary.value.tinggi,
}));

const hasFilter = computed(() => Boolean(search.value.trim() || filterJenis.value));
const pageCount = computed(() => Math.max(Math.ceil(total.value / PAGE_SIZE), 1));
const currentPage = computed(() => Math.min(Math.max(page.value, 1), pageCount.value));
const pageRows = computed(() => rows.value);
const pageInfo = computed(() => {
  if (!total.value) return 'Tidak ada riwayat';
  const start = (currentPage.value - 1) * PAGE_SIZE + 1;
  const end = start + pageRows.value.length - 1;
  return `Menampilkan ${start}–${end} dari ${total.value} riwayat`;
});
const pageNumbers = computed(() => {
  const pages = [];
  const totalPages = pageCount.value;
  const current = currentPage.value;

  for (let i = Math.max(1, current - 2); i <= Math.min(totalPages, current + 2); i += 1) {
    pages.push(i);
  }
  return pages;
});

const emptyTitle = computed(() => {
  if (error.value) return 'Riwayat tidak dapat dimuat';
  if (!summary.value.total && !hasFilter.value) return 'Riwayat pemeriksaan belum tersedia';
  return 'Tidak ada riwayat yang cocok';
});

const emptyDescription = computed(() => {
  if (error.value) return errorMessage(error.value);
  if (!summary.value.total && !hasFilter.value) {
    return 'Unggah proposal atau laporan Tugas Akhir untuk memulai pemeriksaan pertama.';
  }
  return 'Coba ubah kata kunci pencarian atau filter jenis dokumen.';
});

function levelOf(row) {
  return scoreLevel(row.score, 50, 20);
}

function openResult(row) {
  router.push(`/hasil/${encodeURIComponent(row.id)}`);
}

async function eksporRiwayatCsv() {
  if (exportingCsv.value || !total.value) return;
  exportingCsv.value = true;
  try {
    let items = rows.value;
    if (total.value > PAGE_SIZE) {
      const query = {
        limit: Math.min(total.value, 200),
        offset: 0,
        sort: sort.value,
      };
      if (search.value.trim()) query.q = search.value.trim();
      if (filterJenis.value) query.jenis_dokumen = filterJenis.value;
      const result = await request('/api/history', { query });
      items = (result?.data || []).map(normalize).filter((r) => r.id);
    }

    const headers = [
      'ID Hasil',
      'Judul Dokumen',
      'NIM',
      'Jenis Dokumen',
      'Nama Berkas',
      'Ukuran',
      'Waktu Pemeriksaan',
      'Skor Kemiripan (%)',
      'Klasifikasi',
    ];
    const csvRows = items.map((row) => [
      row.id,
      row.document.title,
      row.document.nim,
      row.document.jenis,
      row.document.file,
      row.document.size || '-',
      row.document.checkedAt,
      Math.round(row.score),
      row.classification || levelOf(row).label,
    ]);

    const csv = buildCsv(headers, csvRows);
    downloadBlobFile(csv, 'riwayat-pemeriksaan.csv', 'text/csv;charset=utf-8');
  } finally {
    exportingCsv.value = false;
  }
}

async function hapusSemua() {
  if (deleting.value) return;
  deleting.value = true;

  try {
    // Hapus seluruh riwayat akun secara bertahap per batch
    for (let putaran = 0; putaran < 20; putaran += 1) {
      const batch = await request('/api/history', { query: { limit: 100, offset: 0 } });
      const ids = (batch?.data || []).map((r) => r.id).filter(Boolean);
      if (!ids.length) break;
      await Promise.allSettled(
        ids.map((id) => request(`/api/results/${encodeURIComponent(id)}`, { method: 'DELETE' })),
      );
      if ((batch?.total || 0) <= ids.length) break;
    }
  } finally {
    deleting.value = false;
    confirmOpen.value = false;
    page.value = 1;
    await loadHistory();
  }
}

function goToPage(target) {
  const next = Math.min(Math.max(target, 1), pageCount.value);
  if (next === page.value) return;
  page.value = next;
  loadHistory();
}

watch(search, () => {
  page.value = 1;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadHistory, 300);
});

watch([filterJenis, sort], () => {
  page.value = 1;
  loadHistory();
});

onMounted(loadHistory);
onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
});
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
    <PageHeader
      eyebrow="Akun Saya"
      title="Riwayat Pemeriksaan"
      description="Seluruh pemeriksaan yang tersimpan pada akunmu. Buka kembali hasilnya untuk melihat detail skor, struktur, dan temuan."
    >
      <template #actions>
        <RouterLink to="/upload" :class="btn('primary', 'md')">
          <CloudUpload class="h-4 w-4" />
          Unggah Dokumen
        </RouterLink>
      </template>
    </PageHeader>

    <div class="grid gap-4 sm:grid-cols-3">
      <StatCard
        label="Total Pemeriksaan"
        :value="loading ? '—' : String(stats.total)"
        hint="Dokumen yang sudah dianalisis pada akun ini."
        :icon="History"
        tone="blue"
        :loading="loading"
      />
      <StatCard
        label="Rata-rata Kemiripan"
        :value="loading ? '—' : stats.total ? `${stats.average}%` : '—'"
        hint="Dihitung dari seluruh pemeriksaan tersimpan."
        :icon="Gauge"
        tone="amber"
        :loading="loading"
      />
      <StatCard
        label="Indikasi Tinggi"
        :value="loading ? '—' : String(stats.high)"
        hint="Pemeriksaan dengan skor 50% atau lebih."
        :icon="ShieldAlert"
        tone="rose"
        :loading="loading"
      />
    </div>

    <section class="card mt-6 overflow-hidden">
      <div class="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <FileSearch class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">Daftar Dokumen Diperiksa</h2>
            <p class="text-xs text-slate-500">{{ pageInfo }}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 no-print">
          <button
            v-if="total && !loading"
            type="button"
            :class="btn('secondary', 'sm')"
            :disabled="exportingCsv"
            @click="eksporRiwayatCsv"
          >
            <Loader2 v-if="exportingCsv" class="h-3.5 w-3.5 animate-spin" />
            <FileSpreadsheet v-else class="h-3.5 w-3.5" />
            Ekspor CSV
          </button>
          <button
            v-if="summary.total && !loading"
            type="button"
            :class="btn('danger-soft', 'sm')"
            :disabled="deleting"
            @click="confirmOpen = true"
          >
            <Trash2 class="h-3.5 w-3.5" />
            Hapus Semua
          </button>
        </div>
      </div>

      <!-- Toolbar -->
      <div v-if="!error && (loading || summary.total || hasFilter)" class="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="search"
            type="search"
            :class="inputClass(false, 'mt-0 pl-9')"
            placeholder="Cari judul, NIM, atau nama berkas…"
          />
        </div>
        <select v-model="filterJenis" :class="inputClass(false, 'mt-0 sm:w-52')">
          <option value="">Semua jenis</option>
          <option value="Proposal Tugas Akhir">Proposal Tugas Akhir</option>
          <option value="Laporan Tugas Akhir">Laporan Tugas Akhir</option>
        </select>
        <select v-model="sort" :class="inputClass(false, 'mt-0 sm:w-48')">
          <option value="baru">Pemeriksaan terbaru</option>
          <option value="lama">Pemeriksaan terlama</option>
          <option value="skor-desc">Kemiripan tertinggi</option>
          <option value="skor-asc">Kemiripan terendah</option>
        </select>
      </div>

      <LoadingState v-if="loading" text="Memuat riwayat pemeriksaan…" />

      <template v-else-if="!error && pageRows.length">
        <!-- Tabel desktop -->
        <div class="hidden overflow-x-auto md:block">
          <table class="w-full text-left text-sm">
            <thead class="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th class="px-5 py-3 font-semibold">Dokumen</th>
                <th class="px-4 py-3 font-semibold">NIM</th>
                <th class="px-4 py-3 font-semibold">Jenis</th>
                <th class="px-4 py-3 font-semibold">Waktu</th>
                <th class="px-4 py-3 font-semibold">Kemiripan</th>
                <th class="px-5 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="row in pageRows" :key="row.id" class="transition hover:bg-slate-50/70">
                <td class="px-5 py-3">
                  <div class="flex items-center gap-3">
                    <FileTypeIcon :filename="row.document.file" size="sm" />
                    <div class="min-w-0">
                      <p class="max-w-md truncate font-semibold text-slate-900">{{ row.document.title }}</p>
                      <p class="truncate text-xs text-slate-500">
                        {{ row.document.file }}
                        <template v-if="row.document.size"> &middot; {{ row.document.size }}</template>
                      </p>
                    </div>
                  </div>
                </td>
                <td class="px-4 py-3 text-sm text-slate-600">{{ row.document.nim }}</td>
                <td class="px-4 py-3">
                  <span :class="badge(row.document.jenis.toLowerCase().includes('laporan') ? 'violet' : 'blue')">
                    {{ row.document.jenis }}
                  </span>
                </td>
                <td class="px-4 py-3 text-sm text-slate-600">{{ row.document.checkedAt }}</td>
                <td class="px-4 py-3">
                  <div class="flex items-center gap-2">
                    <SimilarityBadge :score="row.score" />
                    <span class="text-xs font-medium" :class="levelOf(row).text">
                      {{ levelOf(row).label }}
                    </span>
                  </div>
                </td>
                <td class="px-5 py-3 text-right">
                  <button type="button" :class="btn('subtle', 'sm')" @click="openResult(row)">
                    Lihat Hasil
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Kartu seluler -->
        <div class="divide-y divide-slate-100 md:hidden">
          <article v-for="row in pageRows" :key="row.id" class="p-4">
            <div class="flex items-start gap-3">
              <FileTypeIcon :filename="row.document.file" size="sm" />
              <div class="min-w-0 flex-1">
                <p class="text-sm font-semibold leading-snug text-slate-900">{{ row.document.title }}</p>
                <p class="mt-0.5 text-xs text-slate-500">{{ row.document.file }}</p>
              </div>
              <SimilarityBadge :score="row.score" />
            </div>
            <dl class="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div>
                <dt class="text-slate-400">NIM</dt>
                <dd class="font-medium text-slate-700">{{ row.document.nim }}</dd>
              </div>
              <div>
                <dt class="text-slate-400">Waktu</dt>
                <dd class="font-medium text-slate-700">{{ row.document.checkedAt }}</dd>
              </div>
            </dl>
            <button type="button" :class="btn('secondary', 'sm', 'mt-3 w-full')" @click="openResult(row)">
              Lihat Hasil
            </button>
          </article>
        </div>

        <!-- Paginasi -->
        <div v-if="pageCount > 1" class="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 no-print">
          <p class="text-xs text-slate-500">{{ pageInfo }}</p>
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
      </template>

      <div v-else class="px-4">
        <EmptyState
          :icon="error ? AlertTriangle : hasFilter ? Search : History"
          :title="emptyTitle"
          :description="emptyDescription"
        >
          <div class="flex flex-wrap justify-center gap-2">
            <button v-if="error" type="button" :class="btn('primary', 'sm')" @click="loadHistory">
              <RefreshCw class="h-3.5 w-3.5" />
              Coba Lagi
            </button>
            <RouterLink v-else-if="!summary.total && !hasFilter" to="/upload" :class="btn('primary', 'sm')">
              <CloudUpload class="h-3.5 w-3.5" />
              Unggah Dokumen
            </RouterLink>
            <button
              v-else
              type="button"
              :class="btn('secondary', 'sm')"
              @click="search = ''; filterJenis = ''"
            >
              Reset Filter
            </button>
          </div>
        </EmptyState>
      </div>
    </section>

    <!-- Konfirmasi hapus -->
    <ModalDialog
      :open="confirmOpen"
      title="Hapus seluruh riwayat?"
      subtitle="Tindakan ini tidak dapat dibatalkan."
      size="sm"
      @close="confirmOpen = false"
    >
      <div class="flex gap-3 rounded-xl bg-rose-50 p-4 text-sm text-rose-800">
        <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0" />
        <p>
          Semua <strong>{{ summary.total }} pemeriksaan</strong> beserta berkas dan hasil analisisnya
          akan dihapus dari server.
        </p>
      </div>

      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" :disabled="deleting" @click="confirmOpen = false">
          Batal
        </button>
        <button type="button" :class="btn('danger', 'sm')" :disabled="deleting" @click="hapusSemua">
          <Loader2 v-if="deleting" class="h-4 w-4 animate-spin" />
          <Trash2 v-else class="h-4 w-4" />
          {{ deleting ? 'Menghapus…' : 'Hapus Semua' }}
        </button>
      </template>
    </ModalDialog>
  </div>
</template>
