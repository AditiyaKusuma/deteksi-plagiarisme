<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Crown,
  FileSearch,
  FolderOpen,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import StatCard from '@/components/StatCard.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingState from '@/components/LoadingState.vue';
import UiAlert from '@/components/UiAlert.vue';
import { auth } from '@/stores/auth';
import { request, errorMessage, updateAdminUserSubscription } from '@/lib/api';
import { formatDateShort, formatDateTimeShort, initials, scoreLevel } from '@/lib/format';
import { btn, inputClass, badge } from '@/lib/ui';

const PAGE_SIZE = 20;
const isDev = import.meta.env.DEV;
const users = ref([]);
const total = ref(0);
const summary = ref(null);
const loading = ref(true);
const error = ref(null);
const search = ref('');
const sort = ref('nama');
const page = ref(1);
const demoMode = ref('normal');

const detailOpen = ref(false);
const selected = ref(null);
const documents = ref([]);
const docsLoading = ref(false);
const docsError = ref('');
const actionBusy = ref(false);
const actionAlert = ref(null);

let searchTimer = null;

function normalizeUser(user) {
  return {
    id: user.id,
    nama: user.nama || '—',
    nim: String(user.nim || ''),
    email: String(user.email || ''),
    peran: user.peran || '',
    status: user.status || '',
    paket: user.paket || 'Gratis',
    isPremium: Boolean(user.is_premium),
    premiumBerakhir: user.premium_berakhir || null,
    createdAt: user.dibuat || null,
    lastLogin: user.terakhir_masuk || null,
    documentCount: Number(user.jumlah_dokumen) || 0,
    checkCount: Number(user.jumlah_pemeriksaan) || 0,
    averageScore: typeof user.rata_rata_skor === 'number' ? user.rata_rata_skor : null,
    lastChecked: user.terakhir_memeriksa ? new Date(user.terakhir_memeriksa).getTime() : null,
  };
}

async function loadUsers() {
  if (demoMode.value !== 'normal') {
    users.value = [];
    total.value = 0;
    summary.value = null;
    error.value = null;
    loading.value = false;
    return;
  }

  loading.value = true;
  error.value = null;

  const query = {
    limit: PAGE_SIZE,
    offset: (page.value - 1) * PAGE_SIZE,
    urut: sort.value,
  };
  if (search.value.trim()) query.q = search.value.trim();

  try {
    const result = await request('/api/admin/users', { query });
    users.value = (result?.data || []).map(normalizeUser);
    total.value = typeof result?.total === 'number' ? result.total : users.value.length;
    summary.value = result?.ringkasan || null;
  } catch (err) {
    users.value = [];
    total.value = 0;
    summary.value = null;
    error.value = err;
  } finally {
    loading.value = false;
  }
}

function refresh() {
  demoMode.value = 'normal';
  loadUsers();
}

const hasFilter = computed(() => Boolean(search.value.trim()));
const visibleUsers = computed(() => (demoMode.value !== 'normal' || error.value ? [] : users.value));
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
  loadUsers();
}

const stats = computed(() => {
  if (error.value || demoMode.value === 'kosong') {
    return { users: '0', documents: '0', checks: '0', average: '—' };
  }

  const totalUsers = summary.value
    ? (Number(summary.value.mahasiswa) || 0) + (Number(summary.value.administrator) || 0)
    : total.value;
  const totalDocuments = summary.value?.total_dokumen ?? users.value.reduce((acc, u) => acc + u.documentCount, 0);
  const totalChecks = summary.value?.total_pemeriksaan ?? users.value.reduce((acc, u) => acc + u.checkCount, 0);
  const avg = summary.value?.rata_rata_skor;

  return {
    users: String(totalUsers || 0),
    documents: String(totalDocuments || 0),
    checks: String(totalChecks || 0),
    average: typeof avg === 'number' ? `${avg}%` : '—',
  };
});

