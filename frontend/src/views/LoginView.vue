<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Hash,
  KeyRound,
  Loader2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-vue-next';
import AuthShell from '@/layouts/AuthShell.vue';
import UiAlert from '@/components/UiAlert.vue';
import { loginAccount, loginWithGoogleAccount, registerAccount } from '@/stores/auth';
import {
  errorMessage,
  fetchAuthProviders,
  resetPasswordWithToken,
  verifyGoogleForReset,
} from '@/lib/api';
import { renderGoogleButton, setGoogleCredentialHandler } from '@/lib/googleAuth';
import { initials, safeRedirect } from '@/lib/format';
import { btn, inputClass } from '@/lib/ui';

const route = useRoute();
const router = useRouter();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEMO = import.meta.env.DEV ? { email: 'aditiya@example.com', password: 'aditiya123' } : null;

function resolveInitialTab(rawTab) {
  if (rawTab === 'daftar') return 'daftar';
  if (rawTab === 'lupa') return 'lupa';
  return 'masuk';
}

const tab = ref(resolveInitialTab(route.query.tab));

const loginForm = ref({ email: '', password: '' });
const registerForm = ref({ nama: '', nim: '', email: '', password: '', password2: '' });
const resetForm = ref({ password: '', password2: '' });

const loginErrors = ref({ email: '', password: '' });
const registerErrors = ref({ nama: '', nim: '', email: '', password: '', password2: '' });
const resetErrors = ref({ password: '', password2: '' });
const loginTouched = ref(false);
const registerTouched = ref(false);
const resetTouched = ref(false);

const showLoginPassword = ref(false);
const showRegisterPassword = ref(false);
const showRegisterConfirm = ref(false);
const showResetPassword = ref(false);
const showResetConfirm = ref(false);

const loginLoading = ref(false);
const registerLoading = ref(false);
const googleLoading = ref(false);
const resetLoading = ref(false);
const alert = ref(null);

const googleProviderReady = ref(false);
const googleClientId = ref(String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim());
const googleScriptError = ref('');

const resetSession = ref(null); // { token, user: { nama, email, avatar_url }, kedaluwarsa }

const emailInput = ref(null);
const loginPasswordInput = ref(null);
const googleLoginBtn = ref(null);
const googleRegisterBtn = ref(null);
const googleForgotBtn = ref(null);

const submitting = computed(
  () => loginLoading.value || registerLoading.value || googleLoading.value || resetLoading.value,
);
const googleEnabled = computed(() => Boolean(googleClientId.value));

function setAlert(variant, title, message) {
  alert.value = { variant, title, message };
}

function clearFormErrors() {
  loginErrors.value = { email: '', password: '' };
  registerErrors.value = { nama: '', nim: '', email: '', password: '', password2: '' };
  resetErrors.value = { password: '', password2: '' };
}

function switchTab(next) {
  if (submitting.value) return;
  tab.value = next;
  alert.value = null;
  clearFormErrors();
  if (next !== 'lupa') {
    resetSession.value = null;
    resetForm.value = { password: '', password2: '' };
    resetTouched.value = false;
  }
}

function openForgotPassword() {
  if (submitting.value) return;
  resetSession.value = null;
  resetForm.value = { password: '', password2: '' };
  resetTouched.value = false;
  switchTab('lupa');
}

function validateLogin() {
  loginTouched.value = true;
  loginErrors.value = {
    email: EMAIL_RE.test(loginForm.value.email.trim()) ? '' : 'Format email tidak valid.',
    password:
      loginForm.value.password.length >= 8 ? '' : 'Password wajib diisi (minimal 8 karakter).',
  };
  return !loginErrors.value.email && !loginErrors.value.password;
}

