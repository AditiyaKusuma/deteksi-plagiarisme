<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import {
  Activity,
  RotateCcw,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Link2,
  Loader2,
  Plug,
  Save,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import StatCard from '@/components/StatCard.vue';
import UiAlert from '@/components/UiAlert.vue';
import { request, errorMessage } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { btn, badge, inputClass } from '@/lib/ui';

const MODEL_SUGGESTIONS = {
  openai: ['gpt-4o-mini', 'gpt-4o', 'llama-3.3-70b-versatile'],
  gemini: ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro'],
  anthropic: ['claude-3-5-haiku-latest', 'claude-3-5-sonnet-latest'],
  mistral: ['mistral-small-latest', 'mistral-large-latest'],
  ollama: ['llama3.1:8b', 'qwen2.5:7b', 'mistral:7b'],
  lainnya: ['llama-3.3-70b-versatile', 'deepseek-chat'],
};

const PROVIDER_LABELS = {
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Claude',
  mistral: 'Mistral AI',
  ollama: 'Ollama (lokal)',
  lainnya: 'Penyedia lainnya',
};

const ENDPOINT_SUGGESTIONS = {
  openai: 'https://api.openai.com/v1/chat/completions',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1/messages',
  mistral: 'https://api.mistral.ai/v1/chat/completions',
  ollama: 'http://localhost:11434/v1/chat/completions',
  lainnya: 'https://api.groq.com/openai/v1/chat/completions',
};

const DEFAULT_CONFIG = {
  aktif: true,
  penyedia: 'openai',
  model: 'gpt-4o-mini',
  endpoint: 'https://api.openai.com/v1/chat/completions',
  apiKey: '',
  apiKey_tersimpan: false,
  suhu: 0.2,
  maxToken: 4096,
  timeout: 60,
  ambangTinggi: 50,
  ambangSedang: 20,
  maksUkuran: 100,
  simpanRiwayat: true,
  tampilSumber: true,
  koreksiOtomatis: false,
  diperbarui: null,
  diperbaruiOleh: null,
};

const form = reactive({
  aktif: true,
  penyedia: 'openai',
  model: '',
  endpoint: '',
  apiKey: '',
  suhu: 0.2,
  maxToken: 4096,
  timeout: 60,
  ambangTinggi: 50,
  ambangSedang: 20,
  maksUkuran: 100,
  simpanRiwayat: true,
  tampilSumber: true,
  koreksiOtomatis: false,
});

const isDev = import.meta.env.DEV;
const isVercel = ref(false);
const loading = ref(true);
const saving = ref(false);
const testing = ref(false);
const showApiKey = ref(false);
const touched = ref(false);
const simulateFailure = ref(false);
const savedConfig = ref(null);
const apiKeyStored = ref(false);
const connectionStatus = ref(null);
const alert = ref(null);
const alertRef = ref(null);

function numberOr(value, fallback) {
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function providerLabel(key) {
  return PROVIDER_LABELS[key] || key || '—';
}

function fromServer(config, stored) {
  const source = config || {};
  return {
    aktif: source.aktif === true,
    penyedia: source.penyedia || 'openai',
    model: source.model || '',
    endpoint: source.endpoint || '',
    apiKey: source.apiKey || '',
    apiKeyTersimpan: source.apiKey_tersimpan === true,
    suhu: source.suhu,
    maxToken: source.maxToken,
    timeout: source.timeout,
    ambangTinggi: source.ambangTinggi,
    ambangSedang: source.ambangSedang,
    maksUkuran: source.maksUkuran,
    simpanRiwayat: source.simpanRiwayat !== false,
    tampilSumber: source.tampilSumber !== false,
    koreksiOtomatis: source.koreksiOtomatis === true,
    diperbarui: stored ? source.diperbarui || null : null,
    diperbaruiOleh: source.diperbarui_oleh || null,
  };
}

function applyConfig(config) {
  form.aktif = config.aktif !== false;
  form.penyedia = config.penyedia || 'openai';
  form.model = config.model || '';
  form.endpoint = config.endpoint || '';
  form.apiKey = config.apiKey || '';
  form.suhu = config.suhu != null ? config.suhu : 0.2;
  form.maxToken = config.maxToken != null ? config.maxToken : 4096;
  form.timeout = config.timeout != null ? config.timeout : 60;
  form.ambangTinggi = config.ambangTinggi != null ? config.ambangTinggi : 50;
  form.ambangSedang = config.ambangSedang != null ? config.ambangSedang : 20;
  form.maksUkuran = config.maksUkuran != null ? config.maksUkuran : 10;
  form.simpanRiwayat = config.simpanRiwayat !== false;
  form.tampilSumber = config.tampilSumber !== false;
  form.koreksiOtomatis = config.koreksiOtomatis === true;
  apiKeyStored.value = config.apiKeyTersimpan === true || String(config.apiKey || '').length > 0;
  touched.value = false;
}

function showAlert(variant, title, messages) {
  alert.value = {
    variant,
    title,
    messages: (Array.isArray(messages) ? messages : [messages]).filter(Boolean),
  };
  nextTick(() => alertRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
}

function isLoopbackUrl(rawUrl) {
  try {
    const host = new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
    return (
      host === 'localhost'
      || host === '127.0.0.1'
      || host === '0.0.0.0'
      || host === '::1'
      || host === '[::1]'
      || host.endsWith('.localhost')
      || /^127\./.test(host)
    );
  } catch {
    return false;
  }
}

const modelSuggestions = computed(() => MODEL_SUGGESTIONS[form.penyedia] || []);

const validation = computed(() => {
  const model = String(form.model || '').trim();
  const endpoint = String(form.endpoint || '').trim();
  const key = String(form.apiKey || '').trim();
  const online = form.penyedia !== 'ollama';
  const useStored = apiKeyStored.value && (key === '' || key.charAt(0) === '*');

  const temperatureRaw = form.suhu;
  const temperature = numberOr(temperatureRaw, -1);
  const maxToken = numberOr(form.maxToken, 0);
  const timeout = numberOr(form.timeout, 0);
  const maxSize = numberOr(form.maksUkuran, 0);
  const high = numberOr(form.ambangTinggi, -1);
  const medium = numberOr(form.ambangSedang, -1);
  const loopbackDiCloud = isVercel.value && isLoopbackUrl(endpoint);

  const fields = {
    penyedia: !form.penyedia,
    model: model.length < 2,
    endpoint: !/^https?:\/\/[^\s]+$/i.test(endpoint) || loopbackDiCloud,
    apiKey: online && !useStored && key.length < 8,
    suhu:
      temperatureRaw === '' ||
      temperatureRaw === null ||
      Number.isNaN(Number(temperatureRaw)) ||
      temperature < 0 ||
      temperature > 1,
    maxToken: maxToken < 256 || maxToken > 32000,
    timeout: timeout < 5 || timeout > 120,
    maksUkuran: maxSize < 1 || maxSize > 100,
    ambangTinggi: !(high >= 1 && high <= 100),
    ambangSedang: !(medium >= 0 && medium <= 100 && medium < high),
  };

  const messages = [];
  if (fields.penyedia) messages.push('Penyedia layanan wajib dipilih.');
  if (fields.model) messages.push('Nama model wajib diisi (minimal 2 karakter).');
  if (loopbackDiCloud) {
    messages.push('Endpoint lokal (localhost/127.0.0.1) tidak dapat dijangkau dari server cloud Vercel. Gunakan Google Gemini, OpenAI, atau Groq.');
  } else if (fields.endpoint) {
    messages.push('Alamat API harus berupa URL http/https yang valid.');
  }
  if (fields.apiKey) {
    messages.push('API Key wajib diisi minimal 8 karakter untuk penyedia layanan daring.');
  }
  if (fields.suhu) messages.push('Suhu harus berada pada rentang 0 sampai 1.');
  if (fields.maxToken) messages.push('Batas maksimal token harus antara 256 dan 32.000.');
  if (fields.timeout) messages.push('Waktu tunggu harus antara 5 dan 120 detik.');
  if (fields.maksUkuran) messages.push('Ukuran maksimal dokumen harus antara 1 dan 100 MB.');
  if (fields.ambangTinggi) messages.push('Ambang batas tinggi harus antara 1 dan 100.');
  if (fields.ambangSedang) {
    messages.push('Ambang batas sedang harus lebih kecil daripada ambang batas tinggi.');
  }

  return { fields, messages };
});

const fieldErrors = computed(() => validation.value.fields);

const isConfigured = computed(() => Boolean(savedConfig.value && savedConfig.value.diperbarui));

const serviceStatus = computed(() => {
  if (loading.value) return { label: '—', tone: 'slate' };
  if (isConfigured.value && savedConfig.value.aktif !== false) {
    return { label: 'Layanan AI Aktif', tone: 'emerald' };
  }
  if (isConfigured.value) return { label: 'Layanan AI Nonaktif', tone: 'slate' };
  return { label: 'Belum Dikonfigurasi', tone: 'amber' };
});

const configStatus = computed(() => {
  if (loading.value) return { label: '—', tone: 'slate' };
  if (isConfigured.value) return { label: 'Tersimpan', tone: 'emerald' };
  return { label: 'Bawaan', tone: 'slate' };
});

const connectionBadge = computed(() => {
  if (connectionStatus.value === 'Terhubung') return { label: 'Terhubung', tone: 'emerald' };
  if (connectionStatus.value === 'Tidak terhubung') return { label: 'Tidak terhubung', tone: 'rose' };
  return { label: 'Belum diuji', tone: 'slate' };
});

const statProvider = computed(() =>
  savedConfig.value?.penyedia ? providerLabel(savedConfig.value.penyedia) : '—',
);
const statModel = computed(() => savedConfig.value?.model || '—');
const statConnection = computed(() =>
  loading.value ? '—' : connectionStatus.value || 'Belum diuji',
);
const statUpdated = computed(() => {
  if (loading.value) return '—';
  return isConfigured.value ? formatDateTimeShort(savedConfig.value.diperbarui) : 'Belum pernah disimpan';
});
const updatedBy = computed(() => savedConfig.value?.diperbaruiOleh || '—');

const keyHint = computed(() => {
  if (loading.value) {
    return {
      tone: 'emerald',
      title: 'Kunci disimpan di server',
      text: 'API Key dikirim hanya saat kamu menyimpan, disimpan di database server, dan tidak pernah dibaca kembali secara utuh oleh peramban.',
    };
  }
  if (apiKeyStored.value) {
    return {
      tone: 'emerald',
      title: 'Kunci API tersimpan di server',
      text: 'Biarkan kolom di atas apa adanya untuk tetap memakai kunci lama, atau isi dengan kunci baru (minimal 8 karakter) untuk menggantinya.',
    };
  }
  return {
    tone: 'amber',
    title: 'Belum ada kunci tersimpan',
    text: 'Isi kolom API Key (minimal 8 karakter); kunci dikirim ke server dan tidak pernah dibalas kembali ke peramban.',
  };
});

async function loadConfig() {
  loading.value = true;

  try {
    const response = await request('/api/admin/ai-config');
    isVercel.value = Boolean(response?.is_vercel);
    const config = fromServer(response?.config, response?.tersimpan === true);
    applyConfig(config);
    savedConfig.value = { ...config };
    connectionStatus.value = null;
  } catch (err) {
    applyConfig({ ...DEFAULT_CONFIG, apiKey: '' });
    savedConfig.value = null;
    connectionStatus.value = null;
    showAlert('danger', 'Gagal memuat konfigurasi dari server', [
      errorMessage(err),
      'Form diisi dengan nilai bawaan; perubahan hanya akan terpakai bila penyimpanan berhasil.',
    ]);
  } finally {
    loading.value = false;
  }
}

function onProviderChange() {
  const suggestion = ENDPOINT_SUGGESTIONS[form.penyedia];
  if (suggestion && !String(form.endpoint || '').trim()) form.endpoint = suggestion;
}

function payloadFromForm() {
  return {
    aktif: form.aktif,
    penyedia: form.penyedia,
    model: String(form.model || '').trim(),
    endpoint: String(form.endpoint || '').trim(),
    apiKey: form.apiKey,
    suhu: numberOr(form.suhu, 0.2),
    maxToken: numberOr(form.maxToken, 4096),
    timeout: numberOr(form.timeout, 60),
    ambangTinggi: numberOr(form.ambangTinggi, 50),
    ambangSedang: numberOr(form.ambangSedang, 20),
    maksUkuran: numberOr(form.maksUkuran, 10),
    simpanRiwayat: form.simpanRiwayat,
    tampilSumber: form.tampilSumber,
    koreksiOtomatis: form.koreksiOtomatis,
  };
}

async function saveConfig() {
  alert.value = null;
  touched.value = true;

  if (validation.value.messages.length) {
    showAlert('danger', 'Konfigurasi tidak valid', validation.value.messages);
    return;
  }

  saving.value = true;

  try {
    if (simulateFailure.value) {
      throw new Error('Permintaan penyimpanan dibatalkan (alat bantu demo).');
    }

    const response = await request('/api/admin/ai-config', {
      method: 'POST',
      body: payloadFromForm(),
    });

    const saved = fromServer(response?.config, true);
    applyConfig(saved);
    savedConfig.value = { ...saved };
    connectionStatus.value = null;

    showAlert('success', 'Konfigurasi berhasil disimpan', [
      saved.aktif === false
        ? 'Layanan AI saat ini nonaktif, sehingga pemeriksaan dokumen tidak dapat dijalankan.'
        : `Pemeriksaan dokumen akan memakai model ${saved.model} dari ${providerLabel(saved.penyedia)}.`,
    ]);
  } catch (err) {
    showAlert('danger', 'Konfigurasi gagal disimpan', [
      `Perubahan belum tersimpan di server. ${errorMessage(err)} Silakan lakukan penyimpanan kembali.`,
    ]);
  } finally {
    saving.value = false;
  }
}

async function testConnection() {
  alert.value = null;

  if (savedConfig.value && savedConfig.value.aktif === false) {
    showAlert('danger', 'Layanan AI sedang nonaktif', [
      'Aktifkan layanan AI lalu simpan konfigurasi terlebih dahulu sebelum menguji koneksi.',
    ]);
    return;
  }

  testing.value = true;

  try {
    const activeTimeoutSec = Math.max(
      numberOr(savedConfig.value?.timeout, 0),
      numberOr(form.timeout, 60),
    );
    const requestTimeoutMs = Math.max(45000, Math.round((activeTimeoutSec + 15) * 1000));
    const response = await request('/api/admin/ai-config/test', {
      method: 'POST',
      timeout: requestTimeoutMs,
    });

    connectionStatus.value = 'Terhubung';
    showAlert('success', 'Uji koneksi berhasil', [
      `Layanan AI merespons pada ${formatDateTimeShort(new Date().toISOString())}. ${
        response?.catatan || ''
      }`,
    ]);
  } catch (err) {
    connectionStatus.value = 'Tidak terhubung';
    showAlert('danger', 'Uji koneksi gagal', [
      `${errorMessage(err)} Periksa API Key, alamat API, dan koneksi internet aplikasi.`,
    ]);
  } finally {
    testing.value = false;
  }
}

function resetDefaults() {
  alert.value = null;
  const defaults = { ...DEFAULT_CONFIG };

  if (savedConfig.value) {
    defaults.apiKey = savedConfig.value.apiKey;
    defaults.apiKeyTersimpan = savedConfig.value.apiKeyTersimpan;
  }

  applyConfig(defaults);
  connectionStatus.value = null;
  savedConfig.value = null;
  showAlert('success', 'Form dikembalikan ke konfigurasi bawaan', [
    'Perubahan belum tersimpan di server. Klik Simpan Konfigurasi untuk menerapkan.',
  ]);
}

onMounted(loadConfig);
</script>

<template>
  <div>
    <PageHeader
      eyebrow="Panel Admin"
      title="Pengaturan Layanan AI"
      description="Konfigurasi layanan AI/LLM yang digunakan sistem untuk menganalisis dokumen pengguna."
    >
      <template #actions>
        <span :class="badge(serviceStatus.tone, 'px-3 py-1.5')">
          <Sparkles class="h-3.5 w-3.5" />
          {{ serviceStatus.label }}
        </span>
      </template>
    </PageHeader>

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Penyedia Layanan"
        :value="statProvider"
        hint="Penyedia AI yang tersimpan pada server."
        :icon="Database"
        tone="blue"
        :loading="loading"
      />
      <StatCard
        label="Model Aktif"
        :value="statModel"
        hint="Model yang dipakai untuk analisis dokumen."
        :icon="Sparkles"
        tone="violet"
        :loading="loading"
      />
      <StatCard
        label="Status Koneksi"
        :value="statConnection"
        hint="Hasil uji koneksi terakhir pada sesi ini."
        :icon="Activity"
        tone="emerald"
        :loading="loading"
      />
      <StatCard
        label="Terakhir Diperbarui"
        :value="statUpdated"
        :hint="`Diperbarui oleh: ${updatedBy}`"
        :icon="SlidersHorizontal"
        tone="amber"
        :loading="loading"
      />
    </div>

    <div v-if="alert" ref="alertRef" class="mt-5">
      <UiAlert
        :variant="alert.variant"
        :title="alert.title"
        dismissible
        @close="alert = null"
      >
        <ul class="mt-1 list-disc space-y-1 pl-4 text-sm leading-relaxed">
          <li v-for="(message, index) in alert.messages" :key="index">{{ message }}</li>
        </ul>
      </UiAlert>
    </div>

    <div class="mt-6 grid gap-6 lg:grid-cols-12">
      <!-- Form -->
      <section class="card overflow-hidden lg:col-span-8">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div class="flex items-center gap-2">
            <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
              <SlidersHorizontal class="h-5 w-5" />
            </span>
            <h2 class="text-sm font-bold text-slate-900">Form Konfigurasi Layanan AI</h2>
          </div>

          <label class="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              v-model="form.aktif"
              type="checkbox"
              class="peer sr-only"
              :disabled="loading || saving"
            />
            <span
              class="relative h-6 w-11 rounded-full bg-slate-200 transition peer-checked:bg-emerald-500 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-600 peer-focus-visible:ring-offset-2"
            >
              <span
                class="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition"
                :class="form.aktif ? 'translate-x-5' : ''"
              ></span>
            </span>
            Aktifkan layanan AI/LLM
          </label>
        </div>

        <form class="space-y-6 px-5 py-5 sm:px-6" novalidate @submit.prevent="saveConfig">
          <!-- Identitas layanan -->
          <div>
            <h3 class="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Link2 class="h-4 w-4 text-brand-600" />
              Identitas Layanan
            </h3>

            <div class="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <label for="penyedia" class="field-label">
                  Penyedia Layanan AI <span class="text-rose-500">*</span>
                </label>
                <select
                  id="penyedia"
                  v-model="form.penyedia"
                  :class="inputClass(touched && fieldErrors.penyedia)"
                  :disabled="loading"
                  @change="onProviderChange"
                >
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="mistral">Mistral AI</option>
                  <option value="ollama">Ollama (lokal)</option>
                  <option value="lainnya">Penyedia lainnya</option>
                </select>
                <p v-if="touched && fieldErrors.penyedia" class="field-error">
                  Penyedia layanan wajib dipilih.
                </p>
              </div>

              <div>
                <label for="model" class="field-label">
                  Nama Model <span class="text-rose-500">*</span>
                </label>
                <input
                  id="model"
                  v-model="form.model"
                  type="text"
                  list="daftar-model"
                  maxlength="80"
                  :class="inputClass(touched && fieldErrors.model)"
                  placeholder="Contoh: gpt-4o-mini"
                  :disabled="loading"
                />
                <datalist id="daftar-model">
                  <option v-for="item in modelSuggestions" :key="item" :value="item"></option>
                </datalist>
                <p v-if="touched && fieldErrors.model" class="field-error">
                  Nama model wajib diisi (minimal 2 karakter).
                </p>
                <p v-else class="mt-1.5 text-xs text-slate-500">
                  Model yang dipakai untuk menganalisis indikasi plagiarisme.
                </p>
              </div>
            </div>

            <div class="mt-4">
              <label for="endpoint" class="field-label">
                Alamat API (Endpoint) <span class="text-rose-500">*</span>
              </label>
              <div class="relative">
                <Link2 class="pointer-events-none absolute left-3.5 top-1/2 mt-0.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="endpoint"
                  v-model="form.endpoint"
                  type="url"
                  :class="inputClass(touched && fieldErrors.endpoint, 'pl-10')"
                  placeholder="https://api.contoh.com/v1/analyze"
                  :disabled="loading"
                />
              </div>
              <p v-if="touched && fieldErrors.endpoint" class="field-error">
                {{ isVercel && isLoopbackUrl(form.endpoint)
                  ? 'Endpoint lokal (localhost/127.0.0.1) tidak dapat dijangkau dari Vercel. Gunakan penyedia cloud seperti Google Gemini atau Groq.'
                  : 'Alamat API harus berupa URL http/https yang valid.' }}
              </p>
              <p v-else class="mt-1.5 text-xs text-slate-500">
                Rekomendasi gratis untuk cloud/Vercel: Google Gemini (<code class="text-[11px]">https://generativelanguage.googleapis.com/v1beta</code>) atau Groq (<code class="text-[11px]">https://api.groq.com/openai/v1/chat/completions</code>).
              </p>
            </div>

            <div class="mt-4">
              <label for="apiKey" class="field-label">API Key</label>
              <div class="relative">
                <KeyRound class="pointer-events-none absolute left-3.5 top-1/2 mt-0.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="apiKey"
                  v-model="form.apiKey"
                  :type="showApiKey ? 'text' : 'password'"
                  autocomplete="off"
                  spellcheck="false"
                  :class="inputClass(touched && fieldErrors.apiKey, 'pl-10 pr-11')"
                  placeholder="Masukkan API Key layanan AI"
                  :disabled="loading"
                />
                <button
                  type="button"
                  class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                  :aria-label="showApiKey ? 'Sembunyikan API Key' : 'Tampilkan API Key'"
                  @click="showApiKey = !showApiKey"
                >
                  <EyeOff v-if="showApiKey" class="h-4 w-4" />
                  <Eye v-else class="h-4 w-4" />
                </button>
              </div>
              <p v-if="touched && fieldErrors.apiKey" class="field-error">
                API Key minimal 8 karakter untuk penyedia layanan daring.
              </p>

              <div
                class="mt-2 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ring-1 ring-inset"
                :class="keyHint.tone === 'emerald'
                  ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                  : 'bg-amber-50 text-amber-800 ring-amber-200'"
              >
                <p class="font-semibold">{{ keyHint.title }}</p>
                <p class="mt-0.5">{{ keyHint.text }}</p>
              </div>
            </div>
          </div>

          <!-- Parameter analisis -->
          <div class="border-t border-slate-100 pt-5">
            <h3 class="flex items-center gap-2 text-sm font-bold text-slate-900">
              <SlidersHorizontal class="h-4 w-4 text-brand-600" />
              Parameter Analisis
            </h3>

            <div class="mt-3 grid gap-4 sm:grid-cols-3">
              <div>
                <label for="suhu" class="field-label">Suhu (Temperature)</label>
                <input
                  id="suhu"
                  v-model.number="form.suhu"
                  type="number"
                  min="0"
                  max="1"
                  step="0.1"
                  :class="inputClass(touched && fieldErrors.suhu)"
                  :disabled="loading"
                />
                <p v-if="touched && fieldErrors.suhu" class="field-error">
                  Suhu harus berada pada rentang 0 sampai 1.
                </p>
                <p v-else class="mt-1.5 text-xs text-slate-500">0 = konsisten, 1 = lebih bervariasi.</p>
              </div>

              <div>
                <label for="maxToken" class="field-label">Batas Maksimal Token</label>
                <input
                  id="maxToken"
                  v-model.number="form.maxToken"
                  type="number"
                  min="256"
                  max="32000"
                  step="256"
                  :class="inputClass(touched && fieldErrors.maxToken)"
                  :disabled="loading"
                />
                <p v-if="touched && fieldErrors.maxToken" class="field-error">
                  Batas token harus antara 256 dan 32.000.
                </p>
                <p v-else class="mt-1.5 text-xs text-slate-500">256–32.000 token per permintaan.</p>
              </div>

              <div>
                <label for="timeout" class="field-label">Waktu Tunggu (detik)</label>
                <input
                  id="timeout"
                  v-model.number="form.timeout"
                  type="number"
                  min="5"
                  max="120"
                  step="5"
                  :class="inputClass(touched && fieldErrors.timeout)"
                  :disabled="loading"
                />
                <p v-if="touched && fieldErrors.timeout" class="field-error">
                  Waktu tunggu harus antara 5 dan 120 detik.
                </p>
                <p v-else class="mt-1.5 text-xs text-slate-500">5–120 detik sebelum dinyatakan gagal.</p>
              </div>
            </div>

            <div class="mt-4 grid gap-4 sm:grid-cols-3">
              <div>
                <label for="ambangTinggi" class="field-label">Ambang Batas Tinggi (≥)</label>
                <div class="relative">
                  <input
                    id="ambangTinggi"
                    v-model.number="form.ambangTinggi"
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    :class="inputClass(touched && fieldErrors.ambangTinggi, 'pr-10')"
                    :disabled="loading"
                  />
                  <span class="pointer-events-none absolute right-3.5 top-1/2 mt-0.5 -translate-y-1/2 text-sm text-slate-400">%</span>
                </div>
                <p v-if="touched && fieldErrors.ambangTinggi" class="field-error">
                  Ambang batas tinggi harus antara 1 dan 100.
                </p>
              </div>

              <div>
                <label for="ambangSedang" class="field-label">Ambang Batas Sedang (≥)</label>
                <div class="relative">
                  <input
                    id="ambangSedang"
                    v-model.number="form.ambangSedang"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    :class="inputClass(touched && fieldErrors.ambangSedang, 'pr-10')"
                    :disabled="loading"
                  />
                  <span class="pointer-events-none absolute right-3.5 top-1/2 mt-0.5 -translate-y-1/2 text-sm text-slate-400">%</span>
                </div>
                <p v-if="touched && fieldErrors.ambangSedang" class="field-error">
                  Ambang sedang harus lebih kecil daripada ambang tinggi.
                </p>
              </div>

              <div>
                <label for="maksUkuran" class="field-label">Ukuran Maks. Dokumen</label>
                <div class="relative">
                  <input
                    id="maksUkuran"
                    v-model.number="form.maksUkuran"
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    :class="inputClass(touched && fieldErrors.maksUkuran, 'pr-12')"
                    :disabled="loading"
                  />
                  <span class="pointer-events-none absolute right-3.5 top-1/2 mt-0.5 -translate-y-1/2 text-sm text-slate-400">MB</span>
                </div>
                <p v-if="touched && fieldErrors.maksUkuran" class="field-error">
                  Ukuran maksimal dokumen harus antara 1 dan 100 MB.
                </p>
              </div>
            </div>
          </div>

          <!-- Opsi -->
          <div class="border-t border-slate-100 pt-5">
            <h3 class="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Wrench class="h-4 w-4 text-brand-600" />
              Opsi Pemrosesan
            </h3>

            <div class="mt-3 space-y-2.5">
              <label class="flex items-start gap-2.5 text-sm text-slate-600">
                <input
                  v-model="form.simpanRiwayat"
                  type="checkbox"
                  class="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                Simpan hasil pemeriksaan ke riwayat pengguna
              </label>
              <label class="flex items-start gap-2.5 text-sm text-slate-600">
                <input
                  v-model="form.tampilSumber"
                  type="checkbox"
                  class="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                Tampilkan daftar sumber kemiripan pada hasil analisis
              </label>
              <label class="flex items-start gap-2.5 text-sm text-slate-600">
                <input
                  v-model="form.koreksiOtomatis"
                  type="checkbox"
                  class="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                Periksa ulang otomatis bila hasil analisis tidak lengkap
              </label>
            </div>
          </div>

          <div class="flex flex-wrap gap-2 border-t border-slate-100 pt-5">
            <button type="submit" :class="btn('primary', 'md')" :disabled="loading || saving">
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
              <Save v-else class="h-4 w-4" />
              {{ saving ? 'Menyimpan…' : 'Simpan Konfigurasi' }}
            </button>
            <button
              type="button"
              :class="btn('secondary', 'md')"
              :disabled="testing || loading"
              @click="testConnection"
            >
              <Loader2 v-if="testing" class="h-4 w-4 animate-spin" />
              <Plug v-else class="h-4 w-4" />
              {{ testing ? 'Menguji…' : 'Uji Koneksi' }}
            </button>
            <button
              type="button"
              :class="btn('danger-soft', 'md', 'ml-auto')"
              :disabled="saving || loading"
              @click="resetDefaults"
            >
              <RotateCcw class="h-4 w-4" />
              Kembalikan Bawaan
            </button>
          </div>
        </form>
      </section>

      <!-- Sidebar -->
      <aside class="space-y-6 lg:col-span-4">
        <div class="card p-5">
          <div class="flex items-center gap-2">
            <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
              <Activity class="h-5 w-5" />
            </span>
            <h2 class="text-sm font-bold text-slate-900">Status Layanan</h2>
          </div>

          <dl class="mt-4 space-y-3 text-sm">
            <div class="flex items-center justify-between gap-3">
              <dt class="text-slate-500">Status konfigurasi</dt>
              <dd><span :class="badge(configStatus.tone)">{{ configStatus.label }}</span></dd>
            </div>
            <div class="flex items-center justify-between gap-3">
              <dt class="text-slate-500">Status koneksi</dt>
              <dd><span :class="badge(connectionBadge.tone)">{{ connectionBadge.label }}</span></dd>
            </div>
            <div class="flex items-center justify-between gap-3">
              <dt class="text-slate-500">Diperbarui oleh</dt>
              <dd class="text-xs font-semibold text-slate-700">{{ updatedBy }}</dd>
            </div>
          </dl>

          <p class="mt-4 flex items-start gap-1.5 border-t border-slate-100 pt-4 text-xs leading-relaxed text-slate-500">
            <Info class="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Bila layanan AI tidak aktif atau tidak dapat dihubungi, pemeriksaan dokumen akan
            berhenti dan pengguna menerima pemberitahuan kegagalan proses AI atau koneksi.
          </p>
        </div>

        <div class="card bg-gradient-to-br from-brand-50 via-white to-cyan-50 p-5">
          <div class="flex items-center gap-2">
            <Database class="h-5 w-5 text-brand-600" />
            <h3 class="text-sm font-bold text-slate-900">Data Store D4</h3>
          </div>
          <p class="mt-2 text-xs leading-relaxed text-slate-600">
            Konfigurasi ini mewakili <strong>D4 – Konfigurasi Layanan AI</strong> pada Data Flow
            Diagram: dibaca oleh proses analisis dokumen dan ditulis melalui menu Pengaturan AI.
          </p>

          <dl class="mt-3 space-y-2 text-xs">
            <div class="flex items-start justify-between gap-3 rounded-lg bg-white/70 px-3 py-2">
              <dt class="text-slate-500">Proses baca</dt>
              <dd class="text-right font-semibold text-slate-700">6.1 Melihat Konfigurasi AI</dd>
            </div>
            <div class="flex items-start justify-between gap-3 rounded-lg bg-white/70 px-3 py-2">
              <dt class="text-slate-500">Proses validasi</dt>
              <dd class="text-right font-semibold text-slate-700">6.2 Memvalidasi Konfigurasi</dd>
            </div>
            <div class="flex items-start justify-between gap-3 rounded-lg bg-white/70 px-3 py-2">
              <dt class="text-slate-500">Proses simpan</dt>
              <dd class="text-right font-semibold text-slate-700">6.3 Menyimpan Konfigurasi AI</dd>
            </div>
          </dl>
        </div>

        <div v-if="isDev" class="card p-5 no-print">
          <div class="flex items-center gap-2">
            <span class="grid h-9 w-9 place-items-center rounded-xl bg-amber-50 text-amber-600">
              <Wrench class="h-5 w-5" />
            </span>
            <h2 class="text-sm font-bold text-slate-900">Alat Bantu Demo</h2>
          </div>

          <label class="mt-4 flex items-start gap-2.5 text-sm text-slate-600">
            <input
              v-model="simulateFailure"
              type="checkbox"
              class="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            />
            Batalkan permintaan saat menyimpan (simulasi kegagalan)
          </label>
          <p class="mt-2 text-xs leading-relaxed text-slate-500">
            Bila dicentang, permintaan penyimpanan ke server dibatalkan sebelum dikirim sehingga
            dapat dipakai untuk mendemokan kegagalan penyimpanan konfigurasi.
          </p>
        </div>

        <div class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-800">
          <p class="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 class="h-3.5 w-3.5" />
            Catatan keamanan
          </p>
          <p class="mt-1">
            API Key tidak pernah dikirim balik ke peramban dalam bentuk asli. Nilai tersamar yang
            terlihat pada kolom di atas akan diabaikan server bila kamu menyimpan tanpa mengubahnya.
          </p>
        </div>
      </aside>
    </div>
  </div>
</template>