const infoText = computed(() => {
  if (loading.value) return 'Memuat data pengguna…';
  if (error.value) return 'Data pengguna tidak dapat ditampilkan.';
  if (demoMode.value === 'kosong') return 'Data pengguna belum tersedia.';
  if (!total.value && hasFilter.value) return 'Tidak ada pengguna yang cocok dengan pencarian.';
  if (!total.value) return '0 pengguna.';
  const start = (currentPage.value - 1) * PAGE_SIZE + 1;
  const end = start + visibleUsers.value.length - 1;
  return `Menampilkan ${start}–${end} dari ${total.value} pengguna.`;
});

const showEmpty = computed(
  () => !loading.value && !error.value && (demoMode.value === 'kosong' || (total.value === 0 && !hasFilter.value)),
);

const showSearchEmpty = computed(
  () => !loading.value && !error.value && total.value === 0 && hasFilter.value,
);

function openDetail(user) {
  selected.value = user;
  documents.value = [];
  docsError.value = '';
  actionAlert.value = null;
  detailOpen.value = true;

  if (!user.nim) return;

  docsLoading.value = true;
  request('/api/admin/documents', { query: { nim: user.nim, limit: 100, offset: 0 } })
    .then((result) => {
      documents.value = (result?.data || []).map((doc) => ({
        title: doc.judul || 'Tanpa judul',
        createdAt: doc.diunggah_pada || null,
        checked: doc.diperiksa === true,
      }));
    })
    .catch((err) => {
      docsError.value = errorMessage(err);
    })
    .finally(() => {
      docsLoading.value = false;
    });
}

function isAktif(status) {
  return String(status || '').toLowerCase() === 'aktif';
}

function isSelf(user) {
  return Boolean(user && auth.session?.id && user.id === auth.session.id);
}

async function toggleUserStatus(user) {
  if (!user || actionBusy.value || isSelf(user)) return;
  actionBusy.value = true;
  actionAlert.value = null;
  const nextStatus = isAktif(user.status) ? 'Nonaktif' : 'Aktif';
  try {
    const res = await request(`/api/admin/users/${encodeURIComponent(user.id)}/status`, {
      method: 'PATCH',
      body: { status: nextStatus },
    });
    const updatedStatus = res?.user?.status || nextStatus;
    user.status = updatedStatus;
    const target = users.value.find((u) => u.id === user.id);
    if (target) target.status = updatedStatus;
    actionAlert.value = {
      variant: 'success',
      title: 'Status akun diperbarui',
      message: res?.message || `Status akun menjadi ${updatedStatus}.`,
    };
  } catch (err) {
    actionAlert.value = {
      variant: 'danger',
      title: 'Gagal mengubah status',
      message: errorMessage(err),
    };
  } finally {
    actionBusy.value = false;
  }
}

async function toggleUserRole(user) {
  if (!user || actionBusy.value || isSelf(user)) return;
  actionBusy.value = true;
  actionAlert.value = null;
  const nextRole = user.peran === 'Administrator' ? 'Mahasiswa' : 'Administrator';
  try {
    const res = await request(`/api/admin/users/${encodeURIComponent(user.id)}/role`, {
      method: 'PATCH',
      body: { peran: nextRole },
    });
    const updatedRole = res?.user?.peran || nextRole;
    user.peran = updatedRole;
    const target = users.value.find((u) => u.id === user.id);
    if (target) target.peran = updatedRole;
    actionAlert.value = {
      variant: 'success',
      title: 'Peran akun diperbarui',
      message: res?.message || `Peran akun menjadi ${updatedRole}.`,
    };
  } catch (err) {
    actionAlert.value = {
      variant: 'danger',
      title: 'Gagal mengubah peran',
      message: errorMessage(err),
    };
  } finally {
    actionBusy.value = false;
  }
}

