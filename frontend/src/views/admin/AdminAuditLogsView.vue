<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Eye,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-vue-next';
import EmptyState from '@/components/EmptyState.vue';
import LoadingState from '@/components/LoadingState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import UiAlert from '@/components/UiAlert.vue';
import { errorMessage, fetchAdminAuditLogs } from '@/lib/api';
import { formatDateTime, formatDateTimeShort } from '@/lib/format';
import { badge, btn, inputClass } from '@/lib/ui';

const PAGE_SIZE = 25;

const loading = ref(true);
const error = ref('');
const rows = ref([]);
const total = ref(0);
const availableActions = ref([]);
const filterAction = ref('');
const search = ref('');
const page = ref(1);
const detailRow = ref(null);
let searchTimer = null;

const pageCount = computed(() => Math.max(Math.ceil(total.value / PAGE_SIZE), 1));
const currentPage = computed(() => Math.min(Math.max(page.value, 1), pageCount.value));
const pageInfo = computed(() => {
  if (!total.value) return 'Belum ada aktivitas audit tercatat';
  const start = (currentPage.value - 1) * PAGE_SIZE + 1;
  const end = start + rows.value.length - 1;
  return `Menampilkan ${start}–${end} dari ${total.value} entri audit`;
});

const ACTION_META = {
  USER_STATUS_UPDATED: { label: 'Status Pengguna', tone: 'amber' },
  USER_ROLE_UPDATED: { label: 'Peran Pengguna', tone: 'violet' },
  USER_SUBSCRIPTION_UPDATED: { label: 'Langganan Pengguna', tone: 'blue' },
  PAYMENT_APPROVED: { label: 'Pembayaran Disetujui', tone: 'emerald' },
  PAYMENT_REJECTED: { label: 'Pembayaran Ditolak', tone: 'rose' },
  AI_CONFIG_UPDATED: { label: 'Konfigurasi AI', tone: 'blue' },
  PLAN_UPDATED: { label: 'Paket Langganan', tone: 'violet' },
  PAYMENT_SETTINGS_UPDATED: { label: 'Rekening Pembayaran', tone: 'emerald' },
};

function actionMeta(aksi) {
  return ACTION_META[aksi] || { label: aksi || 'AKSI', tone: 'slate' };
}

function summarizeDetail(detail) {
  if (!detail || typeof detail !== 'object') return '—';
  const entries = Object.entries(detail)
    .filter(([, val]) => val !== null && val !== undefined && val !== '')
    .slice(0, 3)
    .map(([k, val]) => `${k}: ${typeof val === 'object' ? JSON.stringify(val) : val}`);
  return entries.length ? entries.join(' · ') : '—';
}

async function loadLogs() {
  loading.value = true;
  error.value = '';
  try {
    const query = {
      limit: PAGE_SIZE,
      offset: (page.value - 1) * PAGE_SIZE,
    };
    if (filterAction.value) query.aksi = filterAction.value;
    if (search.value.trim()) query.q = search.value.trim();

    const res = await fetchAdminAuditLogs(query);
    rows.value = Array.isArray(res?.data) ? res.data : [];
    total.value = Number(res?.total) || 0;
    if (Array.isArray(res?.aksi_tersedia)) {
      availableActions.value = res.aksi_tersedia;
    }
  } catch (err) {
    rows.value = [];
    total.value = 0;
    error.value = errorMessage(err);
  } finally {
    loading.value = false;
  }
}

function goToPage(target) {
  const next = Math.min(Math.max(target, 1), pageCount.value);
  if (next === page.value) return;
  page.value = next;
  loadLogs();
}

watch(search, () => {
  page.value = 1;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadLogs, 300);
});

watch(filterAction, () => {
  page.value = 1;
  loadLogs();
});

