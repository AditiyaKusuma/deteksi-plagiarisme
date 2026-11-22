<script setup>
import { Loader2 } from 'lucide-vue-next';

defineProps({
  text: { type: String, default: 'Memuat data…' },
  compact: { type: Boolean, default: false },
});
</script>

<template>
  <div
    class="flex items-center justify-center gap-3 text-sm font-medium text-slate-500"
    :class="compact ? 'py-5' : 'py-14'"
    role="status"
  >
    <Loader2 class="h-5 w-5 animate-spin text-brand-600" />
    {{ text }}
  </div>
</template>
