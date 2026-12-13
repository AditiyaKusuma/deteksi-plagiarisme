<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  CloudUpload,
  Cpu,
  FileSearch,
  Gauge,
  History,
  Info,
  ListChecks,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  XOctagon,
  AlertTriangle,
} from 'lucide-vue-next';
import StatCard from '@/components/StatCard.vue';
import { auth, isAuthenticated } from '@/stores/auth';
import { health, request } from '@/lib/api';
import { btn, badge } from '@/lib/ui';

const loading = ref(true);
const summary = ref({ total: 0, average: 0, high: 0 });
const freeQuota = ref(3);
const freeMaxMb = ref(50);
const premiumMaxMb = ref(100);

const totalText = computed(() => (loading.value ? '—' : String(summary.value.total)));
const averageText = computed(() =>
  loading.value ? '—' : summary.value.total ? `${summary.value.average}%` : '—',
);
const highText = computed(() => (loading.value ? '—' : String(summary.value.high)));

const summaryHint = computed(() => {
  if (loading.value) return 'Memuat ringkasan aktivitas…';
  if (!isAuthenticated.value) return 'Masuk untuk melihat ringkasan pemeriksaan akunmu.';
  if (summary.value.total) return 'Tersimpan di server dan dapat dibuka dari halaman Riwayat.';
  return 'Belum ada pemeriksaan yang tercatat pada akun ini.';
});

async function loadSummary() {
  if (!isAuthenticated.value) {
    summary.value = { total: 0, average: 0, high: 0 };
    loading.value = false;
    return;
  }

  loading.value = true;

  try {
    const result = await request('/api/history', { query: { limit: 200 } });
    const rows = (result?.data || []).filter(
      (row) => typeof row?.overall_similarity_score === 'number',
    );

    const total = rows.length;
    const sum = rows.reduce((acc, row) => acc + row.overall_similarity_score, 0);
    const high = rows.filter((row) => {
      const label = String(row?.classification_level || '').toLowerCase();
      if (label) return label === 'tinggi';
      return row.overall_similarity_score >= 50;
    }).length;

    summary.value = {
      total,
      average: total ? Math.round(sum / total) : 0,
      high,
    };
  } catch {
    summary.value = { total: 0, average: 0, high: 0 };
  } finally {
    loading.value = false;
  }
}

async function loadLimits() {
  try {
    const info = await health();
    const bayar = info?.pembayaran;
    if (Number(bayar?.free_kuota_bulanan) >= 1) freeQuota.value = Number(bayar.free_kuota_bulanan);
    if (Number(bayar?.free_maks_mb) >= 1) freeMaxMb.value = Number(bayar.free_maks_mb);
    if (Number(bayar?.premium_maks_mb) >= 1) premiumMaxMb.value = Number(bayar.premium_maks_mb);
  } catch {
    /* gunakan nilai bawaan jika /api/health tidak terjangkau */
  }
}

onMounted(() => {
  loadSummary();
  loadLimits();
});
watch(() => auth.token, loadSummary);

const features = [
  {
    icon: CloudUpload,
    title: 'Unggah Dokumen',
    description: 'Unggah proposal atau laporan Tugas Akhir dalam format PDF atau DOCX.',
  },
  {
    icon: FileSearch,
    title: 'Ekstraksi & Informasi Dokumen',
    description: 'Sistem mengambil teks dokumen dan menampilkan informasi berkas yang diperiksa.',
  },
  {
    icon: Cpu,
    title: 'Analisis AI / LLM',
    description: 'Teks dianalisis oleh model bahasa untuk menemukan indikasi kemiripan.',
  },
  {
    icon: Gauge,
    title: 'Klasifikasi Tingkat Indikasi',
    description: 'Hasil dikelompokkan menjadi tingkat rendah, sedang, atau tinggi.',
  },
  {
    icon: ListChecks,
    title: 'Hasil & Detail Analisis',
    description: 'Lihat skor, struktur dokumen, bagian bermasalah, dan rekomendasi perbaikan.',
  },
  {
    icon: History,
    title: 'Riwayat Pemeriksaan',
    description: 'Semua pemeriksaan tersimpan dan dapat dibuka kembali kapan saja.',
  },
];