function validateRegister() {
  registerTouched.value = true;
  const nim = registerForm.value.nim.trim();
  registerErrors.value = {
    nama: registerForm.value.nama.trim().length >= 3 ? '' : 'Nama wajib diisi (minimal 3 karakter).',
    nim: nim && !/^[0-9]{8,12}$/.test(nim) ? 'NIM harus berupa angka 8–12 digit.' : '',
    email: EMAIL_RE.test(registerForm.value.email.trim()) ? '' : 'Format email tidak valid.',
    password:
      registerForm.value.password.length >= 8 ? '' : 'Password minimal 8 karakter.',
    password2:
      registerForm.value.password2 === registerForm.value.password
        ? ''
        : 'Konfirmasi password tidak sama.',
  };
  return !Object.values(registerErrors.value).some(Boolean);
}

function validateResetPassword() {
  resetTouched.value = true;
  resetErrors.value = {
    password:
      resetForm.value.password.length >= 8 ? '' : 'Password baru minimal 8 karakter.',
    password2:
      resetForm.value.password2 === resetForm.value.password
        ? ''
        : 'Konfirmasi password baru tidak sama.',
  };
  return !resetErrors.value.password && !resetErrors.value.password2;
}

function isiDemo() {
  if (!DEMO) return;
  loginForm.value = { ...DEMO };
  loginErrors.value = { email: '', password: '' };
  alert.value = null;
  nextTick(() => emailInput.value?.focus());
}

function tujuanSetelahMasuk() {
  const target = safeRedirect(route.query.redirect, '/upload');
  return target.startsWith('/admin') ? '/upload' : target;
}

async function handleGoogleAuthCredential(credential) {
  if (submitting.value) return;
  alert.value = null;
  googleLoading.value = true;

  try {
    const data = await loginWithGoogleAccount(credential);
    setAlert(
      'success',
      data?.is_new_user ? 'Akun Google berhasil didaftarkan' : 'Berhasil masuk dengan Google',
      data?.message || `Selamat datang, ${data?.user?.nama || 'Pengguna'}.`,
    );
    window.setTimeout(() => router.push(tujuanSetelahMasuk()), 350);
  } catch (err) {
    googleLoading.value = false;
    setAlert('danger', 'Autentikasi Google gagal', errorMessage(err));
  }
}

async function handleGoogleForgotCredential(credential) {
  if (submitting.value) return;
  alert.value = null;
  googleLoading.value = true;

  try {
    const data = await verifyGoogleForReset(credential);
    resetSession.value = {
      token: data.reset_token,
      kedaluwarsa: data.kedaluwarsa,
      user: data.user,
    };
    resetForm.value = { password: '', password2: '' };
    resetErrors.value = { password: '', password2: '' };
    resetTouched.value = false;
    setAlert(
      'success',
      'Akun Google terverifikasi',
      data?.message || 'Silakan masukkan password baru untuk akunmu.',
    );
  } catch (err) {
    setAlert('danger', 'Verifikasi Google gagal', errorMessage(err));
  } finally {
    googleLoading.value = false;
  }
}

async function mountActiveGoogleButton() {
  googleScriptError.value = '';
  if (!googleClientId.value) return;

  await nextTick();

  let targetEl = null;
  let text = 'continue_with';
  let onCredential = handleGoogleAuthCredential;

  if (tab.value === 'masuk') {
    targetEl = googleLoginBtn.value;
    text = 'continue_with';
    onCredential = handleGoogleAuthCredential;
  } else if (tab.value === 'daftar') {
    targetEl = googleRegisterBtn.value;
    text = 'signup_with';
    onCredential = handleGoogleAuthCredential;
  } else if (tab.value === 'lupa' && !resetSession.value) {
    targetEl = googleForgotBtn.value;
    text = 'continue_with';
    onCredential = handleGoogleForgotCredential;
  }

  if (!targetEl) return;

  try {
    await renderGoogleButton(targetEl, {
      clientId: googleClientId.value,
      text,
      onCredential,
    });
  } catch (err) {
    googleScriptError.value = err?.message || 'Gagal memuat tombol Google.';
  }
}

async function loadAuthProviders() {
  try {
    const data = await fetchAuthProviders();
    if (data?.google?.client_id) {
      googleClientId.value = data.google.client_id;
    }
  } catch {
    /* gunakan fallback VITE_GOOGLE_CLIENT_ID bila tersedia */
  } finally {
    googleProviderReady.value = true;
    await mountActiveGoogleButton();
  }
}

