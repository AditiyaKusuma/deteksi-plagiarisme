<script setup>
import { nextTick, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  ArrowRight,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-vue-next';
import AuthShell from '@/layouts/AuthShell.vue';
import UiAlert from '@/components/UiAlert.vue';
import { loginAccount } from '@/stores/auth';
import { errorMessage } from '@/lib/api';
import { safeRedirect } from '@/lib/format';
import { btn, inputClass } from '@/lib/ui';

const route = useRoute();
const router = useRouter();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const REMEMBER_KEY = 'emailAdminTerakhir';
const DEMO = import.meta.env.DEV ? { email: 'admin@example.com', password: 'admin123' } : null;

const form = ref({ email: '', password: '' });
const errors = ref({ email: '', password: '' });
const touched = ref(false);
const loading = ref(false);
const showPassword = ref(false);
const remember = ref(false);
const alert = ref(null);
const emailInput = ref(null);
const passwordInput = ref(null);

try {
  const saved = window.localStorage.getItem(REMEMBER_KEY);
  if (saved) {
    form.value.email = saved;
    remember.value = true;
  }
} catch {
  /* localStorage opsional */
}

function setAlert(variant, title, message) {
  alert.value = { variant, title, message };
}

function validate() {
  touched.value = true;
  errors.value = {
    email: EMAIL_RE.test(form.value.email.trim()) ? '' : 'Format email tidak valid.',
    password:
      form.value.password.length >= 8 ? '' : 'Password wajib diisi (minimal 8 karakter).',
  };
  return !errors.value.email && !errors.value.password;
}

function isiDemo() {
  if (!DEMO) return;
  form.value = { ...DEMO };
  errors.value = { email: '', password: '' };
  alert.value = null;
  nextTick(() => emailInput.value?.focus());
}

async function submit() {
  if (loading.value) return;
  alert.value = null;

  if (!validate()) {
    setAlert('danger', 'Periksa kembali data yang kamu masukkan.', '');
    return;
  }

  loading.value = true;
  const email = form.value.email.trim().toLowerCase();

  try {
    const data = await loginAccount(email, form.value.password, 'Administrator');

    try {
      if (remember.value) window.localStorage.setItem(REMEMBER_KEY, email);
      else window.localStorage.removeItem(REMEMBER_KEY);
    } catch {
      /* diabaikan */
    }

    setAlert(
      'success',
      'Berhasil masuk sebagai Administrator',
      `Selamat datang, ${data?.user?.nama || 'Administrator'}.`,
    );

    const target = safeRedirect(route.query.redirect, '/admin/pengguna');
    window.setTimeout(() => router.push(target.startsWith('/admin') ? target : '/admin/pengguna'), 350);
  } catch (err) {
    loading.value = false;

    if (err?.status === 403) {
      setAlert('danger', 'Akun tidak memiliki akses admin', err.message);
      nextTick(() => emailInput.value?.select?.());
      return;
    }
    if (err?.status === 401) {
      setAlert('danger', 'Email atau password salah', err.message);
      nextTick(() => passwordInput.value?.select?.());
      return;
    }

    setAlert('danger', 'Tidak dapat masuk', errorMessage(err));
  }
}
</script>

<template>
  <AuthShell>
    <template #aside>
      <div class="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-white/20">
        <ShieldCheck class="h-4 w-4" />
        Akses Administrator
      </div>
      <h1 class="mt-5 text-3xl font-bold leading-tight tracking-tight text-white xl:text-4xl">
        Kelola pengguna, dokumen, dan layanan AI.
      </h1>
      <p class="mt-4 text-base leading-relaxed text-brand-100/90">
        Panel admin menyediakan ringkasan aktivitas, data dokumen, riwayat pemeriksaan,
        serta konfigurasi penyedia AI/LLM.
      </p>

      <ul class="mt-8 space-y-4 text-sm text-brand-50">
        <li class="flex items-start gap-3">
          <Users class="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
          Pantau jumlah pengguna, dokumen, dan pemeriksaan.
        </li>
        <li class="flex items-start gap-3">
          <Database class="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
          Telusuri dokumen dan riwayat seluruh pengguna.
        </li>
        <li class="flex items-start gap-3">
          <SlidersHorizontal class="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
          Atur penyedia AI, model, ambang skor, dan batas ukuran berkas.
        </li>
      </ul>
    </template>

    <div class="rounded-2xl bg-white p-6 shadow-xl ring-1 ring-slate-200/80 sm:p-8">
      <div class="inline-flex items-center gap-2 rounded-full bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
        <ShieldCheck class="h-4 w-4" />
        Autentikasi Admin
      </div>

      <h2 class="mt-4 text-2xl font-bold tracking-tight text-slate-900">Masuk ke panel admin</h2>
      <p class="mt-1.5 text-sm text-slate-500">
        Gunakan akun Administrator untuk mengelola data dan layanan sistem.
      </p>

      <UiAlert
        v-if="alert"
        class="mt-5"
        :variant="alert.variant"
        :title="alert.title"
        :message="alert.message"
        dismissible
        @close="alert = null"
      />

      <form class="mt-6 space-y-4" @submit.prevent="submit">
        <div>
          <label for="admin-email" class="field-label">Email Administrator</label>
          <div class="relative">
            <Mail class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="admin-email"
              ref="emailInput"
              v-model="form.email"
              type="email"
              autocomplete="username"
              :class="inputClass(touched && errors.email, 'pl-10')"
              placeholder="admin@kampus.ac.id"
              required
              @input="errors.email = ''"
            />
          </div>
          <p v-if="touched && errors.email" class="field-error">{{ errors.email }}</p>
        </div>

        <div>
          <label for="admin-password" class="field-label">Password</label>
          <div class="relative">
            <LockKeyhole class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="admin-password"
              ref="passwordInput"
              v-model="form.password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              :class="inputClass(touched && errors.password, 'pl-10 pr-11')"
              placeholder="Minimal 8 karakter"
              required
              @input="errors.password = ''"
            />
            <button
              type="button"
              class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              :aria-label="showPassword ? 'Sembunyikan password' : 'Tampilkan password'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" class="h-4 w-4" />
              <Eye v-else class="h-4 w-4" />
            </button>
          </div>
          <p v-if="touched && errors.password" class="field-error">{{ errors.password }}</p>
        </div>

        <label class="flex items-center gap-2 text-sm text-slate-600">
          <input
            v-model="remember"
            type="checkbox"
            class="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          Ingat email saya di perangkat ini
        </label>

        <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="loading">
          <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
          <template v-else>
            Masuk sebagai Admin
            <ArrowRight class="h-4 w-4" />
          </template>
        </button>

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <button v-if="DEMO" type="button" class="font-semibold text-slate-500 hover:text-brand-700" @click="isiDemo">
            <KeyRound class="mr-1 inline h-3.5 w-3.5" />
            Isi akun demo
          </button>
          <RouterLink to="/login" class="ml-auto inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline">
            <ArrowLeft class="h-3.5 w-3.5" />
            Masuk sebagai pengguna
          </RouterLink>
        </div>

        <div v-if="DEMO" class="rounded-xl bg-slate-50 px-3.5 py-3 text-xs leading-relaxed text-slate-500">
          <p class="font-semibold text-slate-700">Akun demo administrator (Dev)</p>
          <p class="mt-1 font-mono text-[11px]">{{ DEMO.email }} / {{ DEMO.password }}</p>
        </div>
      </form>

      <p class="mt-6 border-t border-slate-100 pt-5 text-center text-xs text-slate-400">
        Akses panel admin dicatat dan hanya diberikan kepada akun Administrator aktif.
      </p>
    </div>

    <p class="mt-6 text-center text-xs text-slate-400">
      <RouterLink to="/" class="font-medium text-slate-500 hover:text-brand-700">
        Kembali ke beranda
      </RouterLink>
    </p>
  </AuthShell>
</template>
