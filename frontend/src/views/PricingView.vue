<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Crown,
  ExternalLink,
  FileImage,
  Loader2,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import UiAlert from '@/components/UiAlert.vue';
import LoadingState from '@/components/LoadingState.vue';
import EmptyState from '@/components/EmptyState.vue';
import {
  cancelPayment,
  createCheckout,
  errorMessage,
  fetchPaymentHistory,
  fetchPlans,
  fetchProofBlob,
  fetchSubscription,
  syncPaymentStatus,
  uploadPaymentProof,
} from '@/lib/api';
import {
  formatDateShort,
  formatDateTimeShort,
  formatRupiah,
  paymentStatusMeta,
} from '@/lib/format';
import { isAuthenticated, syncSessionUser } from '@/stores/auth';
import { badge, btn, inputClass } from '@/lib/ui';

const router = useRouter();

const loading = ref(true);
const plans = ref([]);
const paymentConfig = ref(null);
const subscription = ref(null);
const transactions = ref([]);
const isVercel = ref(false);
const storagePersistent = ref(true);
const currentUserId = ref('');
const pageAlert = ref(null);

function txCacheKey(userId) {
  return `ipplVercelMidtransTx:${String(userId || 'anon')}`;
}

function readCachedMidtransTx(userId) {
  if (!userId) return [];
  try {
    const raw = window.sessionStorage.getItem(txCacheKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.id) : [];
  } catch {
    return [];
  }
}

function writeCachedMidtransTx(userId, items) {
  if (!userId) return;
  try {
    window.sessionStorage.setItem(txCacheKey(userId), JSON.stringify(items.slice(0, 10)));
  } catch {
    /* abaikan jika sessionStorage tidak tersedia */
  }
}

function rememberMidtransTx(userId, tx, txProof = null) {
  if (!userId || !tx || !tx.id) return;
  const list = readCachedMidtransTx(userId);
  const existing = list.find((item) => item.id === tx.id);
  const merged = {
    ...(existing || {}),
    ...tx,
    tx_proof: txProof || tx.tx_proof || existing?.tx_proof || null,
  };
  const next = [merged, ...list.filter((item) => item.id !== tx.id)];
  writeCachedMidtransTx(userId, next);
}

function findProofForTx(tx) {
  if (!tx?.id) return null;
  if (tx.tx_proof) return tx.tx_proof;
  const cached = readCachedMidtransTx(currentUserId.value).find((item) => item.id === tx.id);
  return cached?.tx_proof || null;
}

function mergeServerAndCachedTransactions(serverList, userId, vercelMode) {
  const cached = readCachedMidtransTx(userId);
  const proofById = new Map(cached.map((item) => [item.id, item.tx_proof || null]));
  const result = (Array.isArray(serverList) ? serverList : []).map((tx) => ({
    ...tx,
    tx_proof: tx.tx_proof || proofById.get(tx.id) || null,
  }));

  if (!vercelMode || !cached.length) return result;

  const existingIds = new Set(result.map((tx) => tx.id));
  cached.forEach((item) => {
    if (!existingIds.has(item.id)) {
      result.push(item);
    }
  });
  result.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return result;
}

// Modal checkout & instruksi
const checkoutOpen = ref(false);
const selectedPlan = ref(null);
const selectedMethod = ref('manual');
const checkoutBusy = ref(false);
const activeTx = ref(null);
const modalAlert = ref(null);

// Unggah bukti transfer manual
const proofFile = ref(null);
const proofNote = ref('');
const proofUploading = ref(false);
const copiedField = ref('');

// Pratinjau bukti
const proofPreviewOpen = ref(false);
const proofPreviewUrl = ref('');
const proofPreviewType = ref('');
const proofPreviewTx = ref(null);
const proofPreviewLoading = ref(false);

const syncingId = ref('');
const cancellingId = ref('');

let snapScriptPromise = null;

const quotaPercent = computed(() => {
  if (!subscription.value || subscription.value.unlimited || !subscription.value.kuota_bulanan) {
    return 0;
  }
  return Math.min(
    Math.round((subscription.value.terpakai_bulan_ini / subscription.value.kuota_bulanan) * 100),
    100,
  );
});

const maxPremiumMb = computed(() => {
  const fromSub = Number(subscription.value?.premium_maks_ukuran_mb);
  if (fromSub >= 1) return fromSub;
  const premPlan = plans.value.find((p) => p.kode !== 'free' && Number(p.maks_ukuran_mb) >= 1);
  if (premPlan) return Number(premPlan.maks_ukuran_mb);
  return 100;
});

const pageDescription = computed(() => (
  `Pemeriksaan tanpa batas dan dukungan dokumen hingga ${maxPremiumMb.value} MB. `
  + 'Bayar otomatis lewat Midtrans atau Transfer Manual dengan verifikasi Admin.'
));