async function submitLogin() {
  if (submitting.value) return;
  alert.value = null;

  if (!validateLogin()) {
    setAlert('danger', 'Periksa kembali data yang kamu masukkan.', '');
    return;
  }

  loginLoading.value = true;

  try {
    const data = await loginAccount(
      loginForm.value.email.trim().toLowerCase(),
      loginForm.value.password,
      'Mahasiswa',
    );

    setAlert(
      'success',
      'Berhasil masuk',
      `Selamat datang, ${data?.user?.nama || 'Pengguna'}.`,
    );

    window.setTimeout(() => router.push(tujuanSetelahMasuk()), 350);
  } catch (err) {
    loginLoading.value = false;
    setAlert('danger', 'Tidak dapat masuk', errorMessage(err));
    nextTick(() => loginPasswordInput.value?.select?.());
  }
}

async function submitRegister() {
  if (submitting.value) return;
  alert.value = null;

  if (!validateRegister()) {
    setAlert('danger', 'Data pendaftaran belum lengkap atau belum sesuai.', '');
    return;
  }

  registerLoading.value = true;
  const email = registerForm.value.email.trim().toLowerCase();

  try {
    const data = await registerAccount({
      nama: registerForm.value.nama.trim(),
      nim: registerForm.value.nim.trim() || undefined,
      email,
      password: registerForm.value.password,
    });

    registerForm.value = { nama: '', nim: '', email: '', password: '', password2: '' };
    registerTouched.value = false;
    registerErrors.value = { nama: '', nim: '', email: '', password: '', password2: '' };

    loginForm.value.email = email;
    loginForm.value.password = '';
    tab.value = 'masuk';

    setAlert(
      'success',
      'Pendaftaran berhasil',
      data?.message || 'Silakan masuk dengan akun barumu.',
    );
  } catch (err) {
    if (err?.status === 409) {
      tab.value = 'masuk';
      loginForm.value.email = email;
      setAlert('warning', 'Email sudah terdaftar', err.message);
    } else {
      setAlert('danger', 'Pendaftaran gagal', errorMessage(err));
    }
  } finally {
    registerLoading.value = false;
  }
}

async function submitResetPassword() {
  if (submitting.value || !resetSession.value?.token) return;
  alert.value = null;

  if (!validateResetPassword()) {
    setAlert('danger', 'Periksa kembali password barumu.', '');
    return;
  }

  resetLoading.value = true;
  try {
    const data = await resetPasswordWithToken(resetSession.value.token, resetForm.value.password);
    const email = data?.email || resetSession.value?.user?.email || '';

    resetSession.value = null;
    resetForm.value = { password: '', password2: '' };
    resetTouched.value = false;
    resetErrors.value = { password: '', password2: '' };

    loginForm.value.email = email;
    loginForm.value.password = '';
    tab.value = 'masuk';

    setAlert(
      'success',
      'Password berhasil diatur ulang',
      data?.message || 'Silakan masuk menggunakan password barumu.',
    );
  } catch (err) {
    if (err?.status === 401) {
      resetSession.value = null;
    }
    setAlert('danger', 'Gagal mengatur ulang password', errorMessage(err));
  } finally {
    resetLoading.value = false;
  }
}

function resetGoogleVerification() {
  resetSession.value = null;
  resetForm.value = { password: '', password2: '' };
  resetErrors.value = { password: '', password2: '' };
  resetTouched.value = false;
  alert.value = null;
}

watch(
  () => route.query.tab,
  (value) => {
    if (!submitting.value) tab.value = resolveInitialTab(value);
  },
);

watch([tab, resetSession], () => {
  if (googleProviderReady.value) {
    mountActiveGoogleButton();
  }
});

onMounted(loadAuthProviders);
onBeforeUnmount(() => setGoogleCredentialHandler(null));
</script>

