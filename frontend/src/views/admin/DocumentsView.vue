<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BookOpenCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileSearch,
  FolderOpen,
  Info,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import StatCard from '@/components/StatCard.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingState from '@/components/LoadingState.vue';
import UiAlert from '@/components/UiAlert.vue';
import SimilarityBadge from '@/components/SimilarityBadge.vue';
import FileTypeIcon from '@/components/FileTypeIcon.vue';
import { request, errorMessage } from '@/lib/api';
import { formatBytes, formatDateTimeShort } from '@/lib/format';
import { btn, inputClass, badge } from '@/lib/ui';

const route = useRoute();
const router = useRouter();

const PAGE_SIZE = 20;
const documents = ref([]);
const total = ref(0);
const totalReadable = ref('');
const serverRingkasan = ref({ diperiksa: 0, belum_diperiksa: 0, rata_rata_skor: null });
const loading = ref(true);
const error = ref(null);
const search = ref('');
const filterJenis = ref('');
const filterStatus = ref('');
const page = ref(1);
const isDev = import.meta.env.DEV;
const demoMode = ref('normal');

const detailOpen = ref(false);
const detail = ref(null);
const detailLoading = ref(false);
const detailNote = ref('');
const canSeeResult = computed(() => Boolean(detail.value?.id && typeof detail.value?.score === 'number'));

const nimFilter = computed(() => String(route.query.nim || '').replace(/[^0-9]/g, ''));

let searchTimer = null;

function jenisKey(value) {
  return String(value || '').toLowerCase().includes('laporan') ? 'laporan' : 'proposal';
}

function normalizeDocument(doc) {
  const file = doc?.berkas || {};
  return {
    id: doc?.id ? String(doc.id) : '',
    title: doc?.judul || '(tanpa judul)',
    nim: String(doc?.nim || ''),
    name: doc?.nama || '',
    jenis: doc?.jenis_dokumen || '—',
    file: file.nama_asli || '—',
    size: file.ukuran || (typeof file.ukuran_byte === 'number' ? formatBytes(file.ukuran_byte) : '—'),
    uploadDate: doc?.diunggah_pada || null,
    score: typeof doc?.skor === 'number' ? doc.skor : null,
    findings: Number(doc?.jumlah_temuan) || 0,
    checked: doc?.diperiksa === true,
  };
}

async function loadDocuments() {
  if (demoMode.value !== 'normal') {
    documents.value = [];
    total.value = 0;
    totalReadable.value = '';
    error.value = null;
    loading.value = false;
    return;
  }

  loading.value = true;
  error.value = null;

  const query = { limit: PAGE_SIZE, offset: (page.value - 1) * PAGE_SIZE };
  if (search.value.trim()) query.q = search.value.trim();
  if (nimFilter.value) query.nim = nimFilter.value;
  if (filterJenis.value) query.jenis_dokumen = filterJenis.value;
  if (filterStatus.value) query.status = filterStatus.value;

  try {
    const result = await request('/api/admin/documents', { query });
    documents.value = (result?.data || []).map(normalizeDocument);
    total.value = typeof result?.total === 'number' ? result.total : documents.value.length;
    totalReadable.value = result?.jumlah_terbaca_total || '';
    if (result?.ringkasan) {
      serverRingkasan.value = {
        diperiksa: Number(result.ringkasan.diperiksa) || 0,
        belum_diperiksa: Number(result.ringkasan.belum_diperiksa) || 0,
        rata_rata_skor: typeof result.ringkasan.rata_rata_skor === 'number'
          ? result.ringkasan.rata_rata_skor
          : null,
      };
    }
  } catch (err) {
    documents.value = [];
    total.value = 0;
    totalReadable.value = '';
    serverRingkasan.value = { diperiksa: 0, belum_diperiksa: 0, rata_rata_skor: null };
    error.value = err;
  } finally {
    loading.value = false;
  }
}