async function loadData() {
  loading.value = true;
  pageAlert.value = null;

  try {
    if (isAuthenticated.value) {
      const [subRes, histRes] = await Promise.all([
        fetchSubscription(),
        fetchPaymentHistory(),
      ]);
      subscription.value = subRes?.subscription || null;
      plans.value = subRes?.plans || [];
      paymentConfig.value = subRes?.payment_config || null;
      isVercel.value = Boolean(subRes?.is_vercel);
      storagePersistent.value = subRes?.storage_persistent !== false;
      if (subRes?.user?.id) currentUserId.value = subRes.user.id;
      transactions.value = mergeServerAndCachedTransactions(
        histRes?.data || [],
        currentUserId.value,
        isVercel.value && !storagePersistent.value,
      );
      if (subRes?.user) syncSessionUser(subRes.user);
    } else {
      const planRes = await fetchPlans();
      plans.value = planRes?.plans || [];
      paymentConfig.value = planRes?.payment_config || null;
      isVercel.value = Boolean(planRes?.is_vercel);
      storagePersistent.value = planRes?.storage_persistent !== false;
      subscription.value = null;
      transactions.value = [];
    }

    if (paymentConfig.value?.midtrans_aktif) {
      selectedMethod.value = 'midtrans';
    } else {
      selectedMethod.value = 'manual';
    }
  } catch (err) {
    pageAlert.value = {
      variant: 'danger',
      title: 'Gagal memuat informasi paket',
      message: errorMessage(err),
    };
  } finally {
    loading.value = false;
  }
}

function openCheckout(plan) {
  if (!isAuthenticated.value) {
    router.push({ path: '/login', query: { redirect: '/langganan' } });
    return;
  }
  selectedPlan.value = plan;
  activeTx.value = null;
  proofFile.value = null;
  proofNote.value = '';
  modalAlert.value = null;
  selectedMethod.value = paymentConfig.value?.midtrans_aktif ? 'midtrans' : 'manual';
  checkoutOpen.value = true;
}

function openTransactionDetail(tx) {
  activeTx.value = tx;
  selectedPlan.value = plans.value.find((p) => p.kode === tx.paket_kode) || null;
  selectedMethod.value = tx.metode;
  proofFile.value = null;
  proofNote.value = tx.catatan_pengguna || '';
  modalAlert.value = null;
  checkoutOpen.value = true;
}

function loadMidtransSnapScript(scriptUrl, clientKey) {
  if (typeof window === 'undefined') return Promise.reject(new Error('Browser tidak tersedia.'));
  if (window.snap && typeof window.snap.pay === 'function') return Promise.resolve(window.snap);
  if (snapScriptPromise) return snapScriptPromise;

  snapScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = scriptUrl;
    script.setAttribute('data-client-key', clientKey);
    script.async = true;
    script.onload = () => {
      if (window.snap && typeof window.snap.pay === 'function') resolve(window.snap);
      else reject(new Error('Skrip Midtrans Snap gagal diinisialisasi.'));
    };
    script.onerror = () => {
      snapScriptPromise = null;
      reject(new Error('Gagal memuat skrip pembayaran Midtrans Snap. Periksa koneksi internetmu.'));
    };
    document.head.appendChild(script);
  });
  return snapScriptPromise;
}

async function launchMidtransPopup(tx) {
  if (!tx?.snap_token) {
    if (tx?.payment_url) {
      window.open(tx.payment_url, '_blank', 'noopener,noreferrer');
      return;
    }
    modalAlert.value = {
      variant: 'danger',
      title: 'Token Midtrans tidak tersedia',
      message: 'Buat ulang transaksi atau gunakan Transfer Manual.',
    };
    return;
  }

  try {
    const cfg = paymentConfig.value;
    const snap = await loadMidtransSnapScript(cfg.midtrans_snap_script_url, cfg.midtrans_client_key);
    snap.pay(tx.snap_token, {
      onSuccess: async () => {
        await handleSyncMidtrans(tx);
      },
      onPending: async () => {
        modalAlert.value = {
          variant: 'info',
          title: 'Menunggu penyelesaian pembayaran',
          message: 'Selesaikan pembayaran sesuai instruksi Midtrans, lalu klik "Cek Status Pembayaran".',
        };
        await loadData();
      },
      onError: () => {
        modalAlert.value = {
          variant: 'danger',
          title: 'Pembayaran Midtrans gagal',
          message: 'Silakan coba lagi atau gunakan metode Transfer Manual.',
        };
      },
      onClose: () => {
        modalAlert.value = {
          variant: 'warning',
          title: 'Jendela pembayaran ditutup',
          message: 'Kamu dapat melanjutkan pembayaran kapan saja dari Riwayat Transaksi atau klik "Cek Status".',
        };
      },
    });
  } catch (err) {
    if (tx.payment_url) {
      window.open(tx.payment_url, '_blank', 'noopener,noreferrer');
      modalAlert.value = {
        variant: 'info',
        title: 'Halaman Midtrans dibuka di tab baru',
        message: 'Setelah selesai membayar, kembali ke halaman ini dan klik "Cek Status Pembayaran".',
      };
    } else {
      modalAlert.value = {
        variant: 'danger',
        title: 'Tidak dapat membuka popup Midtrans',
        message: errorMessage(err),
      };
    }
  }
}

