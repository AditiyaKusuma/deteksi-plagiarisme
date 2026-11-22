<script setup>
import { ShieldCheck } from 'lucide-vue-next';

defineProps({
  title: { type: String, default: 'Selamat datang' },
  subtitle: { type: String, default: '' },
});
</script>

<template>
  <div class="relative min-h-screen overflow-hidden bg-slate-950 lg:grid lg:grid-cols-[1.05fr_1fr]">
    <!-- Panel branding -->
    <aside class="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12">
      <div
        class="absolute inset-0 bg-gradient-to-br from-brand-600 via-brand-800 to-indigo-950"
        aria-hidden="true"
      ></div>
      <div
        class="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl"
        aria-hidden="true"
      ></div>
      <div
        class="absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-cyan-400/20 blur-3xl"
        aria-hidden="true"
      ></div>

      <div class="relative">
        <RouterLink to="/" class="inline-flex items-center gap-3 text-white">
          <span class="grid h-11 w-11 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25">
            <ShieldCheck class="h-6 w-6" />
          </span>
          <span>
            <span class="block text-base font-bold tracking-tight">Deteksi Plagiarisme</span>
            <span class="block text-xs font-medium text-brand-100">
              Proposal &amp; Laporan Tugas Akhir
            </span>
          </span>
        </RouterLink>
      </div>

      <div class="relative max-w-xl">
        <slot name="aside">
          <p class="text-sm font-semibold uppercase tracking-[0.18em] text-brand-200">
            Berbasis AI &amp; LLM
          </p>
          <h1 class="mt-4 text-3xl font-bold leading-tight tracking-tight text-white xl:text-4xl">
            {{ title }}
          </h1>
          <p class="mt-4 text-base leading-relaxed text-brand-100/90">
            {{ subtitle }}
          </p>
        </slot>
      </div>

      <p class="relative text-xs text-brand-200/80">
        &copy; 2026 &middot; Aplikasi Deteksi Plagiarisme Tugas Akhir
      </p>
    </aside>

    <!-- Panel formulir -->
    <main class="relative flex min-h-screen items-center justify-center bg-slate-50 px-5 py-12 sm:px-8">
      <div class="w-full max-w-md">
        <div class="mb-8 lg:hidden">
          <RouterLink to="/" class="inline-flex items-center gap-3">
            <span class="grid h-10 w-10 place-items-center rounded-xl bg-brand-600 text-white">
              <ShieldCheck class="h-5 w-5" />
            </span>
            <span>
              <span class="block text-sm font-bold tracking-tight text-slate-900">
                Deteksi Plagiarisme
              </span>
              <span class="block text-[11px] font-medium text-slate-500">
                Proposal &amp; Laporan Tugas Akhir
              </span>
            </span>
          </RouterLink>
        </div>

        <slot />
      </div>
    </main>
  </div>
</template>
