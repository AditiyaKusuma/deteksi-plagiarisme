<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  BookOpen,
  CheckCircle2,
  CloudUpload,
  Crown,
  FileText,
  Info,
  Loader2,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import FileTypeIcon from '@/components/FileTypeIcon.vue';
import UiAlert from '@/components/UiAlert.vue';
import { health, fetchSubscription, request, errorMessage, TIMEOUT_UPLOAD } from '@/lib/api';
import { extensionOf, formatBytes, formatDateShort } from '@/lib/format';
import { syncSessionUser } from '@/stores/auth';
import { badge, btn, inputClass } from '@/lib/ui';

const router = useRouter();

const form = ref({
  judul: '',
  jenis: 'proposal',
  abaikanDaftarPustaka: true,
  abaikanKutipan: true,
});
const file = ref(null);
const errors = ref({ judul: '', file: '' });
const submitted = ref(false);
const dragging = ref(false);
const uploading = ref(false);
const jobProgress = ref(0);
const jobStage = ref(''); // 'uploading' | 'queued' | 'extracting' | 'analyzing' | 'corpus' | 'completed'
const jobMessage = ref('');
const maxMb = ref(50);
const premiumMaxMb = ref(100);
const storagePersistent = ref(true);
let pollTimer = null;
let unmounted = false;

const activeStep = computed(() => {
  if (!uploading.value) return 1;
  if (jobStage.value === 'completed') return 4;
  if (jobStage.value === 'corpus') return 3;
  if (['queued', 'extracting', 'analyzing'].includes(jobStage.value)) return 2;
  return 1;
});

function stopPolling() {
  if (pollTimer) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
}
const maxBytes = computed(() => maxMb.value * 1024 * 1024);
const subscription = ref(null);
const simpanRiwayatAktif = ref(true);
const asyncUploadSupported = ref(true);
const alert = ref(null);

const fileInput = ref(null);
const dropzone = ref(null);
const judulInput = ref(null);

const allowedExtensions = ['pdf', 'docx'];

const fileError = computed(() => validateFile(file.value));

function validateFile(value) {
  if (!value) return 'Pilih berkas dokumen terlebih dahulu.';

  const ext = extensionOf(value.name);
  if (ext === 'doc') {
    return 'Format Word 97-2003 (.doc) tidak didukung. Simpan ulang berkas sebagai .docx atau PDF terlebih dahulu.';
  }
  if (!allowedExtensions.includes(ext)) {
    return 'Format berkas tidak didukung. Gunakan PDF atau DOCX.';
  }
  if (value.size > maxBytes.value) {
    return `Ukuran berkas ${formatBytes(value.size)} melebihi batas maksimal ${maxMb.value} MB.`;
  }
  if (value.size === 0) {
    return 'Berkas kosong atau tidak dapat dibaca.';
  }
  return '';
}

function pilihFile(event) {
  const selected = event.target.files?.[0] || null;
  if (selected) {
    file.value = selected;
    errors.value.file = '';
    alert.value = null;
  }
}

function bukaPemilih() {
  if (uploading.value) return;
  fileInput.value?.click();
}

function hapusFile() {
  file.value = null;
  errors.value.file = '';
  if (fileInput.value) fileInput.value.value = '';
}

function saatDrop(event) {
  dragging.value = false;
  const dropped = event.dataTransfer?.files?.[0] || null;
  if (!dropped) return;

  if (fileInput.value) {
    try {
      fileInput.value.files = event.dataTransfer.files;
    } catch {
      /* sebagian peramban menolak pengisian FileList */
    }
  }

  file.value = dropped;
  errors.value.file = '';
  alert.value = null;
}

function resetForm() {
  if (uploading.value) return;
  form.value = {
    judul: '',
    jenis: 'proposal',
    abaikanDaftarPustaka: true,
    abaikanKutipan: true,
  };
  hapusFile();
  errors.value = { judul: '', file: '' };
  submitted.value = false;
  alert.value = null;
}

function validasi() {
  submitted.value = true;
  errors.value.judul = form.value.judul.trim().length < 5 ? 'Judul minimal 5 karakter.' : '';
  errors.value.file = fileError.value;
  return !errors.value.judul && !errors.value.file;
}

