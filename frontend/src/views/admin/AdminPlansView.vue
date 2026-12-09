<script setup>
import { onMounted, reactive, ref } from 'vue';
import {
  Building2,
  CheckCircle2,
  CreditCard,
  Loader2,
  Package,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-vue-next';
import LoadingState from '@/components/LoadingState.vue';
import ModalDialog from '@/components/ModalDialog.vue';
import UiAlert from '@/components/UiAlert.vue';
import {
  errorMessage,
  fetchAdminPaymentSettings,
  fetchAdminPlans,
  updateAdminPaymentSettings,
  updateAdminPlan,
} from '@/lib/api';
import { formatDateTime, formatRupiah } from '@/lib/format';
import { badge, btn, inputClass } from '@/lib/ui';

const loading = ref(true);
const loadError = ref('');
const plans = ref([]);

const paymentForm = reactive({
  manual_aktif: true,
  bank_name: '',
  bank_account: '',
  bank_holder: '',
  ewallet_info: '',
  expiry_hours: 24,
  diperbarui: null,
  diperbarui_oleh: null,
});

const savingPayment = ref(false);
const paymentFeedback = ref(null);

// Modal edit paket
const editOpen = ref(false);
const savingPlan = ref(false);
const planFeedback = ref(null);
const editForm = reactive({
  kode: '',
  nama: '',
  deskripsi: '',
  harga: 0,
  durasi_hari: 0,
  kuota_bulanan: '',
  maks_ukuran_mb: 10,
  fiturText: '',
  unggulan: false,
  aktif: true,
});

async function loadAll() {
  loading.value = true;
  loadError.value = '';
  try {
    const [plansRes, payRes] = await Promise.all([
      fetchAdminPlans(),
      fetchAdminPaymentSettings(),
    ]);
    plans.value = Array.isArray(plansRes?.data) ? plansRes.data : [];
    const s = payRes?.settings || {};
    paymentForm.manual_aktif = s.manual_aktif !== false;
    paymentForm.bank_name = s.bank_name || '';
    paymentForm.bank_account = s.bank_account || '';
    paymentForm.bank_holder = s.bank_holder || '';
    paymentForm.ewallet_info = s.ewallet_info || '';
    paymentForm.expiry_hours = Number(s.expiry_hours) || 24;
    paymentForm.diperbarui = s.diperbarui || null;
    paymentForm.diperbarui_oleh = s.diperbarui_oleh || null;
  } catch (err) {
    loadError.value = errorMessage(err);
  } finally {
    loading.value = false;
  }
}

function openEditPlan(plan) {
  planFeedback.value = null;
  editForm.kode = plan.kode;
  editForm.nama = plan.nama || '';
  editForm.deskripsi = plan.deskripsi || '';
  editForm.harga = Number(plan.harga) || 0;
  editForm.durasi_hari = Number(plan.durasi_hari) || 0;
  editForm.kuota_bulanan = plan.kuota_bulanan === null || plan.kuota_bulanan === undefined
    ? ''
    : String(plan.kuota_bulanan);
  editForm.maks_ukuran_mb = Number(plan.maks_ukuran_mb) || 10;
  editForm.fiturText = Array.isArray(plan.fitur) ? plan.fitur.join('\n') : '';
  editForm.unggulan = Boolean(plan.unggulan);
  editForm.aktif = plan.aktif !== false;
  editOpen.value = true;
}

async function savePlan() {
  if (savingPlan.value) return;
  savingPlan.value = true;
  planFeedback.value = null;

  try {
    const fitur = editForm.fiturText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const kuota = String(editForm.kuota_bulanan).trim() === ''
      ? null
      : Number(editForm.kuota_bulanan);

    const res = await updateAdminPlan(editForm.kode, {
      nama: editForm.nama.trim(),
      deskripsi: editForm.deskripsi.trim(),
      harga: Number(editForm.harga),
      durasi_hari: Number(editForm.durasi_hari),
      kuota_bulanan: kuota,
      maks_ukuran_mb: Number(editForm.maks_ukuran_mb),
      fitur,
      unggulan: editForm.unggulan,
      aktif: editForm.aktif,
    });

    const updated = res?.plan;
    if (updated) {
      const idx = plans.value.findIndex((p) => p.kode === updated.kode);
      if (idx >= 0) plans.value[idx] = updated;
    }
    editOpen.value = false;
  } catch (err) {
    planFeedback.value = { type: 'danger', text: errorMessage(err) };
  } finally {
    savingPlan.value = false;
  }
}

async function savePaymentSettings() {
  if (savingPayment.value) return;
  savingPayment.value = true;
  paymentFeedback.value = null;

  try {
    const res = await updateAdminPaymentSettings({
      manual_aktif: paymentForm.manual_aktif,
      bank_name: paymentForm.bank_name.trim(),
      bank_account: paymentForm.bank_account.trim(),
      bank_holder: paymentForm.bank_holder.trim(),
      ewallet_info: paymentForm.ewallet_info.trim(),
      expiry_hours: Number(paymentForm.expiry_hours),
    });
    const s = res?.settings;
    if (s) {
      paymentForm.manual_aktif = s.manual_aktif !== false;
      paymentForm.bank_name = s.bank_name || '';
      paymentForm.bank_account = s.bank_account || '';
      paymentForm.bank_holder = s.bank_holder || '';
      paymentForm.ewallet_info = s.ewallet_info || '';
      paymentForm.expiry_hours = Number(s.expiry_hours) || 24;
      paymentForm.diperbarui = s.diperbarui || null;
      paymentForm.diperbarui_oleh = s.diperbarui_oleh || null;
    }
    paymentFeedback.value = {
      type: 'success',
      text: res?.message || 'Pengaturan rekening berhasil disimpan.',
    };
  } catch (err) {
    paymentFeedback.value = { type: 'danger', text: errorMessage(err) };
  } finally {
    savingPayment.value = false;
  }
}

onMounted(loadAll);
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 class="text-xl font-bold text-slate-900">Paket Langganan &amp; Rekening Pembayaran</h2>
        <p class="mt-1 text-sm text-slate-500">
          Kelola harga, kuota bulanan, batas ukuran dokumen, serta informasi rekening transfer manual.
        </p>
      </div>
      <button type="button" :class="btn('secondary', 'sm')" :disabled="loading" @click="loadAll">
        <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': loading }" />
        Muat Ulang
      </button>
    </div>

    <UiAlert v-if="loadError" variant="danger" :title="loadError" />

    <div v-if="loading" class="card">
      <LoadingState text="Memuat daftar paket &amp; pengaturan pembayaran…" />
    </div>

    <template v-else>
      <!-- Daftar Paket Langganan -->
      <section class="card p-5 sm:p-6">
        <div class="flex items-center gap-2.5 border-b border-slate-100 pb-4">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <Package class="h-5 w-5" />
          </span>
          <div>
            <h3 class="text-sm font-bold text-slate-900">Daftar Paket Langganan</h3>
            <p class="text-xs text-slate-500">
              Perubahan pada paket langsung berlaku pada halaman langganan dan pemeriksaan kuota baru.
            </p>
          </div>
        </div>

        <div class="mt-5 grid gap-4 lg:grid-cols-3">
          <article
            v-for="plan in plans"
            :key="plan.kode"
            class="flex flex-col rounded-2xl border p-5 transition"
            :class="
              plan.unggulan
                ? 'border-brand-300 bg-brand-50/30 ring-1 ring-brand-200/70'
                : 'border-slate-200 bg-white'
            "
          >
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <h4 class="text-base font-bold text-slate-900">{{ plan.nama }}</h4>
                  <span v-if="plan.unggulan" :class="badge('blue')">
                    <Sparkles class="h-3 w-3" />
                    Unggulan
                  </span>
                </div>
                <p class="mt-0.5 font-mono text-[11px] text-slate-400">{{ plan.kode }}</p>
              </div>
              <span :class="badge(plan.aktif ? 'emerald' : 'slate')">
                {{ plan.aktif ? 'Aktif' : 'Nonaktif' }}
              </span>
            </div>

            <p class="mt-3 text-2xl font-extrabold tracking-tight text-slate-900">
              {{ plan.harga > 0 ? formatRupiah(plan.harga) : 'Gratis' }}
              <span v-if="plan.durasi_hari > 0" class="text-xs font-medium text-slate-500">
                / {{ plan.durasi_hari }} hari
              </span>
            </p>
            <p class="mt-1.5 text-xs leading-relaxed text-slate-600">
              {{ plan.deskripsi || '—' }}
            </p>

            <dl class="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs">
              <div>
                <dt class="text-slate-400">Kuota / Bulan</dt>
                <dd class="mt-0.5 font-bold text-slate-800">
                  {{ plan.kuota_bulanan === null ? 'Unlimited' : `${plan.kuota_bulanan}×` }}
                </dd>
              </div>
              <div>
                <dt class="text-slate-400">Maks. Berkas</dt>
                <dd class="mt-0.5 font-bold text-slate-800">{{ plan.maks_ukuran_mb }} MB</dd>
              </div>
            </dl>

            <ul v-if="Array.isArray(plan.fitur) && plan.fitur.length" class="mt-4 flex-1 space-y-1.5 text-xs text-slate-600">
              <li v-for="(f, idx) in plan.fitur" :key="idx" class="flex items-start gap-1.5">
                <CheckCircle2 class="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>{{ f }}</span>
              </li>
            </ul>

            <div class="mt-5 border-t border-slate-100 pt-3">
              <button
                type="button"
                :class="btn('secondary', 'sm', 'w-full')"
                @click="openEditPlan(plan)"
              >
                <Pencil class="h-3.5 w-3.5" />
                Edit Paket
              </button>
            </div>
          </article>
        </div>
      </section>

      <!-- Pengaturan Rekening & Transfer Manual -->
      <section class="card p-5 sm:p-6">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div class="flex items-center gap-2.5">
            <span class="grid h-9 w-9 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
              <Building2 class="h-5 w-5" />
            </span>
            <div>
              <h3 class="text-sm font-bold text-slate-900">Pengaturan Rekening &amp; Transfer Manual</h3>
              <p class="text-xs text-slate-500">
                Informasi ini ditampilkan kepada mahasiswa saat memilih pembayaran transfer manual.
              </p>
            </div>
          </div>
          <span v-if="paymentForm.diperbarui" class="text-xs text-slate-400">
            Diperbarui {{ formatDateTime(paymentForm.diperbarui) }}
            <template v-if="paymentForm.diperbarui_oleh"> oleh {{ paymentForm.diperbarui_oleh }}</template>
          </span>
        </div>

        <UiAlert
          v-if="paymentFeedback"
          :variant="paymentFeedback.type"
          :title="paymentFeedback.text"
          class="mt-4"
        />

        <form class="mt-5 space-y-5" @submit.prevent="savePaymentSettings">
          <label class="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <input
              v-model="paymentForm.manual_aktif"
              type="checkbox"
              class="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            <span class="text-xs">
              <span class="block font-bold text-slate-900">Aktifkan Transfer Manual</span>
              <span class="mt-0.5 block text-slate-500">
                Jika aktif, mahasiswa dapat memilih pembayaran transfer bank / e-wallet dan mengunggah bukti transfer.
              </span>
            </span>
          </label>

          <div class="grid gap-4 sm:grid-cols-2">
            <div>
              <label class="field-label" for="pay-bank-name">Nama Bank</label>
              <input
                id="pay-bank-name"
                v-model="paymentForm.bank_name"
                type="text"
                :class="inputClass()"
                placeholder="BCA / Mandiri / BRI"
              />
            </div>
            <div>
              <label class="field-label" for="pay-bank-account">Nomor Rekening</label>
              <input
                id="pay-bank-account"
                v-model="paymentForm.bank_account"
                type="text"
                :class="inputClass()"
                placeholder="1234567890"
              />
            </div>
            <div>
              <label class="field-label" for="pay-bank-holder">Atas Nama Rekening</label>
              <input
                id="pay-bank-holder"
                v-model="paymentForm.bank_holder"
                type="text"
                :class="inputClass()"
                placeholder="Nama pemilik rekening"
              />
            </div>
            <div>
              <label class="field-label" for="pay-expiry">Batas Waktu Pembayaran (Jam)</label>
              <input
                id="pay-expiry"
                v-model.number="paymentForm.expiry_hours"
                type="number"
                min="1"
                max="168"
                :class="inputClass()"
              />
              <p class="mt-1 text-[11px] text-slate-500">Rentang 1–168 jam sebelum transaksi pending kedaluwarsa otomatis.</p>
            </div>
            <div class="sm:col-span-2">
              <label class="field-label" for="pay-ewallet">Informasi E-Wallet / QRIS (Opsional)</label>
              <input
                id="pay-ewallet"
                v-model="paymentForm.ewallet_info"
                type="text"
                :class="inputClass()"
                placeholder="Dana / OVO / GoPay: 0812-3456-7890"
              />
            </div>
          </div>

          <div class="flex justify-end border-t border-slate-100 pt-4">
            <button type="submit" :class="btn('primary', 'md')" :disabled="savingPayment">
              <Loader2 v-if="savingPayment" class="h-4 w-4 animate-spin" />
              <Save v-else class="h-4 w-4" />
              {{ savingPayment ? 'Menyimpan…' : 'Simpan Pengaturan Rekening' }}
            </button>
          </div>
        </form>
      </section>
    </template>

    <!-- Modal Edit Paket -->
    <ModalDialog
      :open="editOpen"
      :title="`Edit Paket: ${editForm.nama || editForm.kode}`"
      :subtitle="`Kode paket: ${editForm.kode}`"
      size="lg"
      @close="editOpen = false"
    >
      <UiAlert
        v-if="planFeedback"
        :variant="planFeedback.type"
        :title="planFeedback.text"
        class="mb-4"
      />

      <form id="edit-plan-form" class="space-y-4" @submit.prevent="savePlan">
        <div class="grid gap-4 sm:grid-cols-2">
          <div>
            <label class="field-label" for="plan-nama">Nama Paket</label>
            <input id="plan-nama" v-model="editForm.nama" type="text" required :class="inputClass()" />
          </div>
          <div>
            <label class="field-label" for="plan-harga">Harga (Rupiah)</label>
            <input id="plan-harga" v-model.number="editForm.harga" type="number" min="0" required :class="inputClass()" />
          </div>
          <div>
            <label class="field-label" for="plan-durasi">Durasi Aktif (Hari)</label>
            <input id="plan-durasi" v-model.number="editForm.durasi_hari" type="number" min="0" required :class="inputClass()" />
            <p class="mt-1 text-[11px] text-slate-500">Isi 0 untuk paket gratis permanen.</p>
          </div>
          <div>
            <label class="field-label" for="plan-kuota">Kuota Pemeriksaan / Bulan</label>
            <input
              id="plan-kuota"
              v-model="editForm.kuota_bulanan"
              type="number"
              min="1"
              :class="inputClass()"
              placeholder="Kosongkan untuk unlimited"
            />
            <p class="mt-1 text-[11px] text-slate-500">Biarkan kosong agar paket memiliki kuota tanpa batas.</p>
          </div>
          <div>
            <label class="field-label" for="plan-maks-mb">Maksimal Ukuran Berkas (MB)</label>
            <input
              id="plan-maks-mb"
              v-model.number="editForm.maks_ukuran_mb"
              type="number"
              min="1"
              max="200"
              required
              :class="inputClass()"
            />
          </div>
          <div class="flex flex-col justify-center gap-2 pt-4">
            <label class="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input v-model="editForm.unggulan" type="checkbox" class="h-4 w-4 rounded border-slate-300 text-brand-600" />
              Tandai sebagai Paket Unggulan
            </label>
            <label class="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input v-model="editForm.aktif" type="checkbox" class="h-4 w-4 rounded border-slate-300 text-brand-600" />
              Paket Aktif (Tampil ke Pengguna)
            </label>
          </div>
        </div>

        <div>
          <label class="field-label" for="plan-deskripsi">Deskripsi Singkat</label>
          <input id="plan-deskripsi" v-model="editForm.deskripsi" type="text" :class="inputClass()" />
        </div>

        <div>
          <label class="field-label" for="plan-fitur">Daftar Fitur (1 baris per fitur)</label>
          <textarea
            id="plan-fitur"
            v-model="editForm.fiturText"
            rows="4"
            :class="inputClass()"
            placeholder="Pemeriksaan dokumen tanpa batas&#10;Ukuran berkas maksimal 50 MB"
          ></textarea>
        </div>
      </form>

      <template #footer>
        <button type="button" :class="btn('secondary', 'sm')" :disabled="savingPlan" @click="editOpen = false">
          Batal
        </button>
        <button type="submit" form="edit-plan-form" :class="btn('primary', 'sm')" :disabled="savingPlan">
          <Loader2 v-if="savingPlan" class="h-4 w-4 animate-spin" />
          <CreditCard v-else class="h-4 w-4" />
          {{ savingPlan ? 'Menyimpan…' : 'Simpan Perubahan Paket' }}
        </button>
      </template>
    </ModalDialog>
  </div>
</template>