async function submitCheckout() {
  if (!selectedPlan.value || checkoutBusy.value) return;
  checkoutBusy.value = true;
  modalAlert.value = null;

  try {
    const res = await createCheckout({
      paket_kode: selectedPlan.value.kode,
      metode: selectedMethod.value,
    });
    const txProof = res?.tx_proof || res?.transaction?.tx_proof || null;
    activeTx.value = res?.transaction ? { ...res.transaction, tx_proof: txProof } : null;
    if (activeTx.value?.metode === 'midtrans' && isVercel.value && !storagePersistent.value) {
      rememberMidtransTx(currentUserId.value || activeTx.value.user_id, activeTx.value, txProof);
    }
    if (res?.payment_config) paymentConfig.value = res.payment_config;
    await loadData();

    if (activeTx.value?.metode === 'midtrans') {
      await launchMidtransPopup(activeTx.value);
    } else {
      modalAlert.value = {
        variant: 'success',
        title: 'Invoice berhasil dibuat',
        message: 'Lakukan transfer sesuai nominal di bawah, lalu unggah bukti pembayarannya.',
      };
    }
  } catch (err) {
    modalAlert.value = {
      variant: 'danger',
      title: 'Gagal membuat transaksi',
      message: errorMessage(err),
    };
  } finally {
    checkoutBusy.value = false;
  }
}

function onSelectProofFile(event) {
  proofFile.value = event.target.files?.[0] || null;
  modalAlert.value = null;
}

async function submitProof() {
  if (!activeTx.value || !proofFile.value || proofUploading.value) return;
  proofUploading.value = true;
  modalAlert.value = null;

  try {
    const fd = new FormData();
    fd.append('file', proofFile.value, proofFile.value.name);
    if (proofNote.value.trim()) fd.append('catatan', proofNote.value.trim());

    const res = await uploadPaymentProof(activeTx.value.id, fd);
    activeTx.value = res?.transaction || activeTx.value;
    proofFile.value = null;
    modalAlert.value = {
      variant: 'success',
      title: 'Bukti pembayaran terkirim',
      message: res?.message || 'Admin akan memverifikasi pembayaranmu secepatnya.',
    };
    await loadData();
  } catch (err) {
    modalAlert.value = {
      variant: 'danger',
      title: 'Gagal mengunggah bukti',
      message: errorMessage(err),
    };
  } finally {
    proofUploading.value = false;
  }
}

async function handleSyncMidtrans(tx) {
  if (!tx || syncingId.value) return;
  syncingId.value = tx.id;
  modalAlert.value = null;

  try {
    const txProof = findProofForTx(tx);
    const res = await syncPaymentStatus(tx.id, txProof);
    if (res?.user) syncSessionUser(res.user);
    if (res?.transaction) {
      if (isVercel.value && !storagePersistent.value) {
        rememberMidtransTx(currentUserId.value || res.transaction.user_id, res.transaction, txProof);
      }
      if (activeTx.value?.id === tx.id) {
        activeTx.value = { ...res.transaction, tx_proof: txProof };
      }
    }
    const isPaid = res?.transaction?.status === 'paid';
    const alertObj = {
      variant: isPaid ? 'success' : 'info',
      title: isPaid ? 'Pembayaran berhasil!' : 'Status pembayaran diperbarui',
      message: res?.message || 'Status transaksi telah disinkronkan dengan Midtrans.',
    };
    if (checkoutOpen.value) modalAlert.value = alertObj;
    else pageAlert.value = alertObj;
    await loadData();
  } catch (err) {
    const alertObj = {
      variant: 'danger',
      title: 'Gagal mengecek status Midtrans',
      message: errorMessage(err),
    };
    if (checkoutOpen.value) modalAlert.value = alertObj;
    else pageAlert.value = alertObj;
  } finally {
    syncingId.value = '';
  }
}

async function handleCancel(tx) {
  if (!tx || cancellingId.value) return;
  cancellingId.value = tx.id;
  try {
    await cancelPayment(tx.id);
    if (activeTx.value?.id === tx.id) {
      checkoutOpen.value = false;
      activeTx.value = null;
    }
    pageAlert.value = {
      variant: 'info',
      title: 'Transaksi dibatalkan',
      message: `Invoice ${tx.id} telah dibatalkan.`,
    };
    await loadData();
  } catch (err) {
    pageAlert.value = {
      variant: 'danger',
      title: 'Gagal membatalkan transaksi',
      message: errorMessage(err),
    };
  } finally {
    cancellingId.value = '';
  }
}

async function copyText(key, text) {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    copiedField.value = key;
    window.setTimeout(() => {
      if (copiedField.value === key) copiedField.value = '';
    }, 2000);
  } catch {
    /* abaikan */
  }
}

function revokePreview() {
  if (proofPreviewUrl.value) {
    window.URL.revokeObjectURL(proofPreviewUrl.value);
    proofPreviewUrl.value = '';
  }
}