function pesanGagal(err) {
  if (err?.status === 401) {
    return {
      variant: 'danger',
      title: 'Sesi kamu sudah berakhir',
      message: 'Silakan masuk kembali untuk melanjutkan pemeriksaan dokumen.',
      login: true,
    };
  }
  if (err?.status === 402 || err?.detail?.code === 'QUOTA_EXCEEDED') {
    return {
      variant: 'warning',
      title: 'Kuota pemeriksaan gratis bulan ini habis',
      message: errorMessage(err),
      upgrade: true,
    };
  }
  if (err?.detail?.code === 'FILE_SIZE_EXCEEDED' && !subscription.value?.is_premium) {
    return {
      variant: 'warning',
      title: 'Ukuran berkas melebihi batas paket Gratis',
      message: errorMessage(err),
      upgrade: true,
    };
  }
  if (err?.network) {
    return {
      variant: 'danger',
      title: 'Tidak dapat terhubung ke server',
      message: 'Pastikan backend sudah berjalan (npm start), lalu coba lagi.',
    };
  }
  if (err?.status === 413) {
    return {
      variant: 'warning',
      title: 'Ukuran berkas melebihi batas server',
      message: errorMessage(err),
    };
  }
  if (err?.status === 504) {
    return {
      variant: 'warning',
      title: 'Analisis melebihi batas waktu server',
      message: errorMessage(err),
    };
  }
  if (err?.timeout) {
    return {
      variant: 'warning',
      title: 'Permintaan melebihi batas waktu',
      message: 'Analisis dokumen memerlukan waktu lebih lama. Silakan coba lagi.',
    };
  }
  return {
    variant: 'danger',
    title: 'Dokumen gagal diproses',
    message: errorMessage(err),
  };
}

function navigasiKeHasil(result) {
  const id = result?.id ? String(result.id) : '';
  if (!id) throw new Error('Server tidak mengembalikan ID hasil analisis.');

  try {
    window.sessionStorage.setItem('hasilAnalisis', JSON.stringify(result));
  } catch {
    /* penyimpanan cadangan opsional */
  }

  router.push({
    path: `/hasil/${encodeURIComponent(id)}`,
    state: { hasilAnalisis: result },
  });
}

async function pantauJob(jobId) {
  const mulai = Date.now();
  const maxWaitMs = Math.max(TIMEOUT_UPLOAD * 3, 300000);

  return new Promise((resolve, reject) => {
    const cek = async () => {
      if (unmounted) return;
      if (Date.now() - mulai > maxWaitMs) {
        reject(Object.assign(new Error('Analisis melebihi batas waktu tunggu.'), { timeout: true }));
        return;
      }

      try {
        const res = await request(`/api/jobs/${encodeURIComponent(jobId)}`, { timeout: 20000 });
        const job = res?.job;
        if (!job) throw new Error('Status job analisis tidak ditemukan.');

        jobStage.value = job.status || job.tahap || 'analyzing';
        jobProgress.value = Math.min(Math.max(Number(job.progress) || 0, 10), 100);
        if (job.pesan_status) jobMessage.value = job.pesan_status;

        if (job.status === 'completed') {
          jobStage.value = 'completed';
          jobProgress.value = 100;
          resolve(job.result || { id: job.result_id });
          return;
        }
        if (job.status === 'failed') {
          const err = new Error(job.error?.message || job.pesan_status || 'Analisis dokumen gagal diproses.');
          err.status = job.error?.status || 500;
          err.detail = job.error?.detail || null;
          reject(err);
          return;
        }

        pollTimer = window.setTimeout(cek, 700);
      } catch (err) {
        reject(err);
      }
    };

    pollTimer = window.setTimeout(cek, 350);
  });
}

