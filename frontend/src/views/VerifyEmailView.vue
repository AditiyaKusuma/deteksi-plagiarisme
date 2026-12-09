<script setup>
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2, MailCheck } from 'lucide-vue-next';
import AuthShell from '@/layouts/AuthShell.vue';
import UiAlert from '@/components/UiAlert.vue';
import { errorMessage, verifyEmail } from '@/lib/api';
import { btn, inputClass } from '@/lib/ui';

const route = useRoute();
const router = useRouter();

const token = ref(String(route.query.token || '').trim());
const loading = ref(false);
const verified = ref(false);
const alert = ref(null);

async function submit() {
  if (!token.value.trim() || loading.value) return;
  loading.value = true;
  alert.value = null;
  try {
    const res = await verifyEmail(token.value.trim());
    verified.value = true;
    alert.value = {
      variant: 'success',
      title: 'Email berhasil diverifikasi',
      message: res?.message || 'Akunmu sudah aktif. Silakan masuk.',
    };
  } catch (err) {
    alert.value = {
      variant: 'danger',
      title: 'Verifikasi gagal',
      message: errorMessage(err),
    };
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (token.value) submit();
});
</script>

<template>
  <AuthShell
    title="Konfirmasi alamat email akunmu."
    subtitle="Verifikasi email memastikan keamanan dan keabsahan akun mahasiswa."
  >
    <div class="rounded-2xl bg-white p-6 shadow-xl ring-1 ring-slate-200/80 sm:p-8">
      <div class="flex items-center gap-2">
        <MailCheck class="h-5 w-5 text-brand-600" />
        <p class="text-xs font-bold uppercase tracking-[0.14em] text-brand-600">Verifikasi Email</p>
      </div>
      <h2 class="mt-2 text-2xl font-bold tracking-tight text-slate-900">Konfirmasi Akun</h2>

      <UiAlert
        v-if="alert"
        class="mt-5"
        :variant="alert.variant"
        :title="alert.title"
        :message="alert.message"
      />

      <div v-if="verified" class="mt-6">
        <button type="button" :class="btn('primary', 'md', 'w-full')" @click="router.push('/login')">
          <CheckCircle2 class="h-4 w-4" />
          Lanjut ke Halaman Masuk
          <ArrowRight class="h-4 w-4" />
        </button>
      </div>

      <form v-else class="mt-5 space-y-4" @submit.prevent="submit">
        <div>
          <label for="verify-token" class="field-label">Token Verifikasi</label>
          <input
            id="verify-token"
            v-model="token"
            type="text"
            :class="inputClass(false, 'font-mono text-xs')"
            placeholder="Tempel token verifikasi dari email"
            required
          />
        </div>
        <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="loading">
          <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
          <template v-else>
            Verifikasi Email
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