async function openProofPreview(tx) {
  revokePreview();
  proofPreviewTx.value = tx;
  proofPreviewType.value = '';
  proofPreviewOpen.value = true;
  proofPreviewLoading.value = true;
  try {
    const { url, contentType } = await fetchProofBlob(tx.id);
    proofPreviewUrl.value = url;
    proofPreviewType.value = contentType;
  } catch (err) {
    proofPreviewOpen.value = false;
    pageAlert.value = {
      variant: 'danger',
      title: 'Bukti tidak dapat dibuka',
      message: errorMessage(err),
    };
  } finally {
    proofPreviewLoading.value = false;
  }
}

function closeProofPreview() {
  proofPreviewOpen.value = false;
  revokePreview();
}

onMounted(loadData);
onBeforeUnmount(revokePreview);
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
    <PageHeader
      eyebrow="Langganan & Pembayaran"
      title="Paket Premium Deteksi Plagiarisme"
      :description="pageDescription"
    >
      <template #actions>
        <button
          v-if="isAuthenticated"
          type="button"
          :class="btn('secondary', 'md')"
          :disabled="loading"
          @click="loadData"
        >
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
          Muat Ulang
        </button>
      </template>
    </PageHeader>

    <UiAlert
      v-if="pageAlert"
      class="mb-6"
      :variant="pageAlert.variant"
      :title="pageAlert.title"
      :message="pageAlert.message"
      dismissible
      @close="pageAlert = null"
    />

    <div v-if="loading" class="card">
      <LoadingState text="Memuat paket langganan…" />
    </div>

    <template v-else>
      <!-- Status langganan saat ini -->
      <section
        v-if="isAuthenticated && subscription"
        class="card mb-8 overflow-hidden"
        :class="subscription.is_premium ? 'border-amber-200 bg-gradient-to-r from-amber-50/70 via-white to-brand-50/50' : ''"
      >
        <div class="grid gap-6 p-5 sm:p-6 lg:grid-cols-12 lg:items-center">
          <div class="lg:col-span-5">
            <div class="flex items-center gap-3">
              <span
                class="grid h-12 w-12 shrink-0 place-items-center rounded-2xl"
                :class="subscription.is_premium ? 'bg-amber-500 text-white' : 'bg-brand-50 text-brand-600'"
              >
                <Crown class="h-6 w-6" />
              </span>
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-base font-bold text-slate-900">
                    Paket {{ subscription.paket }}
                  </h2>
                  <span :class="badge(subscription.is_premium ? 'amber' : 'slate')">
                    {{ subscription.is_premium ? `Aktif · ${subscription.sisa_hari} hari lagi` : 'Gratis' }}
                  </span>
                </div>
                <p class="mt-0.5 text-xs text-slate-500">
                  <template v-if="subscription.is_premium">
                    Berlaku hingga <strong class="text-slate-700">{{ formatDateShort(subscription.premium_berakhir) }}</strong>.
                  </template>
                  <template v-else-if="subscription.is_admin">
                    Akun Administrator memiliki akses penuh tanpa batas kuota.
                  </template>
                  <template v-else>
                    Periode kuota bulanan: <strong class="text-slate-700">{{ subscription.periode_bulan }}</strong>.
                  </template>
                </p>
              </div>
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2 lg:col-span-7">
            <div class="rounded-2xl border border-slate-200/80 bg-white/90 p-4">
              <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Kuota Pemeriksaan Bulan Ini
              </p>
              <template v-if="subscription.unlimited">
                <p class="mt-1 flex items-center gap-1.5 text-lg font-bold text-emerald-700">
                  <Sparkles class="h-4 w-4" />
                  Tanpa Batas
                </p>
                <p class="mt-0.5 text-xs text-slate-500">
                  Sudah memeriksa {{ subscription.terpakai_bulan_ini }} dokumen bulan ini.
                </p>
              </template>
              <template v-else>
                <p class="mt-1 text-lg font-bold text-slate-900">
                  {{ subscription.terpakai_bulan_ini }} / {{ subscription.kuota_bulanan }} dokumen
                </p>
                <div class="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                  <div
                    class="h-full rounded-full transition-all"
                    :class="subscription.kuota_habis ? 'bg-rose-500' : 'bg-brand-600'"
                    :style="{ width: `${quotaPercent}%` }"
                  ></div>
                </div>
                <p class="mt-1.5 text-xs" :class="subscription.kuota_habis ? 'font-semibold text-rose-600' : 'text-slate-500'">
                  {{ subscription.kuota_habis ? 'Kuota gratis bulan ini habis — upgrade ke Premium.' : `Tersisa ${subscription.sisa_kuota} pemeriksaan lagi.` }}
                </p>
              </template>
            </div>

            <div class="rounded-2xl border border-slate-200/80 bg-white/90 p-4">
              <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Batas Ukuran Berkas
              </p>
              <p class="mt-1 text-lg font-bold text-slate-900">
                Maksimal {{ subscription.maks_ukuran_mb }} MB
              </p>
              <p class="mt-1 text-xs text-slate-500">
                {{ subscription.is_premium || subscription.is_admin
                  ? 'Batas maksimum aktif untuk akunmu saat ini.'
                  : maxPremiumMb > subscription.maks_ukuran_mb
                    ? `Upgrade ke Premium untuk batas hingga ${maxPremiumMb} MB.`
                    : 'Upgrade ke Premium untuk pemeriksaan tanpa batas setiap bulan.' }}
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- Kartu Pilihan Paket -->
      <section class="grid gap-6 lg:grid-cols-3">
        <article
          v-for="plan in plans"
          :key="plan.kode"
          class="card relative flex flex-col p-6 transition"
          :class="plan.unggulan ? 'border-brand-500 ring-2 ring-brand-500/20 shadow-lg' : ''"
        >
          <span
            v-if="plan.unggulan"
            class="absolute -top-3 right-5 inline-flex items-center gap-1 rounded-full bg-brand-600 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white shadow"
          >
            <Sparkles class="h-3 w-3" />
            Paling Populer
          </span>

          <div class="flex items-center justify-between gap-2">
            <h3 class="text-lg font-bold text-slate-900">{{ plan.nama }}</h3>
            <span v-if="plan.kode === 'premium_semester'" :class="badge('emerald')">Hemat 33%</span>
          </div>
          <p class="mt-1.5 text-sm text-slate-500">{{ plan.deskripsi }}</p>

          <div class="mt-5 border-y border-slate-100 py-4">
            <p class="text-3xl font-extrabold tracking-tight text-slate-900">
              {{ plan.harga === 0 ? 'Rp0' : formatRupiah(plan.harga) }}
            </p>
            <p class="mt-1 text-xs text-slate-500">
              {{ plan.durasi_hari > 0 ? `Aktif selama ${plan.durasi_hari} hari` : 'Selamanya tanpa biaya' }}
            </p>
          </div>

          <ul class="mt-5 flex-1 space-y-2.5 text-sm text-slate-600">
            <li v-for="(item, idx) in plan.fitur" :key="idx" class="flex items-start gap-2.5">
              <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <span>{{ item }}</span>
            </li>
          </ul>

          <div class="mt-6">
            <template v-if="plan.harga === 0">
              <RouterLink
                to="/upload"
                :class="btn('secondary', 'md', 'w-full')"
              >
                {{ subscription && !subscription.is_premium ? 'Paket Aktif Saat Ini' : 'Mulai Unggah Dokumen' }}
              </RouterLink>
            </template>
            <template v-else>
              <button
                type="button"
                :class="btn(plan.unggulan ? 'primary' : 'subtle', 'md', 'w-full')"
                @click="openCheckout(plan)"
              >
                <Crown class="h-4 w-4" />
                {{ subscription?.is_premium ? `Perpanjang ${plan.nama}` : `Pilih ${plan.nama}` }}
              </button>
            </template>
          </div>
        </article>
      </section>

      <!-- Info metode pembayaran -->
      <section class="mt-8 grid gap-4 md:grid-cols-2">
        <div class="card flex items-start gap-3.5 p-5">
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <CreditCard class="h-5 w-5" />
          </span>
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-sm font-bold text-slate-900">Midtrans (Otomatis)</h3>
              <span :class="badge(paymentConfig?.midtrans_aktif ? 'emerald' : 'slate')">
                {{ paymentConfig?.midtrans_aktif
                  ? (paymentConfig.midtrans_is_production ? 'Aktif · Production' : 'Aktif · Sandbox')
                  : 'Belum dikonfigurasi' }}
              </span>
            </div>
            <p class="mt-1 text-xs leading-relaxed text-slate-600">
              Mendukung QRIS, Virtual Account Bank, GoPay, ShopeePay, dan kartu. Status Premium aktif otomatis segera setelah pembayaran terkonfirmasi.
            </p>
          </div>
        </div>

        <div class="card flex items-start gap-3.5 p-5">
          <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
            <Building2 class="h-5 w-5" />
          </span>
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-sm font-bold text-slate-900">Transfer Manual (Verifikasi Admin)</h3>
              <span :class="badge(paymentConfig?.manual_aktif ? 'emerald' : 'slate')">
                {{ paymentConfig?.manual_aktif ? 'Tersedia' : 'Nonaktif' }}
              </span>
            </div>
            <p class="mt-1 text-xs leading-relaxed text-slate-600">
              Transfer ke rekening bank atau e-wallet yang tertera pada invoice, lalu unggah bukti transfer. Administrator akan memverifikasi dan mengaktifkan paket Premium-mu.
            </p>
          </div>
        </div>
      </section>

      <!-- Riwayat Transaksi Pengguna -->
      <section v-if="isAuthenticated" class="card mt-8 overflow-hidden">
        <div class="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div class="flex items-center gap-2.5">
            <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
              <ReceiptText class="h-5 w-5" />
            </span>
            <div>
              <h2 class="text-sm font-bold text-slate-900">Riwayat Transaksi Saya</h2>
              <p class="text-xs text-slate-500">Daftar invoice pembelian dan perpanjangan paket Premium.</p>
            </div>
          </div>
          <span :class="badge('slate')">{{ transactions.length }} transaksi</span>
        </div>

        <EmptyState
          v-if="!transactions.length"
          :icon="ReceiptText"
          title="Belum ada transaksi"
          description="Pilih salah satu paket Premium di atas untuk membuat transaksi pertamamu."
        />

        <div v-else class="overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th class="px-5 py-3 font-semibold">Invoice</th>
                <th class="px-4 py-3 font-semibold">Paket</th>
                <th class="px-4 py-3 font-semibold">Metode</th>
                <th class="px-4 py-3 font-semibold">Nominal</th>
                <th class="px-4 py-3 font-semibold">Status</th>
                <th class="px-4 py-3 font-semibold">Tanggal</th>
                <th class="px-5 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              <tr v-for="tx in transactions" :key="tx.id" class="hover:bg-slate-50/70">
                <td class="px-5 py-3">
                  <p class="font-mono text-xs font-bold text-slate-800">{{ tx.id }}</p>
                  <p v-if="tx.catatan_admin" class="mt-0.5 max-w-[16rem] truncate text-xs text-slate-500">
                    {{ tx.catatan_admin }}
                  </p>
                </td>
                <td class="px-4 py-3">
                  <p class="font-semibold text-slate-800">{{ tx.paket_nama }}</p>
                  <p class="text-xs text-slate-500">{{ tx.durasi_hari }} hari</p>
                </td>
                <td class="px-4 py-3">
                  <span :class="badge(tx.metode === 'midtrans' ? 'violet' : 'slate')">
                    {{ tx.metode === 'midtrans' ? 'Midtrans' : 'Transfer Manual' }}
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
                  <div class="inline-flex flex-wrap justify-end gap-1.5">
                    <button
                      v-if="tx.metode === 'midtrans' && tx.status === 'pending'"
                      type="button"
                      :class="btn('primary', 'xs')"
                      @click="openTransactionDetail(tx)"
                    >
                      Bayar
                    </button>
                    <button
                      v-if="tx.metode === 'midtrans' && tx.status === 'pending'"
                      type="button"
                      :class="btn('secondary', 'xs')"
                      :disabled="syncingId === tx.id"
                      @click="handleSyncMidtrans(tx)"
                    >
                      <RefreshCw class="h-3.5 w-3.5" :class="syncingId === tx.id ? 'animate-spin' : ''" />
                      Cek Status
                    </button>
                    <button
                      v-if="tx.metode === 'manual' && ['pending', 'rejected'].includes(tx.status)"
                      type="button"
                      :class="btn('primary', 'xs')"
                      @click="openTransactionDetail(tx)"
                    >
                      <UploadCloud class="h-3.5 w-3.5" />
                      {{ tx.status === 'rejected' ? 'Unggah Ulang' : 'Unggah Bukti' }}
                    </button>
                    <button
                      v-if="tx.bukti"
                      type="button"
                      :class="btn('subtle', 'xs')"
                      @click="openProofPreview(tx)"
                    >
                      <FileImage class="h-3.5 w-3.5" />
                      Bukti
                    </button>
                    <button
                      v-if="['pending', 'waiting_verification', 'rejected'].includes(tx.status)"
                      type="button"
                      :class="btn('danger-soft', 'xs')"
                      :disabled="cancellingId === tx.id"
                      @click="handleCancel(tx)"
                    >
                      Batalkan
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <!-- Modal Checkout & Pembayaran -->
    <ModalDialog
      :open="checkoutOpen"
      :title="activeTx ? `Invoice ${activeTx.id}` : `Checkout ${selectedPlan?.nama || 'Premium'}`"
      :subtitle="activeTx
        ? `${activeTx.paket_nama} · ${formatRupiah(activeTx.nominal)}`
        : (selectedPlan ? `${formatRupiah(selectedPlan.harga)} · Aktif ${selectedPlan.durasi_hari} hari` : '')"
      size="lg"
      @close="checkoutOpen = false"
    >
      <UiAlert
        v-if="modalAlert"
        class="mb-4"
        :variant="modalAlert.variant"
        :title="modalAlert.title"
        :message="modalAlert.message"
        dismissible
        @close="modalAlert = null"
      />

      <!-- Langkah 1: Pilih metode pembayaran -->
      <template v-if="!activeTx && selectedPlan">
        <div class="rounded-2xl bg-slate-50 p-4">
          <div class="flex items-center justify-between text-sm">
            <span class="text-slate-600">Paket dipilih</span>
            <strong class="font-bold text-slate-900">{{ selectedPlan.nama }} ({{ selectedPlan.durasi_hari }} hari)</strong>
          </div>
          <div class="mt-2 flex items-center justify-between text-sm">
            <span class="text-slate-600">Total pembayaran</span>
            <strong class="text-lg font-extrabold text-brand-700">{{ formatRupiah(selectedPlan.harga) }}</strong>
          </div>
        </div>

        <div class="mt-5">
          <p class="field-label">Pilih Metode Pembayaran</p>
          <div class="mt-2 grid gap-3 sm:grid-cols-2">
            <label
              class="flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition"
              :class="[
                selectedMethod === 'midtrans'
                  ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500'
                  : 'border-slate-200 bg-white hover:border-slate-300',
                !paymentConfig?.midtrans_aktif ? 'cursor-not-allowed opacity-60' : '',
              ]"
            >
              <input
                v-model="selectedMethod"
                type="radio"
                value="midtrans"
                class="sr-only"
                :disabled="!paymentConfig?.midtrans_aktif"
              />
              <span class="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-100 text-violet-700">
                <CreditCard class="h-4 w-4" />
              </span>
              <span>
                <span class="block text-sm font-bold text-slate-900">Midtrans Otomatis</span>
                <span class="mt-0.5 block text-xs text-slate-500">
                  {{ paymentConfig?.midtrans_aktif
                    ? 'QRIS, Virtual Account, GoPay, ShopeePay. Langsung aktif.'
                    : 'Belum aktif di server (.env MIDTRANS_SERVER_KEY kosong).' }}
                </span>
              </span>
            </label>

            <label
              class="flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition"
              :class="[
                selectedMethod === 'manual'
                  ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500'
                  : 'border-slate-200 bg-white hover:border-slate-300',
                !paymentConfig?.manual_aktif ? 'cursor-not-allowed opacity-60' : '',
              ]"
            >
              <input
                v-model="selectedMethod"
                type="radio"
                value="manual"
                class="sr-only"
                :disabled="!paymentConfig?.manual_aktif"
              />
              <span class="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700">
                <Building2 class="h-4 w-4" />
              </span>
              <span>
                <span class="block text-sm font-bold text-slate-900">Transfer Manual</span>
                <span class="mt-0.5 block text-xs text-slate-500">
                  Transfer bank / e-wallet, unggah bukti, lalu diverifikasi Admin.
                </span>
              </span>
            </label>
          </div>
        </div>
      </template>

      <!-- Langkah 2A: Detail Transaksi Midtrans -->
      <template v-else-if="activeTx && activeTx.metode === 'midtrans'">
        <div class="space-y-4">
          <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <div class="flex items-center justify-between">
              <span class="text-slate-500">Status</span>
              <span :class="badge(paymentStatusMeta(activeTx.status).tone)">
                {{ paymentStatusMeta(activeTx.status).label }}
              </span>
            </div>
            <div class="mt-2 flex items-center justify-between">
              <span class="text-slate-500">Nominal</span>
              <strong class="font-bold text-slate-900">{{ formatRupiah(activeTx.nominal) }}</strong>
            </div>
            <div class="mt-2 flex items-center justify-between">
              <span class="text-slate-500">Batas waktu</span>
              <span class="text-slate-700">{{ formatDateTimeShort(activeTx.kadaluarsa_pada) }}</span>
            </div>
          </div>

          <div v-if="activeTx.status === 'pending'" class="flex flex-wrap gap-2">
            <button type="button" :class="btn('primary', 'md')" @click="launchMidtransPopup(activeTx)">
              <CreditCard class="h-4 w-4" />
              Buka Jendela Pembayaran Midtrans
            </button>
            <a
              v-if="activeTx.payment_url"
              :href="activeTx.payment_url"
              target="_blank"
              rel="noopener noreferrer"
              :class="btn('secondary', 'md')"
            >
              <ExternalLink class="h-4 w-4" />
              Buka di Tab Baru
            </a>
            <button
              type="button"
              :class="btn('subtle', 'md')"
              :disabled="syncingId === activeTx.id"
              @click="handleSyncMidtrans(activeTx)"
            >
              <RefreshCw class="h-4 w-4" :class="syncingId === activeTx.id ? 'animate-spin' : ''" />
              Cek Status Pembayaran
            </button>
          </div>
        </div>
      </template>

      <!-- Langkah 2B: Detail Transfer Manual + Form Bukti -->
      <template v-else-if="activeTx && activeTx.metode === 'manual'">
        <div class="space-y-5">
          <div class="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <div class="flex items-center justify-between">
              <span class="text-slate-500">Status</span>
              <span :class="badge(paymentStatusMeta(activeTx.status).tone)">
                {{ paymentStatusMeta(activeTx.status).label }}
              </span>
            </div>
            <div class="mt-2 flex items-center justify-between">
              <span class="text-slate-500">Total Transfer</span>
              <div class="flex items-center gap-2">
                <strong class="text-base font-extrabold text-brand-700">{{ formatRupiah(activeTx.nominal) }}</strong>
                <button
                  type="button"
                  class="rounded-lg p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                  title="Salin nominal"
                  @click="copyText('nominal', activeTx.nominal)"
                >
                  <Copy class="h-3.5 w-3.5" />
                </button>
                <span v-if="copiedField === 'nominal'" class="text-[11px] font-semibold text-emerald-600">Tersalin</span>
              </div>
            </div>
            <div class="mt-3 border-t border-slate-200 pt-3">
              <p class="text-xs font-bold uppercase tracking-wide text-slate-400">Tujuan Transfer</p>
              <div class="mt-1.5 flex items-center justify-between gap-2">
                <div>
                  <p class="font-semibold text-slate-900">
                    {{ paymentConfig?.rekening?.bank }} &middot; {{ paymentConfig?.rekening?.nomor }}
                  </p>
                  <p class="text-xs text-slate-500">a.n. {{ paymentConfig?.rekening?.atas_nama }}</p>
                  <p v-if="paymentConfig?.rekening?.ewallet" class="mt-1 text-xs text-slate-600">
                    {{ paymentConfig.rekening.ewallet }}
                  </p>
                </div>
                <button
                  type="button"
                  :class="btn('secondary', 'xs')"
                  @click="copyText('rek', paymentConfig?.rekening?.nomor)"
                >
                  <Copy class="h-3.5 w-3.5" />
                  {{ copiedField === 'rek' ? 'Tersalin' : 'Salin Rek' }}
                </button>
              </div>
            </div>
          </div>

          <div
            v-if="activeTx.catatan_admin && activeTx.status === 'rejected'"
            class="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800"
          >
            <p class="font-bold">Catatan Penolakan Admin:</p>
            <p class="mt-0.5">{{ activeTx.catatan_admin }}</p>
          </div>

          <form
            v-if="['pending', 'rejected'].includes(activeTx.status)"
            class="space-y-4"
            @submit.prevent="submitProof"
          >
            <div>
              <label for="bukti-file" class="field-label">
                Unggah Bukti Transfer (JPG, PNG, WEBP, atau PDF · maks 5 MB)
              </label>
              <input
                id="bukti-file"
                type="file"
                accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                :class="inputClass(false, 'file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-700')"
                required
                @change="onSelectProofFile"
              />
            </div>

            <div>
              <label for="bukti-note" class="field-label">Catatan Pengirim (opsional)</label>
              <input
                id="bukti-note"
                v-model="proofNote"
                type="text"
                maxlength="300"
                :class="inputClass(false)"
                placeholder="Mis. Transfer dari BCA a.n. Budi pukul 14:10"
              />
            </div>

            <button
              type="submit"
              :class="btn('primary', 'md', 'w-full')"
              :disabled="!proofFile || proofUploading"
            >
              <Loader2 v-if="proofUploading" class="h-4 w-4 animate-spin" />
              <UploadCloud v-else class="h-4 w-4" />
              {{ proofUploading ? 'Mengunggah bukti…' : 'Kirim Bukti Pembayaran' }}
            </button>
          </form>

          <div
            v-else-if="activeTx.status === 'waiting_verification'"
            class="flex items-start gap-2.5 rounded-xl border border-brand-200 bg-brand-50 p-4 text-xs text-brand-800"
          >
            <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p class="font-bold">Bukti pembayaran sedang diverifikasi</p>
              <p class="mt-0.5">
                Administrator akan mengecek bukti transfermu. Setelah disetujui, status akun otomatis berubah menjadi Premium.
              </p>
            </div>
          </div>
        </div>
      </template>

      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" @click="checkoutOpen = false">
          Tutup
        </button>
        <button
          v-if="!activeTx && selectedPlan"
          type="button"
          :class="btn('primary', 'sm')"
          :disabled="checkoutBusy"
          @click="submitCheckout"
        >
          <Loader2 v-if="checkoutBusy" class="h-4 w-4 animate-spin" />
          <Crown v-else class="h-4 w-4" />
          {{ checkoutBusy ? 'Memproses…' : 'Lanjutkan Pembayaran' }}
        </button>
      </template>
    </ModalDialog>

    <!-- Modal Pratinjau Bukti Pembayaran -->
    <ModalDialog
      :open="proofPreviewOpen"
      :title="`Bukti Pembayaran ${proofPreviewTx?.id || ''}`"
      :subtitle="proofPreviewTx?.bukti?.nama_asli || ''"
      size="lg"
      @close="closeProofPreview"
    >
      <LoadingState v-if="proofPreviewLoading" text="Memuat bukti pembayaran…" compact />
      <template v-else-if="proofPreviewUrl">
        <div v-if="proofPreviewType.includes('pdf')" class="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center">
          <p class="text-sm font-semibold text-slate-800">Berkas bukti berformat PDF.</p>
          <a
            :href="proofPreviewUrl"
            target="_blank"
            rel="noopener noreferrer"
            :class="btn('primary', 'sm', 'mt-3')"
          >
            <ExternalLink class="h-4 w-4" />
            Buka PDF di Tab Baru
          </a>
        </div>
        <img
          v-else
          :src="proofPreviewUrl"
          alt="Bukti pembayaran"
          class="mx-auto max-h-[65vh] rounded-xl border border-slate-200 object-contain"
        />
      </template>
      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" @click="closeProofPreview">Tutup</button>
      </template>
    </ModalDialog>
  </div>
</template>
