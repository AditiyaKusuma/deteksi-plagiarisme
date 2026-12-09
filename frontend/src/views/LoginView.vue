<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Hash,
  Loader2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
} from 'lucide-vue-next';
import AuthShell from '@/layouts/AuthShell.vue';
import UiAlert from '@/components/UiAlert.vue';
import { loginAccount, registerAccount } from '@/stores/auth';
import { errorMessage, forgotPassword, resendVerification } from '@/lib/api';
import { safeRedirect } from '@/lib/format';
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
const forgotForm = ref({ email: '' });

const loginErrors = ref({ email: '', password: '' });
const registerErrors = ref({ nama: '', nim: '', email: '', password: '', password2: '' });
const forgotError = ref('');
const loginTouched = ref(false);
const registerTouched = ref(false);
const forgotTouched = ref(false);

const showLoginPassword = ref(false);
const showRegisterPassword = ref(false);
const showRegisterConfirm = ref(false);

const loginLoading = ref(false);
const registerLoading = ref(false);
const forgotLoading = ref(false);
const resendLoading = ref(false);
const unverifiedEmail = ref('');
const alert = ref(null);

const emailInput = ref(null);
const loginPasswordInput = ref(null);

const submitting = computed(() => loginLoading.value || registerLoading.value || forgotLoading.value);

function setAlert(variant, title, message) {
  alert.value = { variant, title, message };
}

function clearFormErrors() {
  loginErrors.value = { email: '', password: '' };
  registerErrors.value = { nama: '', nim: '', email: '', password: '', password2: '' };
  forgotError.value = '';
  unverifiedEmail.value = '';
}

function switchTab(next) {
  if (submitting.value) return;
  tab.value = next;
  alert.value = null;
  clearFormErrors();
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
    if (err?.detail?.code === 'EMAIL_NOT_VERIFIED') {
      unverifiedEmail.value = loginForm.value.email.trim().toLowerCase();
    }
    setAlert('danger', 'Tidak dapat masuk', errorMessage(err));
    nextTick(() => loginPasswordInput.value?.select?.());
  }
}

async function submitForgot() {
  if (submitting.value) return;
  alert.value = null;
  forgotTouched.value = true;
  const email = forgotForm.value.email.trim().toLowerCase();
  forgotError.value = EMAIL_RE.test(email) ? '' : 'Format email tidak valid.';
  if (forgotError.value) return;

  forgotLoading.value = true;
  try {
    const res = await forgotPassword(email);
    setAlert(
      'success',
      'Permintaan terkirim',
      res?.message || 'Jika email terdaftar, tautan reset password telah dikirim.',
    );
  } catch (err) {
    setAlert('danger', 'Permintaan gagal', errorMessage(err));
  } finally {
    forgotLoading.value = false;
  }
}

