import { createRouter, createWebHistory } from 'vue-router';
import { auth, ensureAuth, isAdmin, isAuthenticated, refreshAuth } from '@/stores/auth';

import UserLayout from '@/layouts/UserLayout.vue';
import AdminLayout from '@/layouts/AdminLayout.vue';

const routes = [
  {
    path: '/',
    component: UserLayout,
    children: [
      {
        path: '',
        name: 'home',
        component: () => import('@/views/HomeView.vue'),
        meta: { title: 'Beranda' },
      },
      {
        path: 'upload',
        name: 'upload',
        component: () => import('@/views/UploadView.vue'),
        meta: { title: 'Unggah Dokumen', requiresAuth: true },
      },
      {
        path: 'riwayat',
        name: 'history',
        component: () => import('@/views/HistoryView.vue'),
        meta: { title: 'Riwayat Pemeriksaan', requiresAuth: true },
      },
      {
        path: 'hasil/:id',
        name: 'result',
        component: () => import('@/views/ResultView.vue'),
        meta: { title: 'Hasil Analisis', requiresAuth: true },
      },
      {
        path: 'profil',
        name: 'profile',
        component: () => import('@/views/ProfileView.vue'),
        meta: { title: 'Profil & Keamanan', requiresAuth: true },
      },
      {
        path: 'langganan',
        name: 'pricing',
        component: () => import('@/views/PricingView.vue'),
        meta: { title: 'Paket & Pembayaran Premium' },
      },
    ],
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { title: 'Masuk', guestOnly: true },
  },
  {
    path: '/login-admin',
    name: 'login-admin',
    component: () => import('@/views/AdminLoginView.vue'),
    meta: { title: 'Masuk Admin', guestOnly: 'Administrator' },
  },
  {
    path: '/reset-password',
    name: 'reset-password',
    component: () => import('@/views/ResetPasswordView.vue'),
    meta: { title: 'Reset Password' },
  },
  {
    path: '/verifikasi-email',
    name: 'verify-email',
    component: () => import('@/views/VerifyEmailView.vue'),
    meta: { title: 'Verifikasi Email' },
  },
  {
    path: '/admin',
    component: AdminLayout,
    meta: { requiresAuth: true, role: 'Administrator' },
    children: [
      { path: '', redirect: { name: 'admin-users' } },
      {
        path: 'pengguna',
        name: 'admin-users',
        component: () => import('@/views/admin/UsersView.vue'),
        meta: { title: 'Data Pengguna' },
      },
      {
        path: 'dokumen',
        name: 'admin-documents',
        component: () => import('@/views/admin/DocumentsView.vue'),
        meta: { title: 'Dokumen Pengguna' },
      },
      {
        path: 'riwayat',
        name: 'admin-history',
        component: () => import('@/views/admin/AdminHistoryView.vue'),
        meta: { title: 'Riwayat Pemeriksaan' },
      },
      {
        path: 'pembayaran',
        name: 'admin-payments',
        component: () => import('@/views/admin/AdminPaymentsView.vue'),
        meta: { title: 'Pembayaran Premium' },
      },
      {
        path: 'paket',
        name: 'admin-plans',
        component: () => import('@/views/admin/AdminPlansView.vue'),
        meta: { title: 'Paket & Rekening' },
      },
      {
        path: 'ai',
        name: 'admin-ai',
        component: () => import('@/views/admin/AiConfigView.vue'),
        meta: { title: 'Pengaturan AI' },
      },
      {
        path: 'audit-log',
        name: 'admin-audit-logs',
        component: () => import('@/views/admin/AdminAuditLogsView.vue'),
        meta: { title: 'Audit Log Admin' },
      },
    ],
  },

  /* ---- Pengalihan tautan lama (multi-halaman) ke rute SPA ---- */
  { path: '/index.html', redirect: '/' },
  { path: '/upload.html', redirect: '/upload' },
  { path: '/riwayat.html', redirect: '/riwayat' },
  {
    path: '/result.html',
    redirect: (to) => (to.query.id ? `/hasil/${to.query.id}` : '/riwayat'),
  },
  {
    path: '/login.html',
    redirect: (to) => ({ path: '/login', query: to.query }),
  },
  {
    path: '/login-admin.html',
    redirect: (to) => ({ path: '/login-admin', query: to.query }),
  },
  { path: '/admin-pengguna.html', redirect: '/admin/pengguna' },
  { path: '/admin-dokumen.html', redirect: '/admin/dokumen' },
  { path: '/admin-riwayat.html', redirect: '/admin/riwayat' },
  { path: '/admin-ai.html', redirect: '/admin/ai' },

  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { title: 'Halaman Tidak Ditemukan' },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash) return { el: to.hash, behavior: 'smooth' };
    return { top: 0 };
  },
});

router.beforeEach(async (to) => {
  if (!auth.initialized) {
    await ensureAuth();
  } else {
    refreshAuth();
  }

  if (to.meta.requiresAuth) {
    if (!isAuthenticated.value) {
      const target = to.meta.role === 'Administrator' ? '/login-admin' : '/login';
      return { path: target, query: { redirect: to.fullPath } };
    }

    if (to.meta.role === 'Administrator' && !isAdmin.value) {
      return { path: '/login-admin', query: { redirect: to.fullPath } };
    }
  }

  if (to.meta.guestOnly && isAuthenticated.value) {
    if (to.meta.guestOnly === 'Administrator' && !isAdmin.value) return true;
    return isAdmin.value ? '/admin/pengguna' : '/upload';
  }

  return true;
});

router.afterEach((to) => {
  document.title = to.meta.title
    ? `${to.meta.title} — Deteksi Plagiarisme`
    : 'Deteksi Plagiarisme — Proposal & Laporan Tugas Akhir';
});

export default router;
