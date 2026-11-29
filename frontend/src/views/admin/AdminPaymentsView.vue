<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  CheckCircle2,
  Clock3,
  CreditCard,
  Crown,
  ExternalLink,
  FileImage,
  Loader2,
  ReceiptText,
  RefreshCw,
  Search,
  Wallet,
  XCircle,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import StatCard from '@/components/StatCard.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingState from '@/components/LoadingState.vue';
import UiAlert from '@/components/UiAlert.vue';
import {
  errorMessage,
  fetchAdminPayments,
  fetchProofBlob,
  syncPaymentStatus,
  verifyAdminPayment,
} from '@/lib/api';
import {
  formatDateTimeShort,
  formatRupiah,
  paymentStatusMeta,
} from '@/lib/format';
import { badge, btn, inputClass } from '@/lib/ui';

const items = ref([]);
const total = ref(0);
const summary = ref(null);
const loading = ref(true);
const error = ref(null);

const search = ref('');
const filterStatus = ref('');
const filterMethod = ref('');

const detailOpen = ref(false);
const selected = ref(null);
const adminNote = ref('');
const actionBusy = ref(false);
const actionAlert = ref(null);

const proofUrl = ref('');
const proofType = ref('');
const proofLoading = ref(false);
const proofError = ref('');

let searchTimer = null;

async function loadPayments() {
  loading.value = true;
  error.value = null;

  const query = { limit: 200, offset: 0 };
  if (search.value.trim()) query.q = search.value.trim();
  if (filterStatus.value) query.status = filterStatus.value;
  if (filterMethod.value) query.metode = filterMethod.value;

  try {
    const res = await fetchAdminPayments(query);
    items.value = res?.data || [];
    total.value = typeof res?.total === 'number' ? res.total : items.value.length;
    summary.value = res?.ringkasan || null;
  } catch (err) {
    items.value = [];
    total.value = 0;
    summary.value = null;
    error.value = err;
  } finally {
    loading.value = false;
  }
}

const stats = computed(() => {
  const r = summary.value || {};
  return {
    revenue: formatRupiah(r.total_pendapatan || 0),
    waiting: String(r.menunggu_verifikasi || 0),
    paid: String(r.lunas || 0),
    premiumUsers: String(r.pengguna_premium || 0),
  };
});

function revokeProofUrl() {
  if (proofUrl.value) {
    window.URL.revokeObjectURL(proofUrl.value);
    proofUrl.value = '';
  }
}

async function openDetail(tx) {
  revokeProofUrl();
  selected.value = tx;
  adminNote.value = tx.catatan_admin || '';
  actionAlert.value = null;
  proofType.value = '';
  proofError.value = '';
  detailOpen.value = true;

  if (tx.bukti) {
    proofLoading.value = true;
    try {
      const { url, contentType } = await fetchProofBlob(tx.id);
      proofUrl.value = url;
      proofType.value = contentType;
    } catch (err) {
      proofError.value = errorMessage(err);
    } finally {
      proofLoading.value = false;
    }
  }
}

function closeDetail() {
  detailOpen.value = false;
  revokeProofUrl();
}

async function submitVerify(aksi) {
  if (!selected.value || actionBusy.value) return;
  actionBusy.value = true;
  actionAlert.value = null;

  try {
    const res = await verifyAdminPayment(selected.value.id, {
      aksi,
      catatan: adminNote.value.trim(),
    });
    if (res?.transaction) selected.value = res.transaction;
    actionAlert.value = {
      variant: aksi === 'approve' ? 'success' : 'warning',
      title: aksi === 'approve' ? 'Pembayaran disetujui' : 'Pembayaran ditolak',
      message: res?.message || 'Status transaksi berhasil diperbarui.',
    };
    await loadPayments();
  } catch (err) {
    actionAlert.value = {
      variant: 'danger',
      title: 'Gagal memproses verifikasi',
      message: errorMessage(err),
    };
  } finally {
    actionBusy.value = false;
  }
}