async function kirim() {
  if (uploading.value) return;
  alert.value = null;

  if (!validasi()) {
    if (errors.value.judul) judulInput.value?.focus();
    else dropzone.value?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const data = new FormData();
  data.append('judul', form.value.judul.trim());
  data.append('jenis_dokumen', form.value.jenis);
  data.append('abaikan_daftar_pustaka', form.value.abaikanDaftarPustaka ? 'true' : 'false');
  data.append('abaikan_kutipan', form.value.abaikanKutipan ? 'true' : 'false');
  data.append('file', file.value, file.value.name);

  uploading.value = true;
  jobStage.value = asyncUploadSupported.value ? 'uploading' : 'analyzing';
  jobProgress.value = asyncUploadSupported.value ? 10 : 35;
  jobMessage.value = asyncUploadSupported.value
    ? 'Mengunggah berkas & mengekstrak teks dokumen…'
    : 'Mengunggah & menganalisis dokumen (mode sinkron serverless)…';

  try {
    if (!asyncUploadSupported.value) {
      const result = await request('/api/upload', {
        method: 'POST',
        body: data,
        timeout: TIMEOUT_UPLOAD,
      });
      if (!unmounted) {
        jobStage.value = 'completed';
        jobProgress.value = 100;
        navigasiKeHasil(result);
      }
      return;
    }

    const accepted = await request('/api/upload/async', {
      method: 'POST',
      body: data,
      timeout: TIMEOUT_UPLOAD,
    });

    if (accepted?.job_id) {
      jobStage.value = accepted.job_status || 'queued';
      jobProgress.value = Number(accepted.progress) || 20;
      jobMessage.value = accepted.message || 'Memulai analisis dokumen…';
      const result = await pantauJob(accepted.job_id);
      if (!unmounted) navigasiKeHasil(result);
    } else if (accepted?.id) {
      navigasiKeHasil(accepted);
    } else {
      throw new Error('Server tidak mengembalikan ID job atau hasil analisis.');
    }
  } catch (err) {
    stopPolling();
    alert.value = pesanGagal(err);
    uploading.value = false;
    jobStage.value = '';
    jobProgress.value = 0;
    jobMessage.value = '';
  }
}

onBeforeUnmount(() => {
  unmounted = true;
  stopPolling();
});

onMounted(async () => {
  const [subResult, healthResult] = await Promise.allSettled([
    fetchSubscription(),
    health(),
  ]);

  if (healthResult.status === 'fulfilled') {
    const healthInfo = healthResult.value;
    if (healthInfo?.ai_config) {
      simpanRiwayatAktif.value = healthInfo.ai_config.simpan_riwayat !== false;
    }
    if (typeof healthInfo?.async_upload_supported === 'boolean') {
      asyncUploadSupported.value = healthInfo.async_upload_supported;
    }
    if (typeof healthInfo?.storage_persistent === 'boolean') {
      storagePersistent.value = healthInfo.storage_persistent;
    }
    const premMb = Number(healthInfo?.pembayaran?.premium_maks_mb);
    if (premMb >= 1) premiumMaxMb.value = premMb;
  }

  if (subResult.status === 'fulfilled') {
    const subRes = subResult.value;
    if (typeof subRes?.async_upload_supported === 'boolean') {
      asyncUploadSupported.value = subRes.async_upload_supported;
    }
    if (typeof subRes?.storage_persistent === 'boolean') {
      storagePersistent.value = subRes.storage_persistent;
    }
    if (subRes?.subscription) {
      subscription.value = subRes.subscription;
      const mb = Number(subRes.subscription.maks_ukuran_mb);
      if (mb >= 1) maxMb.value = mb;
      const premMb = Number(subRes.subscription.premium_maks_ukuran_mb);
      if (premMb >= 1) premiumMaxMb.value = premMb;
    }
    if (subRes?.user) syncSessionUser(subRes.user);
  } else if (healthResult.status === 'fulfilled') {
    const info = healthResult.value;
    const mb = Number(info?.pembayaran?.free_maks_mb || info?.ai_config?.maks_ukuran_mb);
    if (mb >= 1) maxMb.value = mb;
  }
});
</script>

<template>
  <div class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
    <PageHeader
      eyebrow="Pemeriksaan Dokumen"
      title="Unggah Dokumen Proposal / Laporan Tugas Akhir"
      description="Lengkapi judul dan jenis dokumen, lalu unggah berkas PDF atau DOCX. Sistem akan mengekstrak teks dan menjalankan analisis AI/LLM."
    >
      <template #actions>
        <RouterLink to="/riwayat" :class="btn('secondary', 'md')">
          <FileText class="h-4 w-4" />
          Riwayat Saya
        </RouterLink>
      </template>
    </PageHeader>

    <!-- Langkah -->
    <ol class="mb-6 grid gap-2 sm:grid-cols-4">
      <li
        class="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ring-1 ring-inset transition"
        :class="
          activeStep >= 1
            ? 'bg-brand-50 text-brand-700 ring-brand-100'
            : 'bg-white text-slate-500 ring-slate-200'
        "
      >
        <span
          class="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px]"
          :class="activeStep > 1 ? 'bg-emerald-600 text-white' : 'bg-brand-600 text-white'"
        >1</span>
        Unggah dokumen
      </li>
      <li
        class="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ring-1 ring-inset transition"
        :class="
          activeStep >= 2
            ? 'bg-brand-50 text-brand-700 ring-brand-100'
            : 'bg-white text-slate-500 ring-slate-200'
        "
      >
        <span
          class="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px]"
          :class="activeStep > 2 ? 'bg-emerald-600 text-white' : activeStep === 2 ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600'"
        >2</span>
        Ekstraksi &amp; analisis AI
      </li>
      <li
        class="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ring-1 ring-inset transition"
        :class="
          activeStep >= 3
            ? 'bg-brand-50 text-brand-700 ring-brand-100'
            : 'bg-white text-slate-500 ring-slate-200'
        "
      >
        <span
          class="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px]"
          :class="activeStep > 3 ? 'bg-emerald-600 text-white' : activeStep === 3 ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-600'"
        >3</span>
        Perbandingan korpus
      </li>
      <li
        class="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ring-1 ring-inset transition"
        :class="
          activeStep >= 4
            ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
            : 'bg-white text-slate-500 ring-slate-200'
        "
      >
        <span
          class="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px]"
          :class="activeStep >= 4 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'"
        >4</span>
        Selesai &amp; hasil
      </li>
    </ol>

    <!-- Status kuota & paket -->
    <div
      v-if="subscription"
      class="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm"
      :class="
        subscription.kuota_habis
          ? 'border-rose-200 bg-rose-50/80 text-rose-900'
          : subscription.is_premium
            ? 'border-amber-200 bg-amber-50/70 text-amber-950'
            : 'border-slate-200 bg-white text-slate-700'
      "
    >
      <div class="flex flex-wrap items-center gap-2.5">
        <span :class="badge(subscription.is_premium ? 'amber' : subscription.kuota_habis ? 'rose' : 'blue')">
          <Crown v-if="subscription.is_premium" class="h-3.5 w-3.5" />
          Paket {{ subscription.paket }}
        </span>
        <span v-if="subscription.unlimited" class="text-xs font-medium">
          Pemeriksaan <strong>tanpa batas</strong> &middot; maks. <strong>{{ maxMb }} MB</strong>
          <template v-if="subscription.premium_berakhir">
            &middot; aktif hingga {{ formatDateShort(subscription.premium_berakhir) }}
          </template>
        </span>
        <span v-else class="text-xs font-medium">
          Kuota bulan ini: <strong>{{ subscription.terpakai_bulan_ini }} / {{ subscription.kuota_bulanan }}</strong>
          ({{ subscription.kuota_habis ? 'habis' : `tersisa ${subscription.sisa_kuota}` }})
          &middot; maks. <strong>{{ maxMb }} MB</strong>
        </span>
      </div>
      <RouterLink
        v-if="!subscription.is_premium && !subscription.is_admin"
        to="/langganan"
        :class="btn(subscription.kuota_habis ? 'primary' : 'subtle', 'xs')"
      >
        <Crown class="h-3.5 w-3.5" />
        {{ premiumMaxMb > maxMb ? `Upgrade Premium (Unlimited · ${premiumMaxMb} MB)` : 'Upgrade Premium (Unlimited)' }}
      </RouterLink>
    </div>

    <!-- Info bila mode simpanRiwayat dinonaktifkan Admin -->
    <div
      v-if="!simpanRiwayatAktif"
      class="mb-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs leading-relaxed text-amber-900"
    >
      <Info class="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <p>
        <strong>Mode tanpa penyimpanan riwayat aktif:</strong> Administrator menonaktifkan penyimpanan riwayat
        pemeriksaan. Hasil analisis akan ditampilkan sementara setelah selesai, tidak disimpan permanen di server,
        dan berkas unggahan otomatis dihapus setelah analisis selesai.
      </p>
    </div>

    <!-- Info ringan bila berjalan di mode Serverless (Vercel) -->
    <div
      v-if="!asyncUploadSupported"
      class="mb-6 flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50/80 px-4 py-3 text-xs leading-relaxed text-sky-900"
    >
      <Info class="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
      <p>
        <strong>Mode Serverless (Vercel):</strong> Pemeriksaan berjalan secara sinkron dalam satu permintaan
        dengan batas ukuran unggahan <strong>{{ maxMb }} MB</strong>.
        <template v-if="!storagePersistent">
          Penyimpanan sementara sedang aktif karena database persisten belum terhubung.
        </template>
      </p>
    </div>

    <div class="grid gap-6 lg:grid-cols-12">
      <!-- Form -->
      <section class="card p-5 sm:p-6 lg:col-span-8">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <UploadCloud class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">Form Unggah Dokumen</h2>
            <p class="text-xs text-slate-500">Semua kolom bertanda wajib harus diisi.</p>
          </div>
        </div>

        <form class="mt-6 space-y-6" @submit.prevent="kirim">
          <!-- Judul -->
          <div>
            <label for="judul" class="field-label">
              Judul Dokumen <span class="text-rose-500">*</span>
            </label>
            <input
              id="judul"
              ref="judulInput"
              v-model="form.judul"
              type="text"
              :class="inputClass(submitted && errors.judul)"
              placeholder="Contoh: Sistem Informasi Monitoring Skripsi Berbasis Web"
              maxlength="200"
              autocomplete="off"
              @input="errors.judul = ''"
            />
            <p v-if="submitted && errors.judul" class="field-error">{{ errors.judul }}</p>
            <p v-else class="mt-1.5 text-xs text-slate-500">Gunakan judul yang sesuai dengan isi dokumen.</p>
          </div>

          <!-- Jenis -->
          <div>
            <span class="field-label">Jenis Dokumen <span class="text-rose-500">*</span></span>
            <div class="mt-2 grid gap-3 sm:grid-cols-2">
              <label
                class="flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition"
                :class="
                  form.jenis === 'proposal'
                    ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                "
              >
                <input v-model="form.jenis" type="radio" value="proposal" class="sr-only" />
                <span
                  class="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
                  :class="form.jenis === 'proposal' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'"
                >
                  <FileText class="h-4 w-4" />
                </span>
                <span>
                  <span class="block text-sm font-semibold text-slate-900">Proposal Tugas Akhir</span>
                  <span class="mt-0.5 block text-xs text-slate-500">Tahap perencanaan penelitian.</span>
                </span>
              </label>

              <label
                class="flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition"
                :class="
                  form.jenis === 'laporan'
                    ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                "
              >
                <input v-model="form.jenis" type="radio" value="laporan" class="sr-only" />
                <span
                  class="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
                  :class="form.jenis === 'laporan' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'"
                >
                  <BookOpen class="h-4 w-4" />
                </span>
                <span>
                  <span class="block text-sm font-semibold text-slate-900">Laporan Tugas Akhir</span>
                  <span class="mt-0.5 block text-xs text-slate-500">Hasil penelitian secara lengkap.</span>
                </span>
              </label>
            </div>
          </div>

          <!-- Berkas -->
          <div>
            <span class="field-label">
              Berkas Dokumen <span class="text-rose-500">*</span>
            </span>

            <input
              ref="fileInput"
              type="file"
              class="sr-only"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              @change="pilihFile"
            />

            <div
              v-if="!file"
              ref="dropzone"
              role="button"
              tabindex="0"
              class="mt-2 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              :class="
                dragging
                  ? 'border-brand-500 bg-brand-50'
                  : submitted && errors.file
                    ? 'border-rose-300 bg-rose-50/40'
                    : 'border-slate-300 bg-slate-50/60 hover:border-brand-400 hover:bg-brand-50/40'
              "
              @click="bukaPemilih"
              @keydown.enter.prevent="bukaPemilih"
              @keydown.space.prevent="bukaPemilih"
              @dragenter.prevent="dragging = true"
              @dragover.prevent="dragging = true"
              @dragleave.prevent="dragging = false"
              @drop.prevent="saatDrop"
            >
              <span
                class="grid h-12 w-12 place-items-center rounded-2xl transition"
                :class="dragging ? 'bg-brand-600 text-white' : 'bg-white text-brand-600 shadow-sm ring-1 ring-slate-200'"
              >
                <CloudUpload class="h-6 w-6" />
              </span>
              <p class="mt-4 text-sm font-semibold text-slate-800">
                {{ dragging ? 'Lepaskan berkas di sini' : 'Tarik dan lepas berkas di sini' }}
              </p>
              <p class="mt-1 text-xs text-slate-500">
                atau <span class="font-semibold text-brand-700">klik untuk memilih berkas</span>
              </p>
              <p class="mt-3 text-[11px] text-slate-400">
                PDF atau DOCX &middot; maksimal {{ maxMb }} MB
              </p>
            </div>

            <div v-else class="mt-2 flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4">
              <FileTypeIcon :filename="file.name" />
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-semibold text-slate-900">{{ file.name }}</p>
                <p class="mt-0.5 text-xs text-slate-500">
                  {{ formatBytes(file.size) }} &middot; {{ extensionOf(file.name).toUpperCase() }}
                </p>
                <p v-if="fileError" class="mt-1 text-xs font-medium text-rose-600">{{ fileError }}</p>
                <p v-else class="mt-1 flex items-center gap-1 text-xs font-medium text-emerald-600">
                  <CheckCircle2 class="h-3.5 w-3.5" />
                  Berkas siap diperiksa
                </p>
              </div>
              <button
                type="button"
                class="grid h-9 w-9 place-items-center rounded-xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                title="Hapus berkas"
                aria-label="Hapus berkas"
                @click="hapusFile"
              >
                <X class="h-4 w-4" />
              </button>
            </div>

            <p v-if="submitted && errors.file && file" class="field-error">{{ errors.file }}</p>

            <div class="mt-3 flex flex-wrap gap-2">
              <button v-if="file" type="button" :class="btn('secondary', 'sm')" @click="bukaPemilih">
                <CloudUpload class="h-3.5 w-3.5" />
                Ganti berkas
              </button>
              <button v-if="file" type="button" :class="btn('danger-soft', 'sm')" @click="hapusFile">
                <Trash2 class="h-3.5 w-3.5" />
                Hapus
              </button>
            </div>
          </div>

          <!-- Opsi pengecualian analisis -->
          <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <p class="text-xs font-bold uppercase tracking-wide text-slate-500">
              Opsi Pengecualian (Kurangi False Positive)
            </p>
            <div class="mt-3 grid gap-3 sm:grid-cols-2">
              <label class="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 transition hover:border-brand-300">
                <input
                  v-model="form.abaikanDaftarPustaka"
                  type="checkbox"
                  class="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  :disabled="uploading"
                />
                <span>
                  <span class="block text-xs font-semibold text-slate-800">Abaikan Daftar Pustaka</span>
                  <span class="mt-0.5 block text-[11px] leading-relaxed text-slate-500">
                    Pangkas bagian Daftar Pustaka / Referensi saat menghitung kemiripan.
                  </span>
                </span>
              </label>
              <label class="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 transition hover:border-brand-300">
                <input
                  v-model="form.abaikanKutipan"
                  type="checkbox"
                  class="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  :disabled="uploading"
                />
                <span>
                  <span class="block text-xs font-semibold text-slate-800">Abaikan Kutipan Langsung</span>
                  <span class="mt-0.5 block text-[11px] leading-relaxed text-slate-500">
                    Kecualikan teks di dalam tanda petik (&ldquo;&hellip;&rdquo;) agar kutipan sah tidak ditandai.
                  </span>
                </span>
              </label>
            </div>
          </div>

          <UiAlert
            v-if="alert"
            :variant="alert.variant"
            :title="alert.title"
            :message="alert.message"
            dismissible
            @close="alert = null"
          >
            <RouterLink
              v-if="alert.login"
              to="/login?redirect=/upload"
              class="mt-2 inline-flex text-sm font-semibold underline"
            >
              Masuk kembali
            </RouterLink>
            <RouterLink
              v-if="alert.upgrade"
              to="/langganan"
              :class="btn('primary', 'xs', 'mt-3')"
            >
              <Crown class="h-3.5 w-3.5" />
              Lihat Paket Premium
            </RouterLink>
          </UiAlert>

          <div
            v-if="uploading"
            class="rounded-2xl border border-brand-200 bg-brand-50/70 p-4"
            role="status"
            aria-live="polite"
          >
            <div class="flex items-center justify-between gap-2 text-xs font-semibold text-brand-800">
              <span class="flex items-center gap-2">
                <Loader2 class="h-3.5 w-3.5 animate-spin text-brand-600" />
                {{ jobMessage || 'Memproses dokumen…' }}
              </span>
              <span>{{ jobProgress }}%</span>
            </div>
            <div class="mt-2 h-2 overflow-hidden rounded-full bg-brand-100">
              <div
                class="h-full rounded-full bg-brand-600 transition-all duration-300"
                :style="{ width: `${jobProgress}%` }"
              ></div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
            <button type="submit" :class="btn('primary', 'md')" :disabled="uploading">
              <Loader2 v-if="uploading" class="h-4 w-4 animate-spin" />
              <Sparkles v-else class="h-4 w-4" />
              {{ uploading ? 'Menganalisis dokumen…' : 'Analisis Dokumen' }}
            </button>
            <button type="button" :class="btn('secondary', 'md')" :disabled="uploading" @click="resetForm">
              Reset
            </button>
            <p v-if="uploading" class="text-xs text-slate-500">
              Progres diperbarui otomatis dari server.
            </p>
          </div>
        </form>
      </section>

      <!-- Sidebar -->
      <aside class="space-y-6 lg:col-span-4">
        <div class="card p-5">
          <div class="flex items-center gap-2">
            <span class="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-600">
              <Info class="h-4 w-4" />
            </span>
            <h2 class="text-sm font-bold text-slate-900">Ketentuan Dokumen</h2>
          </div>
          <ul class="mt-4 space-y-3 text-sm text-slate-600">
            <li class="flex items-start gap-2.5">
              <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              Format <strong class="font-semibold text-slate-800">PDF atau DOCX</strong>.
            </li>
            <li class="flex items-start gap-2.5">
              <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              Ukuran maksimal <strong class="font-semibold text-slate-800">{{ maxMb }} MB</strong> per dokumen.
            </li>
            <li class="flex items-start gap-2.5">
              <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              Teks harus dapat diekstrak. Dokumen hasil pindai (gambar) tidak dapat dianalisis.
            </li>
            <li class="flex items-start gap-2.5">
              <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              Minimal 10 kata agar dokumen layak dianalisis.
            </li>
          </ul>
        </div>

        <div class="card bg-gradient-to-br from-brand-50 via-white to-cyan-50 p-5">
          <div class="flex items-center gap-2">
            <ShieldCheck class="h-5 w-5 text-brand-600" />
            <h2 class="text-sm font-bold text-slate-900">Catatan Penting</h2>
          </div>
          <ul class="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li class="flex gap-2.5">
              <LockKeyhole class="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
              Dokumen hanya dapat diakses oleh pemiliknya dan Administrator.
            </li>
            <li class="flex gap-2.5">
              <Sparkles class="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
              Analisis memerlukan layanan AI/LLM yang aktif dan koneksi internet.
            </li>
            <li class="flex gap-2.5">
              <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
              Hasil bersifat indikasi awal, bukan keputusan akhir tentang plagiarisme.
            </li>
          </ul>
        </div>

        <div class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-800">
          <p class="font-semibold">Privasi dokumen</p>
          <p class="mt-1">
            Teks dokumen dikirim ke penyedia layanan AI yang dikonfigurasi Administrator.
            Hindari mengunggah dokumen yang tidak boleh diproses pihak ketiga.
          </p>
        </div>
      </aside>
    </div>
  </div>
</template>