function refresh() {
  demoMode.value = 'normal';
  loadDocuments();
}

const hasFilter = computed(() => Boolean(search.value.trim() || filterJenis.value || filterStatus.value || nimFilter.value));
const visibleDocuments = computed(() => (demoMode.value !== 'normal' || error.value ? [] : documents.value));
const pageCount = computed(() => Math.max(Math.ceil(total.value / PAGE_SIZE), 1));
const currentPage = computed(() => Math.min(Math.max(page.value, 1), pageCount.value));
const pageNumbers = computed(() => {
  const list = [];
  for (let i = Math.max(1, currentPage.value - 2); i <= Math.min(pageCount.value, currentPage.value + 2); i += 1) {
    list.push(i);
  }
  return list;
});
const pageRangeText = computed(() => {
  if (!total.value) return '0 dokumen';
  const start = (currentPage.value - 1) * PAGE_SIZE + 1;
  const end = start + visibleDocuments.value.length - 1;
  return `Menampilkan ${start}–${end} dari ${total.value} dokumen${totalReadable.value ? ` · ${totalReadable.value}` : ''}`;
});

function goToPage(target) {
  const next = Math.min(Math.max(target, 1), pageCount.value);
  if (next === page.value) return;
  page.value = next;
  loadDocuments();
}

const stats = computed(() => {
  if (error.value || demoMode.value === 'kosong') {
    return { total: '0', checked: '0', unchecked: '0', average: '—' };
  }

  return {
    total: String(total.value),
    checked: String(serverRingkasan.value.diperiksa),
    unchecked: String(serverRingkasan.value.belum_diperiksa),
    average: serverRingkasan.value.rata_rata_skor != null ? `${serverRingkasan.value.rata_rata_skor}%` : '—',
  };
});

const showEmpty = computed(
  () => !loading.value && !error.value && (demoMode.value === 'kosong' || (total.value === 0 && !hasFilter.value)),
);

const showSearchEmpty = computed(
  () => !loading.value && !error.value && total.value === 0 && hasFilter.value,
);

function openDetail(doc) {
  detail.value = {
    ...doc,
    pages: 0,
    words: 0,
    structure: null,
    findingsList: [],
  };
  detailNote.value = '';
  detailOpen.value = true;

  if (!doc.id) {
    detailNote.value = 'Rekaman lengkap dokumen ini belum tersedia di server.';
    return;
  }

  detailLoading.value = true;
  request(`/api/results/${encodeURIComponent(doc.id)}`)
    .then((record) => {
      const meta = record?.document_metadata || {};
      const file = record?.berkas || {};
      const text = record?.teks_dokumen || {};
      const findings = Array.isArray(record?.flagged_passages) ? record.flagged_passages : [];
      const structure = record?.structure_analysis || null;
      const keys = Object.keys(structure || {});
      const detected = keys.filter((key) => structure[key] === true).length;

      detail.value = {
        ...doc,
        id: record?.id ? String(record.id) : doc.id,
        title: meta.judul || doc.title,
        nim: String(meta.nim || doc.nim),
        name: meta.nama || doc.name,
        jenis: meta.jenis_dokumen || doc.jenis,
        file: file.nama_asli || doc.file,
        size: file.ukuran || (typeof file.ukuran_byte === 'number' ? formatBytes(file.ukuran_byte) : doc.size),
        uploadDate: record?.created_at || doc.uploadDate,
        score: typeof record?.overall_similarity_score === 'number' ? record.overall_similarity_score : doc.score,
        pages: Number(text.jumlah_halaman) || 0,
        words: Number(text.jumlah_kata) || 0,
        structure: keys.length
          ? {
              status:
                detected === keys.length
                  ? 'Lengkap'
                  : detected
                    ? 'Sebagian'
                    : 'Tidak terdeteksi',
              detected,
              total: keys.length,
            }
          : null,
        findingsList: findings.map((item) => {
          const source = String(item?.source_reference || '').trim() || 'Sumber tidak disebutkan';
          let quote = String(item?.text || '').replace(/\s+/g, ' ').trim();
          if (quote.length > 80) quote = `${quote.slice(0, 80)}…`;
          return {
            source,
            quote,
            percentage: Math.round(Number(item?.similarity_percentage) || 0),
          };
        }),
      };
    })
    .catch((err) => {
      if (err?.status === 404) {
        detailNote.value = 'Detail dokumen tidak dapat ditemukan di server. Kemungkinan data sudah dihapus.';
      } else {
        detailNote.value = errorMessage(err);
      }
    })
    .finally(() => {
      detailLoading.value = false;
    });
}

