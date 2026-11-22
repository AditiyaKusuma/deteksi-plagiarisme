<script setup>
import { Inbox } from 'lucide-vue-next';

defineProps({
  icon: { type: [Object, Function], default: () => Inbox },
  title: { type: String, default: 'Belum ada data' },
  description: { type: String, default: '' },
});
</script>

<template>
  <div class="flex flex-col items-center px-6 py-14 text-center">
    <span class="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-500">
      <component :is="icon" class="h-6 w-6" />
    </span>
    <h3 class="mt-4 text-base font-bold text-slate-900">{{ title }}</h3>
    <p v-if="description" class="mt-1 max-w-md text-sm leading-relaxed text-slate-500">
      {{ description }}
    </p>
    <div v-if="$slots.default" class="mt-5">
      <slot />
    </div>
  </div>
</template>
