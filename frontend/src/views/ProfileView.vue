<script setup>
import { onMounted, ref } from 'vue';
import {
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  Hash,
  KeyRound,
  Loader2,
  Mail,
  Save,
  ShieldCheck,
  UserRound,
} from 'lucide-vue-next';
import PageHeader from '@/components/PageHeader.vue';
import UiAlert from '@/components/UiAlert.vue';
import LoadingState from '@/components/LoadingState.vue';
import { fetchProfile, updateProfile, updatePassword, errorMessage } from '@/lib/api';
import { syncSessionUser, setSessionToken } from '@/stores/auth';
import { formatDateTimeShort } from '@/lib/format';
import { btn, badge, inputClass } from '@/lib/ui';

const loading = ref(true);
const user = ref(null);

const profileForm = ref({ nama: '', nim: '' });
const profileErrors = ref({ nama: '', nim: '' });
const profileSaving = ref(false);
const profileAlert = ref(null);

const passForm = ref({ current: '', next: '', confirm: '' });
const passErrors = ref({ current: '', next: '', confirm: '' });
const passSaving = ref(false);
const passAlert = ref(null);
const showCurrent = ref(false);
const showNext = ref(false);
const showConfirm = ref(false);

async function loadProfile() {
  loading.value = true;
  try {
    const res = await fetchProfile();
    user.value = res?.user || null;
    if (user.value) {
      profileForm.value = {
        nama: user.value.nama || '',
        nim: user.value.nim || '',
      };
      syncSessionUser(user.value);
    }
  } catch (err) {
    profileAlert.value = {
      variant: 'danger',
      title: 'Profil tidak dapat dimuat',
      message: errorMessage(err),
    };
  } finally {
    loading.value = false;
  }
}

async function submitProfile() {
  if (profileSaving.value) return;
  profileAlert.value = null;

  const nama = profileForm.value.nama.trim();
  const nim = profileForm.value.nim.trim();
  profileErrors.value = {
    nama: nama.length < 3 ? 'Nama minimal 3 karakter.' : nama.length > 60 ? 'Nama maksimal 60 karakter.' : '',
    nim: nim && !/^[0-9]{8,12}$/.test(nim) ? 'NIM harus berupa angka 8–12 digit.' : '',
  };

  if (profileErrors.value.nama || profileErrors.value.nim) return;

  profileSaving.value = true;
  try {
    const res = await updateProfile({ nama, nim });
    if (res?.user) {
      user.value = res.user;
      syncSessionUser(res.user);
    }
    profileAlert.value = {
      variant: 'success',
      title: 'Profil diperbarui',
      message: res?.message || 'Perubahan profil berhasil disimpan.',
    };
  } catch (err) {
    profileAlert.value = {
      variant: 'danger',
      title: 'Gagal memperbarui profil',
      message: errorMessage(err),
    };
  } finally {
    profileSaving.value = false;
  }
}

async function submitPassword() {
  if (passSaving.value) return;
  passAlert.value = null;

  const hasPass = user.value?.has_password !== false;
  passErrors.value = {
    current: !hasPass || passForm.value.current ? '' : 'Password saat ini wajib diisi.',
    next: passForm.value.next.length >= 8 ? '' : 'Password baru minimal 8 karakter.',
    confirm: passForm.value.confirm === passForm.value.next ? '' : 'Konfirmasi password tidak cocok.',
  };

  if (Object.values(passErrors.value).some(Boolean)) return;

  passSaving.value = true;
  try {
    const payload = { new_password: passForm.value.next };
    if (hasPass) payload.current_password = passForm.value.current;

    const res = await updatePassword(payload);
    if (res?.token) setSessionToken(res.token);
    if (res?.user) {
      user.value = res.user;
      syncSessionUser(res.user);
    }
    passForm.value = { current: '', next: '', confirm: '' };
    passAlert.value = {
      variant: 'success',
      title: hasPass ? 'Password diperbarui' : 'Password berhasil dibuat',
      message: res?.message || 'Password barumu sudah aktif dan sesi diperbarui.',
    };
  } catch (err) {
    passAlert.value = {
      variant: 'danger',
      title: hasPass ? 'Gagal mengganti password' : 'Gagal membuat password',
      message: errorMessage(err),
    };
  } finally {
    passSaving.value = false;
  }
}

