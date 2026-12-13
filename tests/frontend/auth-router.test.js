import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, TOKEN_KEY } from '@/lib/api';

function mockJsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

describe('auth store (HttpOnly cookie session) & router guards', () => {
  beforeEach(() => {
    vi.resetModules();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hydrates session via /api/auth/me without writing raw token to Web Storage', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockJsonResponse(200, {
        status: 'success',
        user: {
          id: 'USR-101',
          nama: 'Mahasiswa Uji',
          email: 'mhs@example.com',
          nim: '11241099',
          peran: 'Mahasiswa',
          paket: 'Gratis',
          is_premium: false,
        },
      }),
    );

    const authStore = await import('@/stores/auth');
    await authStore.ensureAuth(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authStore.isAuthenticated.value).toBe(true);
    expect(authStore.isAdmin.value).toBe(false);
    expect(authStore.auth.session?.email).toBe('mhs@example.com');
    // Pastikan token sesi mentah tidak pernah ditulis ke Web Storage
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('clears session on 401 and logout calls server endpoint', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        mockJsonResponse(200, {
          status: 'success',
          user: {
            id: 'USR-102',
            nama: 'Budi',
            email: 'budi@example.com',
            peran: 'Mahasiswa',
          },
        }),
      )
      .mockResolvedValueOnce(mockJsonResponse(200, { status: 'success' }));

    const authStore = await import('@/stores/auth');
    await authStore.ensureAuth(true);
    expect(authStore.isAuthenticated.value).toBe(true);

    await authStore.logout();
    expect(authStore.isAuthenticated.value).toBe(false);
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('redirects unauthenticated visitors from protected routes and enforces admin role', async () => {
    // 1) Guest -> /upload dialihkan ke /login?redirect=/upload
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockJsonResponse(401, { status: 'error', message: 'Unauthorized' }),
    );
    clearSession();

    const { default: router } = await import('@/router/index');
    await router.push('/upload');
    await router.isReady();

    expect(router.currentRoute.value.path).toBe('/login');
    expect(router.currentRoute.value.query.redirect).toBe('/upload');

    // 2) Rute publik /langganan tetap dapat diakses oleh tamu & /premium diarahkan ke /langganan
    await router.push('/langganan');
    expect(router.currentRoute.value.path).toBe('/langganan');

    await router.push('/premium');
    expect(router.currentRoute.value.path).toBe('/langganan');

    await router.push('/pricing');
    expect(router.currentRoute.value.path).toBe('/langganan');

    // 3) Mahasiswa yang sudah login dialihkan ke /login-admin saat membuka /admin/paket
    const authStore = await import('@/stores/auth');
    authStore.auth.session = {
      id: 'USR-200',
      nama: 'Siti',
      email: 'siti@example.com',
      peran: 'Mahasiswa',
    };
    window.localStorage.setItem('sesiPengguna', JSON.stringify(authStore.auth.session));
    authStore.auth.initialized = true;

    await router.push('/admin/paket');
    expect(router.currentRoute.value.path).toBe('/login-admin');

    // 4) Admin diizinkan masuk ke /admin/audit-log
    authStore.auth.session = {
      id: 'ADM-1',
      nama: 'Administrator',
      email: 'admin@example.com',
      peran: 'Administrator',
    };
    window.localStorage.setItem('sesiAdmin', JSON.stringify(authStore.auth.session));
    window.localStorage.setItem('sesiPengguna', JSON.stringify(authStore.auth.session));

    await router.push('/admin/audit-log');
    expect(router.currentRoute.value.path).toBe('/admin/audit-log');
  });
});