const steps = [
  {
    title: 'Unggah Dokumen',
    description: 'Pilih berkas, lengkapi judul dan jenis dokumen, lalu kirim untuk diperiksa.',
  },
  {
    title: 'Proses Pemeriksaan',
    description: 'Server memvalidasi berkas, mengekstrak teks, lalu menjalankan analisis AI/LLM.',
  },
  {
    title: 'Hasil & Detail',
    description: 'Tinjau skor kemiripan, struktur dokumen, dan bagian yang perlu diperbaiki.',
  },
  {
    title: 'Riwayat',
    description: 'Hasil tersimpan otomatis sehingga dapat dibandingkan dengan pemeriksaan lain.',
  },
];

const levels = [
  {
    icon: CheckCircle2,
    label: 'Rendah',
    range: 'Skor kemiripan kurang dari 20%',
    tone: 'text-emerald-600 bg-emerald-50 ring-emerald-100',
  },
  {
    icon: AlertTriangle,
    label: 'Sedang',
    range: 'Skor kemiripan 20% sampai 49%',
    tone: 'text-amber-600 bg-amber-50 ring-amber-100',
  },
  {
    icon: XOctagon,
    label: 'Tinggi',
    range: 'Skor kemiripan 50% atau lebih',
    tone: 'text-rose-600 bg-rose-50 ring-rose-100',
  },
];
</script>