onMounted(loadLogs);
onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
});
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 class="text-xl font-bold text-slate-900">Audit Log Aktivitas Admin</h2>
        <p class="mt-1 text-sm text-slate-500">
          Rekam jejak otomatis perubahan pengguna, verifikasi pembayaran, konfigurasi AI, paket, dan rekening.
        </p>
      </div>
      <button type="button" :class="btn('secondary', 'sm')" :disabled="loading" @click="loadLogs">
        <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': loading }" />
        Muat Ulang
      </button>
    </div>

    <UiAlert v-if="error" variant="danger" :title="error" />

    <section class="card overflow-hidden">
      <div class="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div class="flex items-center gap-2.5">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-slate-100 text-slate-700">
            <ClipboardList class="h-5 w-5" />
          </span>
          <div>
            <h3 class="text-sm font-bold text-slate-900">Catatan Aktivitas</h3>
            <p class="text-xs text-slate-500">{{ pageInfo }}</p>
          </div>
        </div>
      </div>

      <!-- Toolbar Filter -->
      <div class="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="search"
            type="search"
            :class="inputClass(false, 'mt-0 pl-9')"
            placeholder="Cari email admin, target ID, atau detail perubahan…"
          />
        </div>
        <select v-model="filterAction" :class="inputClass(false, 'mt-0 sm:w-64')">
          <option value="">Semua jenis aksi</option>
          <option v-for="aksi in availableActions" :key="aksi" :value="aksi">
            {{ actionMeta(aksi).label }} ({{ aksi }})
          </option>
        </select>
      </div>

      <LoadingState v-if="loading" text="Memuat audit log…" />

      <template v-else-if="rows.length">
        <div class="hidden overflow-x-auto md:block">
          <table class="w-full text-left text-sm">
            <thead class="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th class="px-5 py-3 font-semibold">Waktu</th>
                <th class="px-4 py-3 font-semibold">Aktor</th>
                <th class="px-4 py-3 font-semibold">Aksi</th>
                <th class="px-4 py-3 font-semibold">Target</th>
                <th class="px-4 py-3 font-semibold">Ringkasan Detail</th>
                <th class="px-5 py-3 text-right font-semibold">Detail</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="row in rows" :key="row.id" class="transition hover:bg-slate-50/70">
                <td class="whitespace-nowrap px-5 py-3 text-xs text-slate-600">
                  {{ formatDateTimeShort(row.created_at) }}
                </td>
                <td class="px-4 py-3">
                  <p class="text-xs font-semibold text-slate-900">{{ row.actor_email || 'Sistem' }}</p>
                  <p v-if="row.ip_address" class="text-[11px] text-slate-400">IP {{ row.ip_address }}</p>
                </td>
                <td class="px-4 py-3">
                  <span :class="badge(actionMeta(row.aksi).tone)">
                    {{ actionMeta(row.aksi).label }}
                  </span>
                </td>
                <td class="px-4 py-3 text-xs text-slate-600">
                  <span class="font-semibold text-slate-800">{{ row.target_type || '—' }}</span>
                  <span v-if="row.target_id" class="block font-mono text-[11px] text-slate-500">{{ row.target_id }}</span>
                </td>
                <td class="max-w-xs truncate px-4 py-3 text-xs text-slate-600">
                  {{ summarizeDetail(row.detail) }}
                </td>
                <td class="px-5 py-3 text-right">
                  <button type="button" :class="btn('subtle', 'sm')" @click="detailRow = row">
                    <Eye class="h-3.5 w-3.5" />
                    Lihat
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Seluler -->
        <div class="divide-y divide-slate-100 md:hidden">
          <article v-for="row in rows" :key="row.id" class="p-4">
            <div class="flex items-start justify-between gap-2">
              <div>
                <span :class="badge(actionMeta(row.aksi).tone)">
                  {{ actionMeta(row.aksi).label }}
                </span>
                <p class="mt-1.5 text-xs font-semibold text-slate-900">{{ row.actor_email || 'Sistem' }}</p>
              </div>
              <span class="text-[11px] text-slate-500">{{ formatDateTimeShort(row.created_at) }}</span>
            </div>
            <p class="mt-2 text-xs text-slate-600">
              <strong>Target:</strong> {{ row.target_type || '—' }}
              <template v-if="row.target_id"> ({{ row.target_id }})</template>
            </p>
            <p class="mt-1 truncate text-xs text-slate-500">{{ summarizeDetail(row.detail) }}</p>
            <button type="button" :class="btn('secondary', 'sm', 'mt-3 w-full')" @click="detailRow = row">
              <Eye class="h-3.5 w-3.5" />
              Detail Perubahan
            </button>
          </article>
        </div>

        <!-- Paginasi -->
        <div
          v-if="pageCount > 1"
          class="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
        >
          <p class="text-xs text-slate-500">{{ pageInfo }}</p>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              :class="btn('secondary', 'sm')"
              :disabled="currentPage <= 1"
              @click="goToPage(currentPage - 1)"
            >
              <ChevronLeft class="h-4 w-4" />
              Sebelumnya
            </button>
            <span class="px-2 text-xs font-semibold text-slate-600">
              Hal {{ currentPage }} / {{ pageCount }}
            </span>
            <button
              type="button"
              :class="btn('secondary', 'sm')"
              :disabled="currentPage >= pageCount"
              @click="goToPage(currentPage + 1)"
            >
              Berikutnya
              <ChevronRight class="h-4 w-4" />
            </button>
          </div>
        </div>
      </template>

      <div v-else class="px-4">
        <EmptyState
          :icon="ShieldCheck"
          title="Belum ada log audit yang cocok"
          description="Setiap aksi administratif akan tercatat otomatis di halaman ini."
        />
      </div>
    </section>

    <!-- Modal Detail Audit -->
    <ModalDialog
      :open="Boolean(detailRow)"
      title="Detail Catatan Audit"
      :subtitle="detailRow ? `${detailRow.aksi} · ${formatDateTime(detailRow.created_at)}` : ''"
      size="md"
      @close="detailRow = null"
    >
      <div v-if="detailRow" class="space-y-4 text-xs">
        <dl class="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3.5">
          <div>
            <dt class="text-slate-400">Aktor</dt>
            <dd class="mt-0.5 font-semibold text-slate-900">{{ detailRow.actor_email || 'Sistem' }}</dd>
          </div>
          <div>
            <dt class="text-slate-400">Alamat IP</dt>
            <dd class="mt-0.5 font-mono text-slate-800">{{ detailRow.ip_address || '—' }}</dd>
          </div>
          <div>
            <dt class="text-slate-400">Target</dt>
            <dd class="mt-0.5 font-semibold text-slate-900">
              {{ detailRow.target_type || '—' }}
              <template v-if="detailRow.target_id"> / {{ detailRow.target_id }}</template>
            </dd>
          </div>
          <div>
            <dt class="text-slate-400">ID Log</dt>
            <dd class="mt-0.5 font-mono text-slate-700">{{ detailRow.id }}</dd>
          </div>
        </dl>

        <div>
          <p class="mb-1.5 font-semibold text-slate-700">Payload Detail (JSON)</p>
          <pre class="max-h-72 overflow-auto rounded-xl bg-slate-900 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">{{ JSON.stringify(detailRow.detail || {}, null, 2) }}</pre>
        </div>
      </div>

      <template #footer>
        <button type="button" :class="btn('primary', 'sm')" @click="detailRow = null">Tutup</button>
      </template>
    </ModalDialog>
  </div>
</template>