function openResult() {
  if (!detail.value?.id) return;
  detailOpen.value = false;
  router.push(`/hasil/${encodeURIComponent(detail.value.id)}`);
}

watch(search, () => {
  page.value = 1;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadDocuments, 300);
});

watch([filterJenis, filterStatus, nimFilter], () => {
  page.value = 1;
  loadDocuments();
});

onMounted(loadDocuments);
onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
});
</script>

<template>
  <div>
    <PageHeader
      eyebrow="Panel Admin"
      title="Dokumen Pengguna"
      description="Seluruh dokumen yang pernah diunggah dan dianalisis, lengkap dengan status pemeriksaan dan skor kemiripan."
    >
      <template #actions>
        <RouterLink v-if="nimFilter" to="/admin/dokumen" :class="btn('secondary', 'md')">
          Reset Filter NIM
        </RouterLink>
        <button type="button" :class="btn('secondary', 'md')" :disabled="loading" @click="refresh">
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
          Muat Ulang
        </button>
      </template>
    </PageHeader>

    <div v-if="nimFilter" class="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
      <ShieldCheck class="h-4 w-4" />
      Menampilkan dokumen untuk NIM <strong>{{ nimFilter }}</strong>.
      <RouterLink to="/admin/dokumen" class="ml-auto font-semibold underline">Hapus filter</RouterLink>
    </div>

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label="Total Dokumen" :value="stats.total" hint="Dokumen yang tercatat di sistem." :icon="FolderOpen" tone="blue" :loading="loading" />
      <StatCard label="Sudah Diperiksa" :value="stats.checked" hint="Dokumen dengan hasil analisis." :icon="CheckCircle2" tone="emerald" :loading="loading" />
      <StatCard label="Belum Diperiksa" :value="stats.unchecked" hint="Dokumen tanpa skor analisis." :icon="Clock3" tone="amber" :loading="loading" />
      <StatCard label="Rata-rata Skor" :value="stats.average" hint="Dihitung dari dokumen yang diperiksa." :icon="BookOpenCheck" tone="violet" :loading="loading" />
    </div>

    <section class="card mt-6 overflow-hidden">
      <div class="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <FolderOpen class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">Daftar Dokumen</h2>
            <p class="text-xs text-slate-500">
              {{ loading ? 'Memuat dokumen…' : pageRangeText }}
            </p>
          </div>
        </div>
        <span :class="badge('slate')">Server &middot; /api/admin/documents</span>
      </div>

      <div class="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/60 px-4 py-3 lg:flex-row lg:items-center lg:px-5">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input v-model="search" type="search" :class="inputClass(false, 'mt-0 pl-9')" placeholder="Cari judul, berkas, NIM, atau nama…" />
        </div>
        <select v-model="filterJenis" :class="inputClass(false, 'mt-0 lg:w-44')">
          <option value="">Semua jenis</option>
          <option value="proposal">Proposal Tugas Akhir</option>
          <option value="laporan">Laporan Tugas Akhir</option>
        </select>
        <select v-model="filterStatus" :class="inputClass(false, 'mt-0 lg:w-44')">
          <option value="">Semua status</option>
          <option value="diperiksa">Sudah diperiksa</option>
          <option value="belum">Belum diperiksa</option>
        </select>
        <select v-if="isDev" v-model="demoMode" :class="inputClass(false, 'mt-0 lg:w-44 no-print')" @change="loadDocuments">
          <option value="normal">Mode: data normal</option>
          <option value="kosong">Mode: data kosong</option>
          <option value="gagal">Mode: gagal memuat</option>
        </select>
      </div>

      <LoadingState v-if="loading" text="Memuat dokumen pengguna…" />

      <div v-else-if="error || demoMode === 'gagal'" class="p-4 sm:p-5">
        <UiAlert
          variant="danger"
          title="Data dokumen gagal dimuat"
          :message="demoMode === 'gagal' ? 'Alat bantu demo: kegagalan pengambilan data.' : errorMessage(error)"
        >
          <button v-if="demoMode !== 'gagal'" type="button" :class="btn('secondary', 'sm', 'mt-3')" @click="loadDocuments">
            <RefreshCw class="h-3.5 w-3.5" />
            Coba Lagi
          </button>
        </UiAlert>
      </div>

      <EmptyState
        v-else-if="showEmpty"
        :icon="FolderOpen"
        title="Dokumen belum tersedia"
        description="Belum ada dokumen yang diunggah pada sistem."
      />

      <EmptyState
        v-else-if="showSearchEmpty"
        :icon="Search"
        title="Tidak ada dokumen yang cocok"
        description="Coba ubah kata kunci, jenis dokumen, atau status pemeriksaan."
      >
        <button type="button" :class="btn('secondary', 'sm')" @click="search = ''; filterJenis = ''; filterStatus = ''">
          Reset Filter
        </button>
      </EmptyState>

      <div v-else class="overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead class="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3 font-semibold">Dokumen</th>
              <th class="px-4 py-3 font-semibold">NIM</th>
              <th class="px-4 py-3 font-semibold">Jenis</th>
              <th class="px-4 py-3 font-semibold">Diunggah</th>
              <th class="px-4 py-3 font-semibold">Status</th>
              <th class="px-4 py-3 font-semibold">Skor</th>
              <th class="px-5 py-3 text-right font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="doc in visibleDocuments" :key="doc.id || `${doc.title}-${doc.uploadDate}`" class="transition hover:bg-slate-50/70">
              <td class="px-5 py-3">
                <div class="flex items-center gap-3">
                  <FileTypeIcon :filename="doc.file" size="sm" />
                  <div class="min-w-0">
                    <p class="max-w-sm truncate font-semibold text-slate-900">{{ doc.title }}</p>
                    <p class="truncate text-xs text-slate-500">{{ doc.file }} &middot; {{ doc.size }}</p>
                  </div>
                </div>
              </td>
              <td class="px-4 py-3 text-sm text-slate-600">{{ doc.nim || '—' }}</td>
              <td class="px-4 py-3">
                <span :class="badge(jenisKey(doc.jenis) === 'laporan' ? 'violet' : 'blue')">{{ doc.jenis }}</span>
              </td>
              <td class="px-4 py-3 text-sm text-slate-600">{{ formatDateTimeShort(doc.uploadDate) }}</td>
              <td class="px-4 py-3">
                <span :class="badge(doc.checked ? 'emerald' : 'slate')">
                  {{ doc.checked ? 'Diperiksa' : 'Belum' }}
                </span>
              </td>
              <td class="px-4 py-3">
                <SimilarityBadge v-if="doc.score !== null" :score="doc.score" />
                <span v-else class="text-xs text-slate-400">—</span>
              </td>
              <td class="px-5 py-3 text-right">
                <button type="button" :class="btn('subtle', 'sm')" @click="openDetail(doc)">Detail</button>
              </td>
            </tr>
          </tbody>
        </table>

        <div v-if="pageCount > 1" class="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 no-print">
          <p class="text-xs text-slate-500">{{ pageRangeText }}</p>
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

    <!-- Detail dokumen -->
    <ModalDialog
      :open="detailOpen"
      :title="detail?.title || 'Detail Dokumen'"
      :subtitle="detail ? `${detail.jenis} · ${detail.file}` : ''"
      size="lg"
      @close="detailOpen = false"
    >
      <LoadingState v-if="detailLoading" text="Memuat detail dokumen…" compact />

      <template v-else-if="detail">
        <UiAlert v-if="detailNote" variant="warning" title="Catatan" :message="detailNote" class="mb-4" />

        <div class="flex flex-wrap items-center gap-3">
          <FileTypeIcon :filename="detail.file" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-bold text-slate-900">{{ detail.title }}</p>
            <p class="text-xs text-slate-500">{{ detail.name || 'Nama tidak tersedia' }} &middot; {{ detail.nim || 'NIM tidak tersedia' }}</p>
          </div>
          <SimilarityBadge v-if="detail.score !== null" :score="detail.score" show-label />
          <span v-else :class="badge('slate')">Belum diperiksa</span>
        </div>

        <dl class="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Jenis</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">{{ detail.jenis }}</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Ukuran</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">{{ detail.size }}</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Halaman / Kata</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">
              {{ detail.pages || '—' }} / {{ detail.words || '—' }}
            </dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Diunggah</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">{{ formatDateTimeShort(detail.uploadDate) }}</dd>
          </div>
        </dl>

        <div v-if="detail.structure" class="mt-5 rounded-xl border border-slate-200 p-4">
          <div class="flex items-center justify-between gap-3">
            <p class="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileSearch class="h-4 w-4 text-brand-600" />
              Struktur Dokumen
            </p>
            <span :class="badge(detail.structure.status === 'Lengkap' ? 'emerald' : detail.structure.status === 'Sebagian' ? 'amber' : 'rose')">
              {{ detail.structure.status }}
            </span>
          </div>
          <div class="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
            <div
              class="h-full rounded-full bg-brand-500"
              :style="{ width: `${Math.round((detail.structure.detected / detail.structure.total) * 100)}%` }"
            ></div>
          </div>
          <p class="mt-1.5 text-xs text-slate-500">
            {{ detail.structure.detected }} dari {{ detail.structure.total }} bagian terdeteksi.
          </p>
        </div>

        <div class="mt-5">
          <div class="flex items-center justify-between gap-3">
            <h3 class="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Info class="h-4 w-4 text-brand-600" />
              Rincian Temuan
            </h3>
            <span class="text-xs text-slate-500">{{ detail.findingsList.length }} temuan</span>
          </div>

          <div v-if="!detail.findingsList.length" class="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
            Tidak ada temuan kemiripan yang tercatat.
          </div>

          <ul v-else class="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
            <li v-for="(finding, index) in detail.findingsList" :key="`${index}-${finding.source}`" class="rounded-xl border border-slate-200 p-3">
              <div class="flex items-center justify-between gap-2">
                <p class="min-w-0 truncate text-xs font-semibold text-slate-700">{{ finding.source }}</p>
                <SimilarityBadge :score="finding.percentage" />
              </div>
              <p v-if="finding.quote" class="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-500">
                “{{ finding.quote }}”
              </p>
            </li>
          </ul>
        </div>
      </template>

      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" @click="detailOpen = false">Tutup</button>
        <RouterLink
          v-if="detail?.nim"
          :to="{ path: '/admin/dokumen', query: { nim: detail.nim } }"
          :class="btn('secondary', 'sm')"
          @click="detailOpen = false"
        >
          Filter NIM {{ detail.nim }}
        </RouterLink>
        <button v-if="canSeeResult" type="button" :class="btn('primary', 'sm')" @click="openResult">
          Buka Hasil Analisis
        </button>
      </template>
    </ModalDialog>
  </div>
</template>