async function syncSelectedMidtrans() {
  if (!selected.value || actionBusy.value) return;
  actionBusy.value = true;
  actionAlert.value = null;
  try {
    const res = await syncPaymentStatus(selected.value.id);
    if (res?.transaction) selected.value = res.transaction;
    actionAlert.value = {
      variant: res?.transaction?.status === 'paid' ? 'success' : 'info',
      title: 'Status Midtrans diperbarui',
      message: res?.message || 'Status disinkronkan dengan Midtrans.',
    };
    await loadPayments();
  } catch (err) {
    actionAlert.value = {
      variant: 'danger',
      title: 'Gagal menyinkronkan Midtrans',
      message: errorMessage(err),
    };
  } finally {
    actionBusy.value = false;
  }
}

watch(search, () => {
  if (searchTimer) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadPayments, 350);
});
watch([filterStatus, filterMethod], loadPayments);

onMounted(loadPayments);
onBeforeUnmount(() => {
  if (searchTimer) window.clearTimeout(searchTimer);
  revokeProofUrl();
});
</script>

<template>
  <div>
    <PageHeader
      eyebrow="Panel Admin"
      title="Pembayaran & Langganan Premium"
      description="Pantau transaksi Midtrans, verifikasi bukti Transfer Manual, dan kelola status langganan pengguna."
    >
      <template #actions>
        <button type="button" :class="btn('secondary', 'md')" :disabled="loading" @click="loadPayments">
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
          Muat Ulang
        </button>
      </template>
    </PageHeader>

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Total Pendapatan"
        :value="stats.revenue"
        hint="Akumulasi seluruh transaksi berstatus Lunas."
        :icon="Wallet"
        tone="emerald"
        :loading="loading"
      />
      <StatCard
        label="Menunggu Verifikasi"
        :value="stats.waiting"
        hint="Transfer manual yang siap diperiksa Admin."
        :icon="Clock3"
        tone="amber"
        :loading="loading"
      />
      <StatCard
        label="Transaksi Lunas"
        :value="stats.paid"
        hint="Pembayaran terkonfirmasi (Midtrans & Manual)."
        :icon="CheckCircle2"
        tone="blue"
        :loading="loading"
      />
      <StatCard
        label="Pengguna Premium"
        :value="stats.premiumUsers"
        hint="Akun dengan paket Premium aktif saat ini."
        :icon="Crown"
        tone="violet"
        :loading="loading"
      />
    </div>

    <section class="card mt-6 overflow-hidden">
      <div class="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <CreditCard class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">Daftar Transaksi Pembayaran</h2>
            <p class="text-xs text-slate-500">Menampilkan {{ items.length }} dari {{ total }} transaksi.</p>
          </div>
        </div>
        <span :class="badge('slate')">Server &middot; /api/admin/payments</span>
      </div>

      <div class="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/60 px-4 py-3 lg:flex-row lg:items-center lg:px-5">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="search"
            type="search"
            :class="inputClass(false, 'mt-0 pl-9')"
            placeholder="Cari nomor invoice, nama, NIM, atau email…"
          />
        </div>
        <select v-model="filterStatus" :class="inputClass(false, 'mt-0 lg:w-52')">
          <option value="">Semua status</option>
          <option value="waiting_verification">Menunggu Verifikasi</option>
          <option value="pending">Menunggu Bayar</option>
          <option value="paid">Lunas</option>
          <option value="rejected">Ditolak</option>
          <option value="expired">Kedaluwarsa</option>
          <option value="cancelled">Dibatalkan</option>
        </select>
        <select v-model="filterMethod" :class="inputClass(false, 'mt-0 lg:w-44')">
          <option value="">Semua metode</option>
          <option value="manual">Transfer Manual</option>
          <option value="midtrans">Midtrans</option>
        </select>
      </div>

      <LoadingState v-if="loading" text="Memuat data pembayaran…" />

      <div v-else-if="error" class="p-4 sm:p-5">
        <UiAlert variant="danger" title="Data pembayaran gagal dimuat" :message="errorMessage(error)">
          <button type="button" :class="btn('secondary', 'sm', 'mt-3')" @click="loadPayments">
            <RefreshCw class="h-3.5 w-3.5" />
            Coba Lagi
          </button>
        </UiAlert>
      </div>

      <EmptyState
        v-else-if="!items.length"
        :icon="ReceiptText"
        title="Belum ada transaksi"
        description="Transaksi pembelian paket Premium dari mahasiswa akan muncul di sini."
      />

      <div v-else class="overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead class="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-5 py-3 font-semibold">Invoice</th>
              <th class="px-4 py-3 font-semibold">Pengguna</th>
              <th class="px-4 py-3 font-semibold">Paket</th>
              <th class="px-4 py-3 font-semibold">Metode</th>
              <th class="px-4 py-3 font-semibold">Nominal</th>
              <th class="px-4 py-3 font-semibold">Status</th>
              <th class="px-4 py-3 font-semibold">Waktu</th>
              <th class="px-5 py-3 text-right font-semibold">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            <tr v-for="tx in items" :key="tx.id" class="hover:bg-slate-50/70">
              <td class="px-5 py-3">
                <p class="font-mono text-xs font-bold text-slate-800">{{ tx.id }}</p>
                <span v-if="tx.bukti" class="mt-0.5 inline-flex items-center gap-1 text-[11px] text-brand-600">
                  <FileImage class="h-3 w-3" />
                  Ada bukti bayar
                </span>
              </td>
              <td class="px-4 py-3">
                <p class="font-semibold text-slate-900">{{ tx.user_nama || '—' }}</p>
                <p class="text-xs text-slate-500">{{ tx.user_email || '—' }}</p>
              </td>
              <td class="px-4 py-3">
                <p class="font-semibold text-slate-800">{{ tx.paket_nama }}</p>
                <p class="text-xs text-slate-500">{{ tx.durasi_hari }} hari</p>
              </td>
              <td class="px-4 py-3">
                <span :class="badge(tx.metode === 'midtrans' ? 'violet' : 'slate')">
                  {{ tx.metode === 'midtrans' ? 'Midtrans' : 'Manual' }}
                </span>
              </td>
              <td class="px-4 py-3 font-semibold text-slate-900">{{ formatRupiah(tx.nominal) }}</td>
              <td class="px-4 py-3">
                <span :class="badge(paymentStatusMeta(tx.status).tone)">
                  {{ paymentStatusMeta(tx.status).label }}
                </span>
              </td>
              <td class="px-4 py-3 text-xs text-slate-500">{{ formatDateTimeShort(tx.created_at) }}</td>
              <td class="px-5 py-3 text-right">
                <button
                  type="button"
                  :class="btn(tx.status === 'waiting_verification' ? 'primary' : 'subtle', 'sm')"
                  @click="openDetail(tx)"
                >
                  {{ tx.status === 'waiting_verification' ? 'Verifikasi' : 'Detail' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Modal Detail & Verifikasi Pembayaran -->
    <ModalDialog
      :open="detailOpen"
      :title="`Transaksi ${selected?.id || ''}`"
      :subtitle="selected ? `${selected.user_nama || ''} · ${selected.user_email || ''}` : ''"
      size="lg"
      @close="closeDetail"
    >
      <template v-if="selected">
        <UiAlert
          v-if="actionAlert"
          class="mb-4"
          :variant="actionAlert.variant"
          :title="actionAlert.title"
          :message="actionAlert.message"
          dismissible
          @close="actionAlert = null"
        />

        <dl class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Paket</dt>
            <dd class="mt-1 text-sm font-bold text-slate-800">{{ selected.paket_nama }} ({{ selected.durasi_hari }} hr)</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Nominal</dt>
            <dd class="mt-1 text-sm font-bold text-brand-700">{{ formatRupiah(selected.nominal) }}</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Status</dt>
            <dd class="mt-1">
              <span :class="badge(paymentStatusMeta(selected.status).tone)">
                {{ paymentStatusMeta(selected.status).label }}
              </span>
            </dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Metode</dt>
            <dd class="mt-1 text-sm font-semibold text-slate-800">
              {{ selected.metode === 'midtrans' ? 'Midtrans' : 'Transfer Manual' }}
              <span v-if="selected.midtrans_type" class="text-xs text-slate-500">({{ selected.midtrans_type }})</span>
            </dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Dibuat</dt>
            <dd class="mt-1 text-xs font-semibold text-slate-700">{{ formatDateTimeShort(selected.created_at) }}</dd>
          </div>
          <div class="rounded-xl bg-slate-50 p-3">
            <dt class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Diverifikasi / Dibayar</dt>
            <dd class="mt-1 text-xs font-semibold text-slate-700">
              {{ selected.dibayar_pada ? formatDateTimeShort(selected.dibayar_pada) : '—' }}
            </dd>
          </div>
        </dl>

        <div v-if="selected.catatan_pengguna" class="mt-4 rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
          <p class="font-bold text-slate-700">Catatan Pengguna:</p>
          <p class="mt-1 text-slate-600">{{ selected.catatan_pengguna }}</p>
        </div>

        <!-- Pratinjau Bukti Transfer -->
        <div v-if="selected.bukti" class="mt-5">
          <h3 class="mb-2 flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileImage class="h-4 w-4 text-brand-600" />
            Bukti Pembayaran ({{ selected.bukti.nama_asli }})
          </h3>
          <LoadingState v-if="proofLoading" text="Memuat bukti pembayaran…" compact />
          <UiAlert v-else-if="proofError" variant="danger" title="Bukti gagal dimuat" :message="proofError" />
          <div v-else-if="proofUrl" class="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-center">
            <template v-if="proofType.includes('pdf')">
              <p class="text-sm text-slate-600">Berkas bukti berupa PDF.</p>
              <a
                :href="proofUrl"
                target="_blank"
                rel="noopener noreferrer"
                :class="btn('primary', 'sm', 'mt-2')"
              >
                <ExternalLink class="h-4 w-4" />
                Buka PDF
              </a>
            </template>
            <img
              v-else
              :src="proofUrl"
              alt="Bukti pembayaran"
              class="mx-auto max-h-80 rounded-xl object-contain"
            />
          </div>
        </div>

        <!-- Panel Aksi Verifikasi Admin -->
        <div
          v-if="selected.status !== 'paid'"
          class="mt-5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
        >
          <label for="admin-note" class="field-label">Catatan Administrator (opsional)</label>
          <input
            id="admin-note"
            v-model="adminNote"
            type="text"
            maxlength="300"
            :class="inputClass(false)"
            placeholder="Mis. Transfer BCA terverifikasi / Nominal tidak sesuai"
          />

          <div class="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              :class="btn('primary', 'sm')"
              :disabled="actionBusy"
              @click="submitVerify('approve')"
            >
              <Loader2 v-if="actionBusy" class="h-4 w-4 animate-spin" />
              <CheckCircle2 v-else class="h-4 w-4" />
              Setujui &amp; Aktifkan Premium
            </button>
            <button
              type="button"
              :class="btn('danger', 'sm')"
              :disabled="actionBusy"
              @click="submitVerify('reject')"
            >
              <XCircle class="h-4 w-4" />
              Tolak Pembayaran
            </button>
            <button
              v-if="selected.metode === 'midtrans'"
              type="button"
              :class="btn('secondary', 'sm')"
              :disabled="actionBusy"
              @click="syncSelectedMidtrans"
            >
              <RefreshCw class="h-4 w-4" />
              Sinkron Midtrans
            </button>
          </div>
        </div>
      </template>

      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" @click="closeDetail">Tutup</button>
      </template>
    </ModalDialog>
  </div>
</template>