<template>
  <div>
    <!-- Hero -->
    <section class="mx-auto max-w-7xl px-4 pb-16 pt-12 sm:px-6 lg:px-8 lg:pb-20 lg:pt-16">
      <div class="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
        <div class="animate-fade-up">
          <span :class="badge('blue', 'gap-1.5 px-3 py-1.5 text-xs')">
            <Sparkles class="h-3.5 w-3.5" />
            Analisis berbasis AI &amp; Large Language Model
          </span>

          <h1 class="mt-5 text-4xl font-bold leading-[1.1] tracking-tight text-slate-900 sm:text-5xl">
            Deteksi plagiarisme
            <span class="bg-gradient-to-r from-brand-600 to-cyan-500 bg-clip-text text-transparent">
              lebih cepat
            </span>
            dan terukur.
          </h1>

          <p class="mt-5 max-w-xl text-base leading-relaxed text-slate-600">
            Unggah proposal atau laporan Tugas Akhir, lalu periksa
            <strong class="font-semibold text-slate-800">indikasi plagiarisme</strong> dan
            <strong class="font-semibold text-slate-800">kelengkapan struktur dokumen</strong>
            secara otomatis. Hasil pemeriksaan tersimpan dan dapat dibuka kembali kapan saja.
          </p>

          <div class="mt-8 flex flex-wrap gap-3">
            <RouterLink to="/upload" :class="btn('primary', 'lg')">
              <CloudUpload class="h-4 w-4" />
              Mulai Periksa Dokumen
              <ArrowRight class="h-4 w-4" />
            </RouterLink>
            <RouterLink to="/riwayat" :class="btn('secondary', 'lg')">
              <History class="h-4 w-4" />
              Lihat Riwayat
            </RouterLink>
          </div>

          <p class="mt-5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            <Info class="h-3.5 w-3.5" />
            PDF atau DOCX &middot; Gratis {{ freeQuota }}×/bulan (maks. {{ freeMaxMb }} MB) &middot;
            <RouterLink to="/langganan" class="font-semibold text-brand-700 hover:underline">
              Premium unlimited hingga {{ premiumMaxMb }} MB
            </RouterLink>
          </p>
        </div>

        <!-- Contoh hasil -->
        <div class="animate-fade-up">
          <div class="card overflow-hidden">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
              <h2 class="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ClipboardList class="h-4 w-4 text-brand-600" />
                Contoh Hasil Pemeriksaan
              </h2>
              <span :class="badge('amber')">
                <AlertTriangle class="h-3.5 w-3.5" />
                Indikasi Sedang
              </span>
            </div>

            <div class="p-5 sm:p-6">
              <div class="flex flex-wrap items-center gap-5">
                <div
                  class="grid h-32 w-32 shrink-0 place-items-center rounded-full"
                  style="background: conic-gradient(#f59e0b 0 34%, #e2e8f0 34% 100%)"
                >
                  <div class="grid h-24 w-24 place-items-center rounded-full bg-white text-center shadow-inner">
                    <div>
                      <p class="text-2xl font-bold leading-none text-slate-900">34%</p>
                      <p class="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Kemiripan
                      </p>
                    </div>
                  </div>
                </div>

                <div class="min-w-0 flex-1">
                  <p class="text-xs font-medium text-slate-500">Judul dokumen</p>
                  <p class="mt-0.5 truncate text-sm font-semibold text-slate-900">
                    Sistem Informasi Monitoring Skripsi Berbasis Web
                  </p>
                  <p class="mt-4 text-xs font-medium text-slate-500">Struktur dokumen</p>
                  <p class="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
                    <CheckCircle2 class="h-4 w-4 text-emerald-500" />
                    18 dari 20 bagian terdeteksi
                  </p>
                </div>
              </div>

              <p class="mt-6 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
                Sumber kemiripan
              </p>

              <div class="mt-3 space-y-3">
                <div class="flex items-center gap-3">
                  <span class="w-36 shrink-0 text-xs font-medium text-slate-600">Sumber Internet</span>
                  <div class="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div class="h-full w-[55%] rounded-full bg-rose-500"></div>
                  </div>
                  <span class="w-10 text-right text-xs font-bold text-slate-700">19%</span>
                </div>
                <div class="flex items-center gap-3">
                  <span class="w-36 shrink-0 text-xs font-medium text-slate-600">Jurnal / Repositori</span>
                  <div class="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div class="h-full w-[32%] rounded-full bg-amber-500"></div>
                  </div>
                  <span class="w-10 text-right text-xs font-bold text-slate-700">11%</span>
                </div>
                <div class="flex items-center gap-3">
                  <span class="w-36 shrink-0 text-xs font-medium text-slate-600">Dokumen Internal</span>
                  <div class="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div class="h-full w-[13%] rounded-full bg-sky-500"></div>
                  </div>
                  <span class="w-10 text-right text-xs font-bold text-slate-700">4%</span>
                </div>
              </div>

              <p class="mt-6 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-500">
                <Info class="mr-1 inline h-3.5 w-3.5" />
                Angka di atas adalah <strong>contoh tampilan</strong>, bukan hasil analisis dokumen nyata.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Ringkasan aktivitas -->
    <section class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
      <div class="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Pemeriksaan Tersimpan"
          :value="totalText"
          :hint="summaryHint"
          :icon="ClipboardList"
          tone="blue"
          :loading="loading"
        />
        <StatCard
          label="Rata-rata Kemiripan"
          :value="averageText"
          hint="Dihitung dari pemeriksaan yang tersimpan."
          :icon="Gauge"
          tone="amber"
          :loading="loading"
        />
        <StatCard
          label="Indikasi Tinggi"
          :value="highText"
          hint="Pemeriksaan dengan skor kemiripan 50% atau lebih."
          :icon="ShieldAlert"
          tone="rose"
          :loading="loading"
        />
      </div>

      <p v-if="!isAuthenticated" class="mt-3 text-sm text-slate-500">
        <RouterLink to="/login" class="font-semibold text-brand-700 hover:underline">
          Masuk atau daftar
        </RouterLink>
        untuk menyimpan dan membuka kembali hasil pemeriksaanmu.
      </p>
    </section>

    <!-- Fitur -->
    <section class="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div class="max-w-2xl">
        <p class="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-600">Fitur Utama</p>
        <h2 class="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          Semua yang dibutuhkan untuk memeriksa dokumen
        </h2>
        <p class="mt-3 text-sm leading-relaxed text-slate-600">
          Fungsi yang tersedia mengikuti kebutuhan fungsional sistem, dari unggah dokumen
          sampai penyimpanan riwayat pemeriksaan.
        </p>
      </div>

      <div class="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="feature in features"
          :key="feature.title"
          class="card group p-5 transition hover:-translate-y-0.5 hover:shadow-md"
        >
          <span
            class="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-100 transition group-hover:bg-brand-600 group-hover:text-white"
          >
            <component :is="feature.icon" class="h-5 w-5" />
          </span>
          <h3 class="mt-4 text-sm font-bold text-slate-900">{{ feature.title }}</h3>
          <p class="mt-1.5 text-sm leading-relaxed text-slate-600">{{ feature.description }}</p>
        </div>
      </div>
    </section>

    <!-- Cara kerja -->
    <section class="border-y border-slate-200/80 bg-white/60">
      <div class="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
        <div class="max-w-2xl">
          <p class="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-600">Cara Kerja</p>
          <h2 class="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Empat langkah dari unggah sampai melihat hasil
          </h2>
        </div>

        <div class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div v-for="(step, index) in steps" :key="step.title" class="card p-5">
            <span class="grid h-9 w-9 place-items-center rounded-full bg-brand-50 text-sm font-bold text-brand-700">
              {{ index + 1 }}
            </span>
            <h3 class="mt-4 text-sm font-bold text-slate-900">{{ step.title }}</h3>
            <p class="mt-1.5 text-sm leading-relaxed text-slate-600">{{ step.description }}</p>
          </div>
        </div>
      </div>
    </section>

    <!-- Tingkat indikasi -->
    <section class="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div class="grid gap-8 lg:grid-cols-12">
        <div class="lg:col-span-7">
          <h2 class="text-2xl font-bold tracking-tight text-slate-900">
            Klasifikasi tingkat indikasi plagiarisme
          </h2>
          <p class="mt-2 text-sm leading-relaxed text-slate-600">
            Skor kemiripan dipetakan ke tiga kategori agar hasil mudah ditindaklanjuti.
          </p>

          <div class="mt-6 grid gap-4 sm:grid-cols-3">
            <div v-for="level in levels" :key="level.label" class="card p-5">
              <span class="grid h-9 w-9 place-items-center rounded-xl ring-1 ring-inset" :class="level.tone">
                <component :is="level.icon" class="h-4 w-4" />
              </span>
              <p class="mt-3 text-sm font-bold text-slate-900">{{ level.label }}</p>
              <p class="mt-1 text-xs leading-relaxed text-slate-500">{{ level.range }}</p>
            </div>
          </div>

          <p class="mt-4 flex items-start gap-1.5 text-xs leading-relaxed text-slate-500">
            <Info class="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Ambang batas pada prototipe ini ditetapkan agar klasifikasi dapat didemokan dan
            dapat disesuaikan melalui panel Admin.
          </p>
        </div>

        <div class="lg:col-span-5">
          <div class="card h-full bg-gradient-to-br from-brand-50 via-white to-cyan-50 p-6">
            <div class="flex items-center gap-2">
              <ShieldCheck class="h-5 w-5 text-brand-600" />
              <h3 class="text-sm font-bold text-slate-900">Catatan Penggunaan</h3>
            </div>
            <ul class="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
              <li class="flex gap-2.5">
                <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500"></span>
                <span>Hasil pemeriksaan bersifat <strong>indikasi awal</strong>, bukan keputusan akhir mengenai plagiarisme.</span>
              </li>
              <li class="flex gap-2.5">
                <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500"></span>
                <span>Analisis memerlukan koneksi internet dan layanan AI/LLM yang tersedia.</span>
              </li>
              <li class="flex gap-2.5">
                <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500"></span>
                <span>Dokumen hasil pemindaian (gambar) tidak dapat dianalisis karena teksnya tidak dapat diekstrak.</span>
              </li>
              <li class="flex gap-2.5">
                <span class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500"></span>
                <span>Dokumen bersifat rahasia dan hanya dapat diakses oleh pemiliknya.</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>

    <!-- CTA -->
    <section class="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
      <div class="overflow-hidden rounded-3xl bg-gradient-to-r from-brand-700 via-brand-600 to-cyan-600 px-6 py-10 text-white shadow-xl sm:px-10 sm:py-12">
        <div class="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 class="text-2xl font-bold tracking-tight sm:text-3xl">Siap memeriksa dokumenmu?</h2>
            <p class="mt-2 max-w-xl text-sm leading-relaxed text-brand-50">
              Unggah proposal atau laporan Tugas Akhir dan dapatkan gambaran awal tentang
              indikasi kemiripan serta kelengkapan strukturnya.
            </p>
          </div>
          <RouterLink to="/upload" :class="btn('white', 'lg', 'shrink-0')">
            <CloudUpload class="h-4 w-4" />
            Mulai Sekarang
            <ArrowRight class="h-4 w-4" />
          </RouterLink>
        </div>
      </div>
    </section>
  </div>
</template>