async function kirimUlangVerifikasi() {
  if (!unverifiedEmail.value || resendLoading.value) return;
  resendLoading.value = true;
  try {
    const res = await resendVerification(unverifiedEmail.value);
    setAlert(
      'info',
      'Email verifikasi dikirim ulang',
      res?.message || 'Periksa kotak masuk emailmu untuk tautan verifikasi baru.',
    );
  } catch (err) {
    setAlert('danger', 'Gagal mengirim ulang', errorMessage(err));
  } finally {
    resendLoading.value = false;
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

watch(
  () => route.query.tab,
  (value) => {
    if (!submitting.value) tab.value = resolveInitialTab(value);
  },
);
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
          Ekstraksi teks nyata dari berkas PDF dan DOCX dengan analisis AI/LLM + korpus internal.
        </li>
        <li class="flex items-start gap-3">
          <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          Ringkasan skor kemiripan, kelengkapan struktur bab, dan daftar kutipan terindikasi.
        </li>
        <li class="flex items-start gap-3">
          <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          Riwayat pemeriksaan tersimpan aman dan hanya dapat diakses pemilik akun.
        </li>
      </ul>
    </template>

    <div class="rounded-2xl bg-white p-6 shadow-xl ring-1 ring-slate-200/80 sm:p-8">
      <!-- Header -->
      <div class="flex items-center gap-2">
        <Sparkles class="h-5 w-5 text-brand-600" />
        <p class="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">Akun Mahasiswa</p>
      </div>
      <h2 class="mt-2 text-2xl font-bold tracking-tight text-slate-900">
        {{
          tab === 'masuk'
            ? 'Selamat datang kembali'
            : tab === 'daftar'
              ? 'Buat akun baru'
              : 'Lupa password?'
        }}
      </h2>
      <p class="mt-1.5 text-sm text-slate-500">
        {{
          tab === 'masuk'
            ? 'Masuk untuk memeriksa dokumen dan membuka riwayat pemeriksaanmu.'
            : tab === 'daftar'
              ? 'Isi formulir di bawah untuk membuat akun mahasiswa.'
              : 'Masukkan email terdaftar untuk menerima tautan pengaturan ulang password.'
        }}
      </p>

      <!-- Tab Masuk / Daftar -->
      <div v-if="tab !== 'lupa'" class="mt-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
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

      <UiAlert
        v-if="alert"
        class="mt-5"
        :variant="alert.variant"
        :title="alert.title"
        :message="alert.message"
        dismissible
        @close="alert = null"
      >
        <button
          v-if="unverifiedEmail"
          type="button"
          class="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold underline"
          :disabled="resendLoading"
          @click="kirimUlangVerifikasi"
        >
          {{ resendLoading ? 'Mengirim ulang…' : 'Kirim ulang tautan verifikasi email' }}
        </button>
      </UiAlert>

      <!-- ==================== TAB MASUK ==================== -->
      <form v-if="tab === 'masuk'" class="mt-5 space-y-4" @submit.prevent="submitLogin">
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
              placeholder="nama@email.com"
              required
              @input="loginErrors.email = ''"
            />
          </div>
          <p v-if="loginTouched && loginErrors.email" class="field-error">{{ loginErrors.email }}</p>
        </div>

        <div>
          <div class="flex items-center justify-between gap-2">
            <label for="password" class="field-label">Password</label>
            <button
              type="button"
              class="text-xs font-semibold text-brand-700 hover:underline"
              @click="forgotForm.email = loginForm.email; switchTab('lupa')"
            >
              Lupa password?
            </button>
          </div>
          <div class="relative">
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

      <!-- ==================== TAB LUPA PASSWORD ==================== -->
      <form v-else-if="tab === 'lupa'" class="mt-5 space-y-4" @submit.prevent="submitForgot">
        <div>
          <label for="email-lupa" class="field-label">Email Terdaftar</label>
          <div class="relative">
            <Mail class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="email-lupa"
              v-model="forgotForm.email"
              type="email"
              autocomplete="email"
              :class="inputClass(forgotTouched && forgotError, 'pl-10')"
              placeholder="nama@email.com"
              required
              @input="forgotError = ''"
            />
          </div>
          <p v-if="forgotTouched && forgotError" class="field-error">{{ forgotError }}</p>
        </div>

        <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="submitting">
          <Loader2 v-if="forgotLoading" class="h-4 w-4 animate-spin" />
          <template v-else>
            Kirim Tautan Reset Password
            <ArrowRight class="h-4 w-4" />
          </template>
        </button>

        <div class="flex items-center justify-between text-xs text-slate-500">
          <button type="button" class="font-semibold text-brand-700 hover:underline" @click="switchTab('masuk')">
            Kembali ke Masuk
          </button>
          <RouterLink to="/reset-password" class="font-semibold text-slate-600 hover:text-brand-700 hover:underline">
            Sudah punya token?
          </RouterLink>
        </div>
      </form>

      <!-- ==================== TAB DAFTAR ==================== -->
      <form v-else class="mt-5 space-y-4" @submit.prevent="submitRegister">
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
              placeholder="nama@email.com"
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
