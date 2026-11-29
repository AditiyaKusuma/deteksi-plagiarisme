<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ChevronDown,
  CloudUpload,
  Crown,
  History,
  House,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  UserRound,
  X,
} from 'lucide-vue-next';
import BrandLogo from '@/components/BrandLogo.vue';
import { auth, isAdmin, isAuthenticated, isPremium, logout } from '@/stores/auth';
import { initials } from '@/lib/format';
import { btn } from '@/lib/ui';

const route = useRoute();
const router = useRouter();

const mobileOpen = ref(false);
const userOpen = ref(false);
const userMenuRef = ref(null);

const menuItemClass =
  'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900';

const nama = computed(() => auth.session?.nama || 'Pengguna');
const email = computed(() => auth.session?.email || '');
const avatarUrl = computed(() => auth.session?.avatar_url || null);
const avatar = computed(() => initials(nama.value));

const navItems = [
  { name: 'home', label: 'Beranda', to: '/', icon: House },
  { name: 'upload', label: 'Unggah Dokumen', to: '/upload', icon: CloudUpload },
  { name: 'history', label: 'Riwayat', to: '/riwayat', icon: History },
  { name: 'pricing', label: 'Premium', to: '/langganan', icon: Crown },
];

function isActive(item) {
  return route.name === item.name;
}

function closeMenus() {
  mobileOpen.value = false;
  userOpen.value = false;
}

function onDocumentClick(event) {
  if (userMenuRef.value && !userMenuRef.value.contains(event.target)) {
    userOpen.value = false;
  }
}

function keluar() {
  logout();
  closeMenus();
  router.push('/');
}

watch(
  () => route.fullPath,
  () => closeMenus(),
);

onMounted(() => document.addEventListener('click', onDocumentClick));
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick));
</script>