async function toggleUserPremium(user) {
  if (!user || actionBusy.value) return;
  actionBusy.value = true;
  actionAlert.value = null;
  const nextPaket = user.isPremium ? 'Gratis' : 'Premium';
  try {
    const res = await updateAdminUserSubscription(user.id, {
      paket: nextPaket,
      durasi_hari: 30,
    });
    const u = res?.user;
    if (u) {
      user.paket = u.paket || nextPaket;
      user.isPremium = Boolean(u.is_premium);
      user.premiumBerakhir = u.premium_berakhir || null;
      const target = users.value.find((item) => item.id === user.id);
      if (target) {
        target.paket = user.paket;
        target.isPremium = user.isPremium;
        target.premiumBerakhir = user.premiumBerakhir;
      }
    }
    actionAlert.value = {
      variant: 'success',
      title: 'Langganan diperbarui',
      message: res?.message || `Paket akun diperbarui menjadi ${nextPaket}.`,
    };
  } catch (err) {
    actionAlert.value = {
      variant: 'danger',
      title: 'Gagal memperbarui langganan',
      message: errorMessage(err),
    };
  } finally {
    actionBusy.value = false;
  }
}

function averageLevel(user) {
  return scoreLevel(Number(user.averageScore) || 0);
}

watch(search, () => {
  page.value = 1;
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadUsers, 350);
});

watch(sort, () => {
  page.value = 1;
  loadUsers();
});

onMounted(loadUsers);
onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
});
</script>

