<script setup>
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-vue-next';
import AuthShell from '@/layouts/AuthShell.vue';
import UiAlert from '@/components/UiAlert.vue';
import { errorMessage, resetPassword } from '@/lib/api';
import { btn, inputClass } from '@/lib/ui';

const route = useRoute();
const router = useRouter();

const token = ref(String(route.query.token || '').trim());
const newPassword = ref('');
const confirmPassword = ref('');
const showPassword = ref(false);
const showConfirm = ref(false);
const touched = ref(false);
const loading = ref(false);
const done = ref(false);
const alert = ref(null);

const errors = ref({ token: '', password: '', confirm: '' });

function validate() {
  touched.value = true;
  errors.value = {
    token: token.value.trim() ? '' : 'Token reset password wajib diisi.',
    password: newPassword.value.length >= 8 ? '' : 'Password baru minimal 8 karakter.',
    confirm: confirmPassword.value === newPassword.value ? '' : 'Konfirmasi password tidak sama.',
  };
  return !Object.values(errors.value).some(Boolean);
}

async function submit() {
  if (loading.value) return;
  alert.value = null;
  if (!validate()) return;

  loading.value = true;
  try {
    const res = await resetPassword({
      token: token.value.trim(),
      new_password: newPassword.value,
    });
    done.value = true;
    alert.value = {
      variant: 'success',
      title: 'Password berhasil diatur ulang',
      message: res?.message || 'Silakan masuk kembali dengan password barumu.',
    };
  } catch (err) {
    alert.value = {
      variant: 'danger',
      title: 'Reset password gagal',
      message: errorMessage(err),
    };
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <AuthShell
    title="Atur ulang kata sandi akunmu."
    subtitle="Gunakan tautan atau token reset password sekali pakai yang telah dikirim ke emailmu."
  >
    <template #aside>
      <p class="text-sm font-semibold uppercase tracking-[0.18em] text-brand-200">
        Keamanan Akun
      </p>
      <h1 class="mt-4 text-3xl font-bold leading-tight tracking-tight text-white xl:text-4xl">
        Atur ulang password dengan aman.
      </h1>
      <p class="mt-4 text-base leading-relaxed text-brand-100/90">
        Setelah password berhasil diperbarui, seluruh sesi aktif sebelumnya akan dicabut otomatis
        untuk melindungi akun dan riwayat dokumenmu.
      </p>
      <ul class="mt-8 space-y-4 text-sm text-brand-50">
        <li class="flex items-start gap-3">
          <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          Token reset berlaku sekali pakai dan otomatis kedaluwarsa dalam 30 menit.
        </li>
        <li class="flex items-start gap-3">
          <CheckCircle2 class="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
          Kata sandi disimpan sebagai hash scrypt yang aman di server.
        </li>
      </ul>
    </template>

    <div class="rounded-2xl bg-white p-6 shadow-xl ring-1 ring-slate-200/80 sm:p-8">
      <div class="flex items-center gap-2">
        <KeyRound class="h-5 w-5 text-brand-600" />
        <p class="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">Reset Password</p>
      </div>
      <h2 class="mt-2 text-2xl font-bold tracking-tight text-slate-900">Buat password baru</h2>
      <p class="mt-1.5 text-sm text-slate-500">
        Masukkan token reset (otomatis terisi dari tautan email) dan kata sandi baru minimal 8 karakter.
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

      <div v-if="done" class="mt-6 space-y-3">
        <button type="button" :class="btn('primary', 'md', 'w-full')" @click="router.push('/login')">
          Masuk dengan Password Baru
          <ArrowRight class="h-4 w-4" />
        </button>
      </div>

      <form v-else class="mt-5 space-y-4" @submit.prevent="submit">
        <div>
          <label for="reset-token" class="field-label">Token Reset</label>
          <div class="relative">
            <KeyRound class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="reset-token"
              v-model="token"
              type="text"
              autocomplete="off"
              :class="inputClass(touched && errors.token, 'pl-10 font-mono text-xs')"
              placeholder="Tempel token reset password"
              required
              @input="errors.token = ''"
            />
          </div>
          <p v-if="touched && errors.token" class="field-error">{{ errors.token }}</p>
        </div>

        <div>
          <label for="new-password" class="field-label">Password Baru</label>
          <div class="relative">
            <LockKeyhole class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="new-password"
              v-model="newPassword"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              :class="inputClass(touched && errors.password, 'pl-10 pr-11')"
              placeholder="Minimal 8 karakter"
              required
              @input="errors.password = ''"
            />
            <button
              type="button"
              class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" class="h-4 w-4" />
              <Eye v-else class="h-4 w-4" />
            </button>
          </div>
          <p v-if="touched && errors.password" class="field-error">{{ errors.password }}</p>
        </div>

        <div>
          <label for="confirm-password" class="field-label">Ulangi Password Baru</label>
          <div class="relative">
            <ShieldCheck class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="confirm-password"
              v-model="confirmPassword"
              :type="showConfirm ? 'text' : 'password'"
              autocomplete="new-password"
              :class="inputClass(touched && errors.confirm, 'pl-10 pr-11')"
              placeholder="Ulangi password baru"
              required
              @input="errors.confirm = ''"
            />
            <button
              type="button"
              class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              @click="showConfirm = !showConfirm"
            >
              <EyeOff v-if="showConfirm" class="h-4 w-4" />
              <Eye v-else class="h-4 w-4" />
            </button>
          </div>
          <p v-if="touched && errors.confirm" class="field-error">{{ errors.confirm }}</p>
        </div>

        <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="loading">
          <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
          <template v-else>
            Simpan Password Baru
            <ArrowRight class="h-4 w-4" />
          </template>
        </button>
      </form>

      <div class="mt-6 border-t border-slate-100 pt-5 text-center text-xs text-slate-500">
        <RouterLink to="/login" class="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline">
          <ArrowLeft class="h-3.5 w-3.5" />
          Kembali ke halaman Masuk
        </RouterLink>
      </div>
    </div>
  </AuthShell>
</template>