<template>
  <header class="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-xl no-print">
    <div class="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6 lg:px-8">
      <BrandLogo compact />

      <nav class="ml-4 hidden items-center gap-1 md:flex" aria-label="Navigasi utama">
        <RouterLink
          v-for="item in navItems"
          :key="item.name"
          :to="item.to"
          class="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition"
          :class="
            isActive(item)
              ? 'bg-brand-50 text-brand-700'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          "
        >
          <component :is="item.icon" class="h-4 w-4" />
          {{ item.label }}
        </RouterLink>
      </nav>

      <div class="ml-auto flex items-center gap-2">
        <template v-if="isAuthenticated">
          <RouterLink
            v-if="isAdmin"
            to="/admin/pengguna"
            :class="btn('subtle', 'sm', 'hidden sm:inline-flex')"
          >
            <LayoutDashboard class="h-4 w-4" />
            Panel Admin
          </RouterLink>

          <div ref="userMenuRef" class="relative">
            <button
              type="button"
              class="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-left transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              :aria-expanded="userOpen"
              aria-haspopup="menu"
              @click.stop="userOpen = !userOpen"
            >
              <img
                v-if="avatarUrl"
                :src="avatarUrl"
                :alt="nama"
                referrerpolicy="no-referrer"
                class="h-8 w-8 rounded-full object-cover ring-1 ring-slate-200"
              />
              <span
                v-else
                class="grid h-8 w-8 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white"
              >
                {{ avatar }}
              </span>
              <span class="hidden max-w-[10rem] truncate text-sm font-semibold text-slate-700 sm:block">
                {{ nama }}
              </span>
              <ChevronDown class="h-4 w-4 text-slate-400" />
            </button>

            <Transition
              enter-active-class="transition duration-150 ease-out"
              enter-from-class="opacity-0 -translate-y-1"
              enter-to-class="opacity-100 translate-y-0"
              leave-active-class="transition duration-100 ease-in"
              leave-from-class="opacity-100 translate-y-0"
              leave-to-class="opacity-0 -translate-y-1"
            >
              <div
                v-if="userOpen"
                class="absolute right-0 mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-xl"
                role="menu"
              >
                <div class="border-b border-slate-100 px-3 py-2">
                  <p class="truncate text-sm font-semibold text-slate-900">{{ nama }}</p>
                  <p class="truncate text-xs text-slate-500">{{ email }}</p>
                  <div class="mt-1 flex flex-wrap items-center gap-1.5">
                    <span class="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                      {{ auth.session?.peran || 'Mahasiswa' }}
                    </span>
                    <span
                      class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                      :class="isPremium ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'"
                    >
                      <Crown v-if="isPremium" class="h-3 w-3" />
                      {{ isPremium ? 'Premium' : 'Gratis' }}
                    </span>
                  </div>
                </div>

                <RouterLink to="/upload" :class="menuItemClass" role="menuitem">
                  <CloudUpload class="h-4 w-4" />
                  Unggah Dokumen
                </RouterLink>
                <RouterLink to="/riwayat" :class="menuItemClass" role="menuitem">
                  <History class="h-4 w-4" />
                  Riwayat Saya
                </RouterLink>
                <RouterLink to="/langganan" :class="menuItemClass" role="menuitem">
                  <Crown class="h-4 w-4 text-amber-500" />
                  {{ isPremium ? 'Status Premium' : 'Upgrade Premium' }}
                </RouterLink>
                <RouterLink to="/profil" :class="menuItemClass" role="menuitem">
                  <UserRound class="h-4 w-4" />
                  Profil &amp; Keamanan
                </RouterLink>
                <RouterLink
                  v-if="isAdmin"
                  to="/admin/pengguna"
                  :class="menuItemClass"
                  role="menuitem"
                >
                  <LayoutDashboard class="h-4 w-4" />
                  Panel Admin
                </RouterLink>

                <div class="my-1 border-t border-slate-100"></div>
                <button
                  type="button"
                  :class="[menuItemClass, 'text-rose-600 hover:bg-rose-50 hover:text-rose-700']"
                  @click="keluar"
                >
                  <LogOut class="h-4 w-4" />
                  Logout
                </button>
              </div>
            </Transition>
          </div>
        </template>

        <template v-else>
          <RouterLink to="/login" :class="btn('ghost', 'sm', 'hidden sm:inline-flex')">
            <LogIn class="h-4 w-4" />
            Masuk
          </RouterLink>
          <RouterLink to="/login?tab=daftar" :class="btn('primary', 'sm')">
            <UserRound class="h-4 w-4" />
            Daftar
          </RouterLink>
        </template>

        <button
          type="button"
          class="grid h-10 w-10 place-items-center rounded-xl text-slate-600 hover:bg-slate-100 md:hidden"
          :aria-expanded="mobileOpen"
          aria-label="Buka menu navigasi"
          @click="mobileOpen = !mobileOpen"
        >
          <X v-if="mobileOpen" class="h-5 w-5" />
          <Menu v-else class="h-5 w-5" />
        </button>
      </div>
    </div>

    <Transition
      enter-active-class="transition duration-150 ease-out"
      enter-from-class="opacity-0 -translate-y-2"
      enter-to-class="opacity-100 translate-y-0"
      leave-active-class="transition duration-100 ease-in"
      leave-from-class="opacity-100 translate-y-0"
      leave-to-class="opacity-0 -translate-y-2"
    >
      <div v-if="mobileOpen" class="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
        <nav class="grid gap-1" aria-label="Navigasi seluler">
          <RouterLink
            v-for="item in navItems"
            :key="item.name"
            :to="item.to"
            class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold"
            :class="
              isActive(item)
                ? 'bg-brand-50 text-brand-700'
                : 'text-slate-600 hover:bg-slate-100'
            "
          >
            <component :is="item.icon" class="h-4 w-4" />
            {{ item.label }}
          </RouterLink>
          <RouterLink
            v-if="!isAuthenticated"
            to="/login"
            class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
          >
            <LogIn class="h-4 w-4" />
            Masuk / Daftar
          </RouterLink>
        </nav>
      </div>
    </Transition>
  </header>
</template>