<template>
  <div>
    <PageHeader
      eyebrow="Panel Admin"
      title="Data Pengguna"
      description="Daftar akun mahasiswa dan administrator beserta ringkasan aktivitas pemeriksaan dokumen."
    >
      <template #actions>
        <button type="button" :class="btn('secondary', 'md')" :disabled="loading" @click="refresh">
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
          Muat Ulang
        </button>
      </template>
    </PageHeader>

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label="Total Pengguna" :value="stats.users" hint="Mahasiswa dan administrator terdaftar." :icon="Users" tone="blue" :loading="loading" />
      <StatCard label="Dokumen Diunggah" :value="stats.documents" hint="Dokumen yang tercatat pada pemeriksaan." :icon="FolderOpen" tone="violet" :loading="loading" />
      <StatCard label="Pemeriksaan" :value="stats.checks" hint="Total pemeriksaan yang tercatat." :icon="FileSearch" tone="emerald" :loading="loading" />
      <StatCard label="Rata-rata Skor" :value="stats.average" hint="Rata-rata skor kemiripan pengguna." :icon="BookOpenCheck" tone="amber" :loading="loading" />
    </div>

    <section class="card mt-6 overflow-hidden">
      <div class="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <Users class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">Daftar Pengguna</h2>
            <p class="text-xs text-slate-500">{{ infoText }}</p>
          </div>
        </div>

        <span :class="badge('slate')">Server &middot; /api/admin/users</span>
      </div>

      <div class="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/60 px-4 py-3 lg:flex-row lg:items-center lg:px-5">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input v-model="search" type="search" :class="inputClass(false, 'mt-0 pl-9')" placeholder="Cari nama, NIM, atau email…" />
        </div>
        <select v-model="sort" :class="inputClass(false, 'mt-0 lg:w-52')">
          <option value="nama">Urutkan: Nama (A-Z)</option>
          <option value="nama-desc">Nama (Z-A)</option>
          <option value="dokumen">Dokumen terbanyak</option>
          <option value="pemeriksaan">Pemeriksaan terbanyak</option>
          <option value="terbaru">Terakhir diperiksa</option>
        </select>
        <select v-if="isDev" v-model="demoMode" :class="inputClass(false, 'mt-0 lg:w-44 no-print')" @change="loadUsers">
          <option value="normal">Mode: data normal</option>
          <option value="kosong">Mode: data kosong</option>
          <option value="gagal">Mode: gagal memuat</option>
        </select>
      </div>

      <LoadingState v-if="loading" text="Memuat data pengguna…" />

      <div v-else-if="error || demoMode === 'gagal'" class="p-4 sm:p-5">
        <UiAlert
          variant="danger"
          title="Data pengguna gagal dimuat"
          :message="demoMode === 'gagal' ? 'Alat bantu demo: kegagalan pengambilan data.' : errorMessage(error)"
        >
          <button v-if="demoMode !== 'gagal'" type="button" :class="btn('secondary', 'sm', 'mt-3')" @click="loadUsers">
            <RefreshCw class="h-3.5 w-3.5" />
            Coba Lagi
          </button>
        </UiAlert>
      </div>

      <EmptyState
        v-else-if="showEmpty"
        :icon="Users"
        title="Data pengguna belum tersedia"
        description="Belum ada akun yang dapat ditampilkan pada sistem."
      />

      <EmptyState
        v-else-if="showSearchEmpty"
        :icon="Search"
        title="Tidak ada pengguna yang cocok"
        description="Coba gunakan kata kunci nama, NIM, atau email yang berbeda."
      >
        <button type="button" :class="btn('secondary', 'sm')" @click="search = ''">Reset Pencarian</button>
      </EmptyState>

      <div v-else class="overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead class="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3 font-semibold">Pengguna</th>
              <th class="px-4 py-3 font-semibold">NIM</th>
              <th class="px-4 py-3 font-semibold">Email</th>
              <th class="px-4 py-3 font-semibold">Paket</th>
              <th class="px-4 py-3 font-semibold">Status</th>
              <th class="px-4 py-3 text-center font-semibold">Dokumen</th>
              <th class="px-4 py-3 text-center font-semibold">Pemeriksaan</th>
              <th class="px-4 py-3 font-semibold">Terakhir Diperiksa</th>
              <th class="px-5 py-3 text-right font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="user in visibleUsers" :key="user.id" class="transition hover:bg-slate-50/70">
              <td class="px-5 py-3">
                <div class="flex items-center gap-3">
                  <span class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">
                    {{ initials(user.nama) }}
                  </span>
                  <div class="min-w-0">
                    <p class="truncate font-semibold text-slate-900">{{ user.nama }}</p>
                    <p class="flex items-center gap-1 text-xs text-slate-500">
                      <ShieldCheck class="h-3 w-3" />
                      {{ user.peran }}
                    </p>
                  </div>
                </div>
              </td>
              <td class="px-4 py-3 text-sm text-slate-600">{{ user.nim || '—' }}</td>
              <td class="px-4 py-3 text-sm text-slate-600">{{ user.email }}</td>
              <td class="px-4 py-3">
                <span :class="badge(user.isPremium ? 'amber' : 'slate')">
                  <Crown v-if="user.isPremium" class="h-3 w-3" />
                  {{ user.isPremium ? 'Premium' : 'Gratis' }}
                </span>
              </td>
              <td class="px-4 py-3">
                <span :class="badge(isAktif(user.status) ? 'emerald' : 'rose')">{{ user.status || '—' }}</span>
              </td>
              <td class="px-4 py-3 text-center text-sm font-semibold text-slate-800">{{ user.documentCount }}</td>
              <td class="px-4 py-3 text-center text-sm font-semibold text-slate-800">{{ user.checkCount }}</td>
              <td class="px-4 py-3 text-sm text-slate-600">{{ formatDateTimeShort(user.lastChecked) }}</td>
              <td class="px-5 py-3 text-right">
                <button type="button" :class="btn('subtle', 'sm')" @click="openDetail(user)">Detail</button>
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

    <!-- Detail pengguna -->
    <ModalDialog
      :open="detailOpen"
      :title="selected?.nama || 'Detail Pengguna'"
      :subtitle="selected ? `${selected.peran} · ${selected.email}` : ''"
      size="lg"
      @close="detailOpen = false"
    >
      <template v-if="selected">
        <div class="flex flex-wrap items-center gap-4">
          <span class="grid h-14 w-14 place-items-center rounded-2xl bg-brand-600 text-lg font-bold text-white">
            {{ initials(selected.nama) }}
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-base font-bold text-slate-900">{{ selected.nama }}</p>
            <p class="text-sm text-slate-500">{{ selected.email }}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <span :class="badge('blue')">{{ selected.peran }}</span>
            <span :class="badge(selected.isPremium ? 'amber' : 'slate')">
              <Crown v-if="selected.isPremium" class="h-3 w-3" />
              {{ selected.isPremium ? `Premium s.d. ${formatDateShort(selected.premiumBerakhir)}` : 'Gratis' }}
            </span>
            <span :class="badge(isAktif(selected.status) ? 'emerald' : 'rose')">{{ selected.status || '—' }}</span>
          </div>
        </div>

        <UiAlert
          v-if="actionAlert"
          class="mt-4"
          :variant="actionAlert.variant"
          :title="actionAlert.title"
          :message="actionAlert.message"
          dismissible
          @close="actionAlert = null"
        />

        <div
          v-if="!isSelf(selected)"
          class="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
        >
          <span class="mr-auto text-xs font-semibold text-slate-600">Kelola Akun:</span>
          <button
            type="button"
            :class="btn(isAktif(selected.status) ? 'danger' : 'secondary', 'sm')"
            :disabled="actionBusy"
            @click="toggleUserStatus(selected)"
          >
            {{ isAktif(selected.status) ? 'Nonaktifkan Akun' : 'Aktifkan Akun' }}
          </button>
          <button
            type="button"
            :class="btn('secondary', 'sm')"
            :disabled="actionBusy"
            @click="toggleUserRole(selected)"
          >
            Jadikan {{ selected.peran === 'Administrator' ? 'Mahasiswa' : 'Administrator' }}
          </button>
          <button
            type="button"
            :class="btn(selected.isPremium ? 'danger-soft' : 'subtle', 'sm')"
            :disabled="actionBusy"
            @click="toggleUserPremium(selected)"
          >
            <Crown class="h-3.5 w-3.5" />
            {{ selected.isPremium ? 'Kembalikan ke Gratis' : 'Aktifkan Premium (30 hr)' }}
          </button>
        </div>

        <dl class="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">NIM</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">{{ selected.nim || '—' }}</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Dokumen</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">{{ selected.documentCount }}</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Pemeriksaan</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">{{ selected.checkCount }}</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Rata-rata skor</dt>
            <dd class="mt-1">
              <span v-if="selected.averageScore !== null" :class="badge(averageLevel(selected).key === 'tinggi' ? 'rose' : averageLevel(selected).key === 'sedang' ? 'amber' : 'emerald')">
                {{ Math.round(selected.averageScore) }}%
              </span>
              <span v-else class="text-sm font-bold text-slate-800">—</span>
            </dd>
          </div>
        </dl>

        <div class="mt-3 grid gap-3 text-xs text-slate-500 sm:grid-cols-2">
          <p class="flex items-center gap-1.5">
            <Clock3 class="h-3.5 w-3.5" />
            Terdaftar: {{ formatDateTimeShort(selected.createdAt) }}
          </p>
          <p class="flex items-center gap-1.5">
            <Clock3 class="h-3.5 w-3.5" />
            Terakhir masuk: {{ formatDateTimeShort(selected.lastLogin) }}
          </p>
        </div>

        <div class="mt-6">
          <h3 class="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FolderOpen class="h-4 w-4 text-brand-600" />
            Dokumen Pengguna
          </h3>

          <div v-if="docsLoading" class="mt-3">
            <LoadingState text="Memuat dokumen pengguna…" compact />
          </div>

          <UiAlert v-else-if="docsError" class="mt-3" variant="danger" title="Dokumen gagal dimuat" :message="docsError" />

          <div v-else-if="!documents.length" class="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
            Belum ada dokumen yang diunggah pengguna ini.
          </div>

          <ul v-else class="mt-3 space-y-2">
            <li v-for="doc in documents" :key="`${doc.title}-${doc.createdAt}`" class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5">
              <div class="min-w-0">
                <p class="truncate text-sm font-semibold text-slate-800">{{ doc.title }}</p>
                <p class="text-xs text-slate-500">{{ formatDateTimeShort(doc.createdAt) }}</p>
              </div>
              <span :class="badge(doc.checked ? 'emerald' : 'slate')">
                {{ doc.checked ? 'Sudah diperiksa' : 'Belum diperiksa' }}
              </span>
            </li>
          </ul>
        </div>
      </template>

      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" @click="detailOpen = false">Tutup</button>
        <RouterLink
          :to="{ path: '/admin/dokumen', query: { nim: selected?.nim } }"
          :class="btn('primary', 'sm')"
          @click="detailOpen = false"
        >
          Lihat Dokumen
        </RouterLink>
      </template>
    </ModalDialog>
  </div>
</template>
