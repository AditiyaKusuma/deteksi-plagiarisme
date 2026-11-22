<script setup>
import UserNavbar from '@/components/UserNavbar.vue';
</script>

<template>
  <div class="app-background flex min-h-screen flex-col">
    <UserNavbar />

    <main class="flex-1">
      <RouterView />
    </main>

    <footer class="border-t border-slate-200/80 bg-white/60 no-print">
      <div class="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-8 text-sm text-slate-500 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
        <p>
          &copy; 2026 &middot; Aplikasi Deteksi Plagiarisme Proposal &amp; Laporan Tugas Akhir
        </p>
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
          <RouterLink to="/upload" class="font-medium text-slate-600 hover:text-brand-700">
            Unggah Dokumen
          </RouterLink>
          <RouterLink to="/riwayat" class="font-medium text-slate-600 hover:text-brand-700">
            Riwayat
          </RouterLink>
          <RouterLink to="/login-admin" class="font-medium text-slate-600 hover:text-brand-700">
            Masuk Admin
          </RouterLink>
        </div>
      </div>
    </footer>
  </div>
</template>
