<script setup>
import { ArrowLeft, Home } from 'lucide-vue-next';
import { btn } from '@/lib/ui';
</script>

<template>
  <div class="app-background flex min-h-screen items-center justify-center px-4 py-16">
    <div class="card w-full max-w-lg p-8 text-center sm:p-10">
      <div class="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600">
        <Home class="h-7 w-7" />
      </div>
      <p class="mt-6 text-sm font-semibold uppercase tracking-wide text-brand-600">404</p>
      <h1 class="mt-2 text-2xl font-bold tracking-tight text-slate-900">
        Halaman tidak ditemukan
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-slate-600">
        Alamat yang kamu buka tidak tersedia atau sudah dipindahkan.
      </p>
      <div class="mt-8 flex flex-wrap justify-center gap-3">
        <RouterLink to="/" :class="btn('primary', 'md')">
          <ArrowLeft class="h-4 w-4" />
          Kembali ke Beranda
        </RouterLink>
        <RouterLink to="/upload" :class="btn('secondary', 'md')">
          Unggah Dokumen
        </RouterLink>
      </div>
    </div>
  </div>
</template>
