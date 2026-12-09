<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  AlertTriangle,
  ClipboardList,
  Clock3,
  CreditCard,
  ExternalLink,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-vue-next';
import { auth, logout } from '@/stores/auth';
import { initials } from '@/lib/format';

const route = useRoute();
const router = useRouter();

const mobileOpen = ref(false);
const nama = computed(() => auth.session?.nama || 'Admin');
const email = computed(() => auth.session?.email || '');
const defaultPasswordWarning = computed(() => Boolean(auth.session?.default_password_warning));
const avatar = computed(() => initials(nama.value));
const pageTitle = computed(() => route.meta.title || 'Panel Admin');

const navItems = [
  { name: 'admin-users', label: 'Data Pengguna', to: '/admin/pengguna', icon: Users },
  { name: 'admin-documents', label: 'Dokumen', to: '/admin/dokumen', icon: FolderOpen },
  { name: 'admin-history', label: 'Riwayat Pemeriksaan', to: '/admin/riwayat', icon: Clock3 },
  { name: 'admin-payments', label: 'Pembayaran', to: '/admin/pembayaran', icon: CreditCard },
  { name: 'admin-plans', label: 'Paket & Rekening', to: '/admin/paket', icon: Package },
  { name: 'admin-ai', label: 'Pengaturan AI', to: '/admin/ai', icon: SlidersHorizontal },
  { name: 'admin-audit-logs', label: 'Audit Log', to: '/admin/audit-log', icon: ClipboardList },
];

function isActive(item) {
  return route.name === item.name;
}

function keluar() {
  logout();
  router.push('/login-admin');
}

watch(
  () => route.fullPath,
  () => {
    mobileOpen.value = false;
  },
);
</script>

<template>
  <div class="min-h-screen bg-slate-100">
    <!-- Sidebar desktop -->
    <aside class="fixed inset-y-0 left-0 z-40 hidden w-72 flex-col bg-slate-900 lg:flex no-print">
      <div class="flex h-16 items-center gap-3 border-b border-white/10 px-5">
        <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white">
          <LayoutDashboard class="h-5 w-5" />
        </span>
        <span>
          <span class="block text-sm font-bold text-white">Panel Admin</span>
          <span class="block text-[11px] text-slate-400">Deteksi Plagiarisme</span>
        </span>
      </div>

      <nav class="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Navigasi admin">
        <RouterLink
          v-for="item in navItems"
          :key="item.name"
          :to="item.to"
          class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition"
          :class="
            isActive(item)
              ? 'bg-white/10 text-white ring-1 ring-white/10'
              : 'text-slate-400 hover:bg-white/5 hover:text-white'
          "
        >
          <component :is="item.icon" class="h-4 w-4" />
          {{ item.label }}
        </RouterLink>
      </nav>

      <div class="space-y-1 border-t border-white/10 p-3">
        <RouterLink
          to="/"
          class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 transition hover:bg-white/5 hover:text-white"
        >
          <ExternalLink class="h-4 w-4" />
          Buka Aplikasi Pengguna
        </RouterLink>
        <button
          type="button"
          class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-rose-300 transition hover:bg-rose-500/10 hover:text-rose-200"
          @click="keluar"
        >
          <LogOut class="h-4 w-4" />
          Logout
        </button>
      </div>
    </aside>

    <!-- Overlay sidebar seluler -->
    <Transition
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div
        v-if="mobileOpen"
        class="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm lg:hidden"
        @click="mobileOpen = false"
      ></div>
    </Transition>

    <Transition
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="-translate-x-full"
      enter-to-class="translate-x-0"
      leave-active-class="transition duration-150 ease-in"
      leave-from-class="translate-x-0"
      leave-to-class="-translate-x-full"
    >
      <aside
        v-if="mobileOpen"
        class="fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-slate-900 lg:hidden"
      >
        <div class="flex h-16 items-center justify-between border-b border-white/10 px-5">
          <span class="flex items-center gap-3">
            <span class="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white">
              <LayoutDashboard class="h-5 w-5" />
            </span>
            <span class="text-sm font-bold text-white">Panel Admin</span>
          </span>
          <button
            type="button"
            class="grid h-9 w-9 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            aria-label="Tutup menu"
            @click="mobileOpen = false"
          >
            <X class="h-5 w-5" />
          </button>
        </div>

        <nav class="flex-1 space-y-1 p-3">
          <RouterLink
            v-for="item in navItems"
            :key="item.name"
            :to="item.to"
            class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition"
            :class="
              isActive(item)
                ? 'bg-white/10 text-white'
                : 'text-slate-400 hover:bg-white/5 hover:text-white'
            "
          >
            <component :is="item.icon" class="h-4 w-4" />
            {{ item.label }}
          </RouterLink>
        </nav>

        <div class="border-t border-white/10 p-3">
          <button
            type="button"
            class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-rose-300 hover:bg-rose-500/10"
            @click="keluar"
          >
            <LogOut class="h-4 w-4" />
            Logout
          </button>
        </div>
      </aside>
    </Transition>

    <div class="lg:pl-72">
      <!-- Topbar -->
      <header
        class="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-xl sm:px-6 lg:px-8 no-print"
      >
        <button
          type="button"
          class="grid h-10 w-10 place-items-center rounded-xl text-slate-600 hover:bg-slate-100 lg:hidden"
          aria-label="Buka menu admin"
          @click="mobileOpen = true"
        >
          <Menu class="h-5 w-5" />
        </button>

        <div class="min-w-0">
          <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Panel Administrator
          </p>
          <h1 class="truncate text-base font-bold text-slate-900">{{ pageTitle }}</h1>
        </div>

        <div class="ml-auto flex items-center gap-3">
          <div class="hidden text-right sm:block">
            <p class="text-sm font-semibold text-slate-800">{{ nama }}</p>
            <p class="max-w-[14rem] truncate text-xs text-slate-500">{{ email }}</p>
          </div>
          <span class="grid h-9 w-9 place-items-center rounded-full bg-slate-900 text-xs font-bold text-white">
            {{ avatar }}
          </span>
          <button
            type="button"
            class="grid h-9 w-9 place-items-center rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-600"
            title="Logout"
            aria-label="Logout"
            @click="keluar"
          >
            <LogOut class="h-4 w-4" />
          </button>
        </div>
      </header>

      <main class="px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <div
          v-if="defaultPasswordWarning"
          class="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 no-print"
          role="alert"
        >
          <div class="flex items-start gap-2.5">
            <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p class="text-xs leading-relaxed sm:text-sm">
              <strong>Peringatan Keamanan:</strong> Akun Administrator masih menggunakan kata sandi bawaan
              <code class="rounded bg-amber-100 px-1 py-0.5 font-mono text-xs">admin123</code>.
              Segera ubah kata sandi demi keamanan sistem.
            </p>
          </div>
          <RouterLink
            to="/profil"
            class="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
          >
            Ubah Kata Sandi
          </RouterLink>
        </div>

        <RouterView />
      </main>

      <footer class="border-t border-slate-200 px-4 py-5 text-xs text-slate-400 sm:px-6 lg:px-8 no-print">
        &copy; 2026 &middot; Panel Admin Deteksi Plagiarisme
      </footer>
    </div>
  </div>
</template>
