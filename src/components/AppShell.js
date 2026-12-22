'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from '@/components/Sidebar';
import BottomNav from '@/components/BottomNav';
import MobileHeader from '@/components/MobileHeader';
import { UndoProvider } from '@/contexts/UndoContext';
import { StoreProvider } from '@/contexts/StoreContext';
import { ReposicaoProvider } from '@/contexts/ReposicaoContext';
import UndoToast from '@/components/UndoToast';
import LoginForm from '@/components/LoginForm';
import { supabase } from '@/lib/supabase';

const SESSION_SYNC_THROTTLE_MS = 60 * 1000;

async function establishProxySession(accessToken) {
  return fetch('/api/auth/session', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
}

export default function AppShell({ children }) {
  const pathname = usePathname();
  const isLoginRoute = pathname === '/login';
  const pathnameRef = useRef(pathname);
  const lastCookieSyncRef = useRef(0);
  const [authStatus, setAuthStatus] = useState('checking');

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (isLoginRoute) return undefined;
    let active = true;

    const redirectToLogin = async (withNext = true) => {
      await supabase.auth.signOut().catch(() => {});
      await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      if (active) {
        const currentPath = pathnameRef.current || '/';
        const target = withNext
          ? `/login?next=${encodeURIComponent(`${currentPath}${window.location.search}`)}`
          : '/login';
        window.location.replace(target);
      }
    };

    const validateSession = async (forceCookieSync = false) => {
      let { data: { session } } = await supabase.auth.getSession();
      if (!active) return;
      if (!session) {
        await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
        if (active) {
          const currentPath = pathnameRef.current || '/';
          window.location.replace(`/login?next=${encodeURIComponent(`${currentPath}${window.location.search}`)}`);
        }
        return;
      }

      const nowMs = Date.now();
      const isExpiring = session.expires_at && session.expires_at * 1000 - nowMs < 60 * 1000;
      let isExpired = !session.access_token || (session.expires_at && session.expires_at * 1000 <= nowMs);
      if (isExpiring) {
        const { data: refreshed } = await supabase.auth.refreshSession().catch(() => ({ data: {} }));
        if (refreshed?.session) {
          session = refreshed.session;
          isExpired = false;
        } else if (isExpired) {
          await redirectToLogin(true);
          return;
        }
      }

      if (!active) return;
      if (!session?.access_token || isExpired) {
        await redirectToLogin(true);
        return;
      }

      // O proxy.js já validou o cookie fd_session no servidor; com JWT local válido e não expirado,
      // libera a renderização imediatamente enquanto renova/valida o cookie em segundo plano.
      setAuthStatus('ready');

      if (!forceCookieSync && Date.now() - lastCookieSyncRef.current < SESSION_SYNC_THROTTLE_MS) {
        return;
      }
      lastCookieSyncRef.current = Date.now();

      let response = await establishProxySession(session.access_token).catch(() => null);
      if (!active) return;

      if (response?.status === 401) {
        const { data: refreshed } = await supabase.auth.refreshSession().catch(() => ({ data: {} }));
        if (refreshed?.session) {
          session = refreshed.session;
          response = await establishProxySession(session.access_token).catch(() => null);
        }
      }

      if (!active) return;

      if (response?.status === 401 || response?.status === 403) {
        await redirectToLogin(false);
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        void fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
          window.location.replace('/login');
        });
      }
    });

    void validateSession(true);
    const refreshTimer = window.setInterval(() => { void validateSession(true); }, 10 * 60 * 1000);
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible') void validateSession(false);
    };
    document.addEventListener('visibilitychange', refreshOnReturn);

    return () => {
      active = false;
      subscription.unsubscribe();
      window.clearInterval(refreshTimer);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [isLoginRoute]);

  if (isLoginRoute) return <LoginForm />;
  if (authStatus !== 'ready') {
    return <main className="auth-loading" role="status" aria-live="polite">Validando acesso ao estoque…</main>;
  }

  return (
    <UndoProvider>
      <StoreProvider>
        <ReposicaoProvider>
          <div className="app-layout">
            <Sidebar />
            <div className="main-wrapper">
              <MobileHeader />
              <main className="main-content">{children}</main>
            </div>
            <BottomNav />
            <UndoToast />
          </div>
        </ReposicaoProvider>
      </StoreProvider>
    </UndoProvider>
  );
}