onMounted(loadProfile);
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
    <PageHeader
      eyebrow="Pengaturan Akun"
      title="Profil & Keamanan"
      description="Perbarui identitas akun dan jaga keamanan aksesmu dengan mengganti password secara berkala."
    />

    <div v-if="loading" class="card">
      <LoadingState text="Memuat data akun…" />
    </div>

    <div v-else class="grid gap-6 lg:grid-cols-12">
      <!-- Ringkasan akun -->
      <section class="card p-5 sm:p-6 lg:col-span-12">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div class="flex items-center gap-3.5">
            <img
              v-if="user?.avatar_url"
              :src="user.avatar_url"
              :alt="user?.nama || 'Pengguna'"
              referrerpolicy="no-referrer"
              class="h-12 w-12 rounded-2xl object-cover ring-1 ring-slate-200"
            />
            <span v-else class="grid h-12 w-12 place-items-center rounded-2xl bg-brand-600 text-white">
              <UserRound class="h-6 w-6" />
            </span>
            <div>
              <h2 class="text-base font-bold text-slate-900">{{ user?.nama || 'Pengguna' }}</h2>
              <p class="flex items-center gap-1.5 text-sm text-slate-500">
                <Mail class="h-3.5 w-3.5" />
                {{ user?.email || '—' }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span :class="badge('blue')">{{ user?.peran || 'Mahasiswa' }}</span>
            <span v-if="user?.google_linked" :class="badge('emerald')">
              <CheckCircle2 class="h-3.5 w-3.5" />
              Terhubung Google
            </span>
            <span :class="badge(user?.is_premium ? 'amber' : 'slate')">
              <Crown v-if="user?.is_premium" class="h-3.5 w-3.5" />
              {{ user?.is_premium ? 'Premium' : 'Gratis' }}
            </span>
            <span :class="badge(String(user?.status).toLowerCase() === 'aktif' ? 'emerald' : 'rose')">
              {{ user?.status || 'Aktif' }}
            </span>
            <RouterLink to="/langganan" :class="btn('subtle', 'xs')">
              <Crown class="h-3.5 w-3.5" />
              {{ user?.is_premium ? 'Kelola Langganan' : 'Upgrade Premium' }}
            </RouterLink>
          </div>
        </div>

        <dl class="mt-4 grid gap-3 border-t border-slate-100 pt-4 text-xs text-slate-500 sm:grid-cols-3">
          <div>Terdaftar: <strong class="text-slate-700">{{ formatDateTimeShort(user?.dibuat) }}</strong></div>
          <div>Terakhir masuk: <strong class="text-slate-700">{{ formatDateTimeShort(user?.terakhir_masuk) }}</strong></div>
          <div>
            Masa aktif Premium:
            <strong class="text-slate-700">
              {{ user?.is_premium ? formatDateTimeShort(user?.premium_berakhir) : 'Paket Gratis (3×/bulan)' }}
            </strong>
          </div>
        </dl>
      </section>

      <!-- Ubah profil -->
      <section class="card p-5 sm:p-6 lg:col-span-6">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-600">
            <UserRound class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">Data Profil</h2>
            <p class="text-xs text-slate-500">Dipakai otomatis saat mengunggah dokumen.</p>
          </div>
        </div>

        <UiAlert
          v-if="profileAlert"
          class="mt-4"
          :variant="profileAlert.variant"
          :title="profileAlert.title"
          :message="profileAlert.message"
          dismissible
          @close="profileAlert = null"
        />

        <form class="mt-5 space-y-4" @submit.prevent="submitProfile">
          <div>
            <label for="profil-nama" class="field-label">Nama Lengkap</label>
            <input
              id="profil-nama"
              v-model="profileForm.nama"
              type="text"
              maxlength="60"
              :class="inputClass(Boolean(profileErrors.nama))"
              required
              @input="profileErrors.nama = ''"
            />
            <p v-if="profileErrors.nama" class="field-error">{{ profileErrors.nama }}</p>
          </div>

          <div>
            <label for="profil-nim" class="field-label">NIM (opsional, 8–12 digit)</label>
            <div class="relative">
              <Hash class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="profil-nim"
                v-model="profileForm.nim"
                type="text"
                inputmode="numeric"
                maxlength="12"
                placeholder="Contoh: 11241002"
                :class="inputClass(Boolean(profileErrors.nim), 'pl-10')"
                @input="profileErrors.nim = ''"
              />
            </div>
            <p v-if="profileErrors.nim" class="field-error">{{ profileErrors.nim }}</p>
          </div>

          <button type="submit" :class="btn('primary', 'md', 'w-full')" :disabled="profileSaving">
            <Loader2 v-if="profileSaving" class="h-4 w-4 animate-spin" />
            <Save v-else class="h-4 w-4" />
            Simpan Profil
          </button>
        </form>
      </section>

      <!-- Ganti password -->
      <section class="card p-5 sm:p-6 lg:col-span-6">
        <div class="flex items-center gap-2">
          <span class="grid h-9 w-9 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
            <KeyRound class="h-5 w-5" />
          </span>
          <div>
            <h2 class="text-sm font-bold text-slate-900">
              {{ user?.has_password === false ? 'Buat Password Manual' : 'Ganti Password' }}
            </h2>
            <p class="text-xs text-slate-500">
              {{
                user?.has_password === false
                  ? 'Akunmu terdaftar via Google. Buat password opsional jika ingin masuk manual dengan email.'
                  : 'Minimal 8 karakter; sesi lama otomatis dicabut.'
              }}
            </p>
          </div>
        </div>

        <UiAlert
          v-if="passAlert"
          class="mt-4"
          :variant="passAlert.variant"
          :title="passAlert.title"
          :message="passAlert.message"
          dismissible
          @close="passAlert = null"
        />

        <form class="mt-5 space-y-4" @submit.prevent="submitPassword">
          <div v-if="user?.has_password !== false">
            <label for="pass-current" class="field-label">Password Saat Ini</label>
            <div class="relative">
              <input
                id="pass-current"
                v-model="passForm.current"
                :type="showCurrent ? 'text' : 'password'"
                autocomplete="current-password"
                :class="inputClass(Boolean(passErrors.current), 'pr-11')"
                required
                @input="passErrors.current = ''"
              />
              <button
                type="button"
                class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                @click="showCurrent = !showCurrent"
              >
                <EyeOff v-if="showCurrent" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>
            <p v-if="passErrors.current" class="field-error">{{ passErrors.current }}</p>
          </div>

          <div>
            <label for="pass-next" class="field-label">Password Baru</label>
            <div class="relative">
              <input
                id="pass-next"
                v-model="passForm.next"
                :type="showNext ? 'text' : 'password'"
                autocomplete="new-password"
                placeholder="Minimal 8 karakter"
                :class="inputClass(Boolean(passErrors.next), 'pr-11')"
                required
                @input="passErrors.next = ''"
              />
              <button
                type="button"
                class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                @click="showNext = !showNext"
              >
                <EyeOff v-if="showNext" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>
            <p v-if="passErrors.next" class="field-error">{{ passErrors.next }}</p>
          </div>

          <div>
            <label for="pass-confirm" class="field-label">Ulangi Password Baru</label>
            <div class="relative">
              <input
                id="pass-confirm"
                v-model="passForm.confirm"
                :type="showConfirm ? 'text' : 'password'"
                autocomplete="new-password"
                :class="inputClass(Boolean(passErrors.confirm), 'pr-11')"
                required
                @input="passErrors.confirm = ''"
              />
              <button
                type="button"
                class="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                @click="showConfirm = !showConfirm"
              >
                <EyeOff v-if="showConfirm" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>
            <p v-if="passErrors.confirm" class="field-error">{{ passErrors.confirm }}</p>
          </div>

          <button type="submit" :class="btn('secondary', 'md', 'w-full')" :disabled="passSaving">
            <Loader2 v-if="passSaving" class="h-4 w-4 animate-spin" />
            <ShieldCheck v-else class="h-4 w-4" />
            {{ user?.has_password === false ? 'Simpan Password' : 'Perbarui Password' }}
          </button>
        </form>
      </section>
    </div>
  </div>
</template>
