<script setup>
import { computed } from 'vue';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-vue-next';

const props = defineProps({
  variant: { type: String, default: 'info' },
  title: { type: String, default: '' },
  message: { type: String, default: '' },
  dismissible: { type: Boolean, default: false },
});

defineEmits(['close']);

const styles = {
  success: {
    wrap: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    iconWrap: 'bg-emerald-100 text-emerald-600',
    icon: CheckCircle2,
  },
  danger: {
    wrap: 'border-rose-200 bg-rose-50 text-rose-900',
    iconWrap: 'bg-rose-100 text-rose-600',
    icon: AlertCircle,
  },
  warning: {
    wrap: 'border-amber-200 bg-amber-50 text-amber-900',
    iconWrap: 'bg-amber-100 text-amber-600',
    icon: AlertTriangle,
  },
  info: {
    wrap: 'border-brand-200 bg-brand-50 text-brand-900',
    iconWrap: 'bg-brand-100 text-brand-600',
    icon: Info,
  },
};

const style = computed(() => styles[props.variant] || styles.info);
</script>

<template>
  <div class="rounded-2xl border p-4" :class="style.wrap" role="alert">
    <div class="flex items-start gap-3">
      <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full" :class="style.iconWrap">
        <component :is="style.icon" class="h-4 w-4" />
      </span>

      <div class="min-w-0 flex-1">
        <p v-if="title" class="text-sm font-semibold">{{ title }}</p>
        <p v-if="message" class="mt-0.5 text-sm leading-relaxed" :class="title ? 'opacity-90' : ''">
          {{ message }}
        </p>
        <slot />
      </div>

      <button
        v-if="dismissible"
        type="button"
        class="shrink-0 rounded-lg p-1 opacity-60 transition hover:bg-black/5 hover:opacity-100"
        aria-label="Tutup pemberitahuan"
        @click="$emit('close')"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
  </div>
</template>