<template>
  <AuthShell
    title="Periksa dokumen Tugas Akhir dengan lebih tenang."
    subtitle="Deteksi indikasi plagiarisme dan kelengkapan struktur dokumen dalam satu alur yang sederhana."
  >
    <template #aside>
      <p class="text-sm font-semibold uppercase tracking-[0.18em] text-brand-200">
        Berbasis AI &amp; LLM
      </p>
      <h1 class="mt-4 text-3xl font-bold leading-tight tracking-tight text-white xl:text-4xl">
        Periksa dokumen Tugas Akhir dengan lebih tenang.
      </h1>
      <p class="mt-4 text-base leading-relaxed text-brand-100/90">
        Unggah proposal atau laporan, lalu tinjau indikasi kemiripan, kelengkapan struktur,
        dan bagian yang perlu diperbaiki.
      </p>

      <ul class="mt-8 space-y-4 text-sm text-brand-50">
        <li class="flex items-start gap-3">
          <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          Daftar dan masuk lebih cepat langsung dengan akun Google.
        </li>
        <li class="flex items-start gap-3">
          <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          Ekstraksi teks nyata dari berkas PDF, DOC, dan DOCX dengan analisis AI/LLM.
        </li>
        <li class="flex items-start gap-3">
          <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          Riwayat pemeriksaan tersimpan aman dan hanya dapat diakses pemilik akun.
        </li>
      </ul>
    </template>

    <div class="rounded-2xl bg-white p-6 shadow-xl ring-1 ring-slate-200/80 sm:p-8">
      <!-- Header -->
      <template v-if="tab !== 'lupa'">
        <div class="flex items-center gap-2">
          <Sparkles class="h-5 w-5 text-brand-600" />
          <p class="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">Akun Mahasiswa</p>
        </div>
        <h2 class="mt-2 text-2xl font-bold tracking-tight text-slate-900">
          {{ tab === 'masuk' ? 'Selamat datang kembali' : 'Buat akun baru' }}
        </h2>
        <p class="mt-1.5 text-sm text-slate-500">
          {{
            tab === 'masuk'
              ? 'Masuk untuk memeriksa dokumen dan membuka riwayat pemeriksaanmu.'
              : 'Daftar instan dengan akun Google atau isi formulir manual di bawah.'
          }}
        </p>

        <!-- Tab Masuk / Daftar -->
        <div class="mt-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            class="rounded-lg px-3 py-2 text-sm font-semibold transition"
            :class="tab === 'masuk' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'"
            @click="switchTab('masuk')"
          >
            Masuk
          </button>
          <button
            type="button"
            class="rounded-lg px-3 py-2 text-sm font-semibold transition"
            :class="tab === 'daftar' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'"
            @click="switchTab('daftar')"
          >
            Daftar
          </button>
        </div>
      </template>

      <template v-else>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-brand-700"
          :disabled="submitting"
          @click="switchTab('masuk')"
        >
          <ArrowLeft class="h-3.5 w-3.5" />
          Kembali ke halaman masuk
        </button>

        <div class="mt-4 flex items-center gap-2">
          <KeyRound class="h-5 w-5 text-brand-600" />
          <p class="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">Pemulihan Akun</p>
        </div>
        <h2 class="mt-2 text-2xl font-bold tracking-tight text-slate-900">
          Lupa password?
        </h2>
        <p class="mt-1.5 text-sm text-slate-500">
          {{
            resetSession
              ? 'Akun Google sudah diverifikasi. Buat password baru untuk akunmu.'
              : 'Verifikasi akun Google yang terdaftar agar kamu bisa langsung mengatur ulang password.'
          }}
        </p>
      </template>

      <UiAlert
        v-if="alert"
        class="mt-5"
        :variant="alert.variant"
        :title="alert.title"
        :message="alert.message"
        dismissible
        @close="alert = null"
      />

      <!-- ==================== TAB MASUK ==================== -->
      <div v-if="tab === 'masuk'" class="mt-5 space-y-4">
        <!-- Masuk dengan Google -->
        <div>
          <div
            v-if="googleEnabled"
            class="relative flex min-h-[44px] w-full items-center justify-center"
          >
            <div
              ref="googleLoginBtn"
              class="flex w-full justify-center"
              :class="{ 'pointer-events-none opacity-60': submitting }"
            ></div>
            <div
              v-if="googleLoading"
              class="absolute inset-0 flex items-center justify-center gap-2 rounded-lg bg-white/85 text-xs font-semibold text-slate-600"
            >
              <Loader2 class="h-4 w-4 animate-spin text-brand-600" />
              Menghubungkan ke Google…
            </div>
          </div>

          <div
            v-else-if="googleProviderReady"
            class="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-center"
          >
            <button
              type="button"
              disabled
              class="inline-flex w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-400"
            >
              <svg class="h-4 w-4 opacity-60" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              Lanjutkan dengan Google
            </button>
            <p class="mt-1.5 text-[11px] text-slate-400">
              Aktifkan dengan mengisi <code class="font-mono text-slate-500">GOOGLE_CLIENT_ID</code> di environment server.
            </p>
          </div>

          <p v-if="googleScriptError" class="mt-1.5 text-center text-xs text-rose-600">
            {{ googleScriptError }}
          </p>
        </div>

        <div class="relative flex items-center py-0.5">
          <div class="flex-grow border-t border-slate-200"></div>
          <span class="mx-3 shrink-0 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            atau masuk dengan email
          </span>
          <div class="flex-grow border-t border-slate-200"></div>
        </div>

        <form class="space-y-4" @submit.prevent="submitLogin">
          <div>
            <label for="email" class="field-label">Email</label>
            <div class="relative">
              <Mail class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="email"
                ref="emailInput"
                v-model="loginForm.email"
                type="email"
                autocomplete="email"
                :class="inputClass(loginTouched && loginErrors.email, 'pl-10')"
                placeholder="nama@gmail.com"
                required
                @input="loginErrors.email = ''"
              />
            </div>
            <p v-if="loginTouched && loginErrors.email" class="field-error">{{ loginErrors.email }}</p>
          </div>

          <div>
            <div class="flex items-center justify-between">
              <label for="password" class="field-label mb-0">Password</label>
              <button
                type="button"
                class="text-xs font-semibold text-brand-700 hover:underline"
                :disabled="submitting"
                @click="openForgotPassword"
              >
                Lupa password?
              </button>
            </div>
            <div class="relative mt-1.5">
              <LockKeyhole class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="password"
                ref="loginPasswordInput"
                v-model="loginForm.password"
                :type="showLoginPassword ? 'text' : 'password'"
                autocomplete="current-password"
                :class="inputClass(loginTouched && loginErrors.password, 'pl-10 pr-11')"
                placeholder="Minimal 8 karakter"
                required
                @input="loginErrors.password = ''"
              />
              <button
                type="button"
                class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                :aria-label="showLoginPassword ? 'Sembunyikan password' : 'Tampilkan password'"
                @click="showLoginPassword = !showLoginPassword"
              >
                <EyeOff v-if="showLoginPassword" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>
            <p v-if="loginTouched && loginErrors.password" class="field-error">
              {{ loginErrors.password }}
            </p>
          </div>

          <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="submitting">
            <Loader2 v-if="loginLoading" class="h-4 w-4 animate-spin" />
            <template v-else>
              Masuk
              <ArrowRight class="h-4 w-4" />
            </template>
          </button>

          <p class="text-center text-xs text-slate-500">
            Belum punya akun?
            <button type="button" class="font-semibold text-brand-700 hover:underline" @click="switchTab('daftar')">
              Daftar di sini
            </button>
          </p>

          <div v-if="DEMO" class="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">
            <div>
              <p class="font-semibold text-slate-700">Akun demo mahasiswa (Dev)</p>
              <p class="mt-0.5 font-mono text-[11px]">{{ DEMO.email }} / {{ DEMO.password }}</p>
            </div>
            <button type="button" class="shrink-0 font-semibold text-brand-700 hover:underline" @click="isiDemo">
              Isi demo
            </button>
          </div>
        </form>
      </div>

      <!-- ==================== TAB DAFTAR ==================== -->
      <div v-else-if="tab === 'daftar'" class="mt-5 space-y-4">
        <!-- Daftar cepat via Google -->
        <div>
          <div
            v-if="googleEnabled"
            class="relative flex min-h-[44px] w-full items-center justify-center"
          >
            <div
              ref="googleRegisterBtn"
              class="flex w-full justify-center"
              :class="{ 'pointer-events-none opacity-60': submitting }"
            ></div>
            <div
              v-if="googleLoading"
              class="absolute inset-0 flex items-center justify-center gap-2 rounded-lg bg-white/85 text-xs font-semibold text-slate-600"
            >
              <Loader2 class="h-4 w-4 animate-spin text-brand-600" />
              Mendaftarkan akun Google…
            </div>
          </div>

          <div
            v-else-if="googleProviderReady"
            class="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-center"
          >
            <button
              type="button"
              disabled
              class="inline-flex w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-400"
            >
              <svg class="h-4 w-4 opacity-60" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
              </svg>
              Daftar dengan Google
            </button>
            <p class="mt-1.5 text-[11px] text-slate-400">
              Aktifkan dengan mengisi <code class="font-mono text-slate-500">GOOGLE_CLIENT_ID</code> di environment server.
            </p>
          </div>

          <p v-if="googleScriptError" class="mt-1.5 text-center text-xs text-rose-600">
            {{ googleScriptError }}
          </p>
        </div>

        <div class="relative flex items-center py-0.5">
          <div class="flex-grow border-t border-slate-200"></div>
          <span class="mx-3 shrink-0 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            atau daftar manual
          </span>
          <div class="flex-grow border-t border-slate-200"></div>
        </div>

        <form class="space-y-4" @submit.prevent="submitRegister">
          <div>
            <label for="nama" class="field-label">Nama Lengkap</label>
            <div class="relative">
              <UserRound class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="nama"
                v-model="registerForm.nama"
                type="text"
                autocomplete="name"
                :class="inputClass(registerTouched && registerErrors.nama, 'pl-10')"
                placeholder="Contoh: Aditiya Kusuma"
                maxlength="60"
                required
                @input="registerErrors.nama = ''"
              />
            </div>
            <p v-if="registerTouched && registerErrors.nama" class="field-error">{{ registerErrors.nama }}</p>
          </div>

          <div>
            <label for="nim-daftar" class="field-label">NIM <span class="font-normal text-slate-400">(opsional, 8–12 digit)</span></label>
            <div class="relative">
              <Hash class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="nim-daftar"
                v-model="registerForm.nim"
                type="text"
                inputmode="numeric"
                maxlength="12"
                :class="inputClass(registerTouched && registerErrors.nim, 'pl-10')"
                placeholder="Contoh: 11241002"
                @input="registerErrors.nim = ''"
              />
            </div>
            <p v-if="registerTouched && registerErrors.nim" class="field-error">{{ registerErrors.nim }}</p>
          </div>

          <div>
            <label for="email-daftar" class="field-label">Email</label>
            <div class="relative">
              <Mail class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="email-daftar"
                v-model="registerForm.email"
                type="email"
                autocomplete="email"
                :class="inputClass(registerTouched && registerErrors.email, 'pl-10')"
                placeholder="nama@gmail.com"
                required
                @input="registerErrors.email = ''"
              />
            </div>
            <p v-if="registerTouched && registerErrors.email" class="field-error">{{ registerErrors.email }}</p>
          </div>

          <div>
            <label for="password-daftar" class="field-label">Password</label>
            <div class="relative">
              <LockKeyhole class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="password-daftar"
                v-model="registerForm.password"
                :type="showRegisterPassword ? 'text' : 'password'"
                autocomplete="new-password"
                :class="inputClass(registerTouched && registerErrors.password, 'pl-10 pr-11')"
                placeholder="Minimal 8 karakter"
                required
                @input="registerErrors.password = ''"
              />
              <button
                type="button"
                class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                :aria-label="showRegisterPassword ? 'Sembunyikan password' : 'Tampilkan password'"
                @click="showRegisterPassword = !showRegisterPassword"
              >
                <EyeOff v-if="showRegisterPassword" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>
            <p v-if="registerTouched && registerErrors.password" class="field-error">
              {{ registerErrors.password }}
            </p>
          </div>

          <div>
            <label for="password2" class="field-label">Ulangi Password</label>
            <div class="relative">
              <ShieldCheck class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="password2"
                v-model="registerForm.password2"
                :type="showRegisterConfirm ? 'text' : 'password'"
                autocomplete="new-password"
                :class="inputClass(registerTouched && registerErrors.password2, 'pl-10 pr-11')"
                placeholder="Ulangi password"
                required
                @input="registerErrors.password2 = ''"
              />
              <button
                type="button"
                class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                :aria-label="showRegisterConfirm ? 'Sembunyikan password' : 'Tampilkan password'"
                @click="showRegisterConfirm = !showRegisterConfirm"
              >
                <EyeOff v-if="showRegisterConfirm" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>
            <p v-if="registerTouched && registerErrors.password2" class="field-error">
              {{ registerErrors.password2 }}
            </p>
          </div>

          <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="submitting">
            <Loader2 v-if="registerLoading" class="h-4 w-4 animate-spin" />
            <template v-else>
              Daftar Akun
              <ArrowRight class="h-4 w-4" />
            </template>
          </button>

          <p class="text-center text-xs text-slate-500">
            Sudah punya akun?
            <button type="button" class="font-semibold text-brand-700 hover:underline" @click="switchTab('masuk')">
              Masuk di sini
            </button>
          </p>
        </form>
      </div>

      <!-- ==================== TAB LUPA PASSWORD (VIA GOOGLE) ==================== -->
      <div v-else class="mt-5 space-y-5">
        <!-- Langkah 1: Verifikasi akun Google -->
        <template v-if="!resetSession">
          <div class="rounded-xl border border-brand-100 bg-brand-50/60 p-4 text-xs leading-relaxed text-slate-600">
            <p class="font-semibold text-brand-900">Cara reset password melalui Google:</p>
            <ol class="mt-2 list-decimal space-y-1 pl-4">
              <li>Klik tombol Google di bawah dan pilih akun Google yang terdaftar.</li>
              <li>Sistem akan memverifikasi kepemilikan email secara langsung.</li>
              <li>Masukkan password baru dan kamu bisa langsung masuk kembali.</li>
            </ol>
          </div>

          <div>
            <div
              v-if="googleEnabled"
              class="relative flex min-h-[44px] w-full items-center justify-center"
            >
              <div
                ref="googleForgotBtn"
                class="flex w-full justify-center"
                :class="{ 'pointer-events-none opacity-60': submitting }"
              ></div>
              <div
                v-if="googleLoading"
                class="absolute inset-0 flex items-center justify-center gap-2 rounded-lg bg-white/85 text-xs font-semibold text-slate-600"
              >
                <Loader2 class="h-4 w-4 animate-spin text-brand-600" />
                Memverifikasi akun Google…
              </div>
            </div>

            <div
              v-else-if="googleProviderReady"
              class="rounded-xl border border-dashed border-amber-300 bg-amber-50/70 p-4 text-center text-xs text-amber-800"
            >
              <p class="font-semibold">Verifikasi Google belum diaktifkan di server.</p>
              <p class="mt-1 text-amber-700">
                Isi <code class="font-mono font-semibold">GOOGLE_CLIENT_ID</code> pada environment server (Vercel / <code class="font-mono">.env</code>) agar lupa password via Google dapat digunakan.
              </p>
            </div>

            <p v-if="googleScriptError" class="mt-2 text-center text-xs text-rose-600">
              {{ googleScriptError }}
            </p>
          </div>
        </template>

        <!-- Langkah 2: Buat password baru -->
        <template v-else>
          <div class="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
            <div class="flex min-w-0 items-center gap-3">
              <img
                v-if="resetSession.user?.avatar_url"
                :src="resetSession.user.avatar_url"
                :alt="resetSession.user?.nama || 'Google'"
                referrerpolicy="no-referrer"
                class="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-white"
              />
              <span
                v-else
                class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-600 text-xs font-bold text-white"
              >
                {{ initials(resetSession.user?.nama || 'PG') }}
              </span>
              <div class="min-w-0">
                <p class="truncate text-sm font-semibold text-slate-900">
                  {{ resetSession.user?.nama }}
                </p>
                <p class="truncate text-xs text-slate-600">
                  {{ resetSession.user?.email }}
                </p>
                <p class="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                  <CheckCircle2 class="h-3.5 w-3.5" />
                  Terverifikasi via Google
                </p>
              </div>
            </div>
            <button
              type="button"
              class="shrink-0 text-xs font-semibold text-slate-500 hover:text-brand-700 hover:underline"
              :disabled="submitting"
              @click="resetGoogleVerification"
            >
              Ganti akun
            </button>
          </div>

          <form class="space-y-4" @submit.prevent="submitResetPassword">
            <div>
              <label for="reset-password" class="field-label">Password Baru</label>
              <div class="relative">
                <LockKeyhole class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reset-password"
                  v-model="resetForm.password"
                  :type="showResetPassword ? 'text' : 'password'"
                  autocomplete="new-password"
                  :class="inputClass(resetTouched && resetErrors.password, 'pl-10 pr-11')"
                  placeholder="Minimal 8 karakter"
                  required
                  @input="resetErrors.password = ''"
                />
                <button
                  type="button"
                  class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                  :aria-label="showResetPassword ? 'Sembunyikan password' : 'Tampilkan password'"
                  @click="showResetPassword = !showResetPassword"
                >
                  <EyeOff v-if="showResetPassword" class="h-4 w-4" />
                  <Eye v-else class="h-4 w-4" />
                </button>
              </div>
              <p v-if="resetTouched && resetErrors.password" class="field-error">
                {{ resetErrors.password }}
              </p>
            </div>

            <div>
              <label for="reset-password2" class="field-label">Ulangi Password Baru</label>
              <div class="relative">
                <ShieldCheck class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="reset-password2"
                  v-model="resetForm.password2"
                  :type="showResetConfirm ? 'text' : 'password'"
                  autocomplete="new-password"
                  :class="inputClass(resetTouched && resetErrors.password2, 'pl-10 pr-11')"
                  placeholder="Ulangi password baru"
                  required
                  @input="resetErrors.password2 = ''"
                />
                <button
                  type="button"
                  class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                  :aria-label="showResetConfirm ? 'Sembunyikan password' : 'Tampilkan password'"
                  @click="showResetConfirm = !showResetConfirm"
                >
                  <EyeOff v-if="showResetConfirm" class="h-4 w-4" />
                  <Eye v-else class="h-4 w-4" />
                </button>
              </div>
              <p v-if="resetTouched && resetErrors.password2" class="field-error">
                {{ resetErrors.password2 }}
              </p>
            </div>

            <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="submitting">
              <Loader2 v-if="resetLoading" class="h-4 w-4 animate-spin" />
              <template v-else>
                Simpan Password Baru
                <ArrowRight class="h-4 w-4" />
              </template>
            </button>
          </form>
        </template>
      </div>

      <div class="mt-6 flex items-center justify-center gap-1.5 border-t border-slate-100 pt-5 text-xs text-slate-400">
        <ShieldCheck class="h-3.5 w-3.5" />
        Data akun dan dokumen disimpan secara aman di server.
      </div>
    </div>

    <p class="mt-6 text-center text-xs text-slate-400">
      <RouterLink to="/" class="font-medium text-slate-500 hover:text-brand-700">
        Kembali ke beranda
      </RouterLink>
    </p>
  </AuthShell>
</template>
