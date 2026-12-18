import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import type { UserRole } from '@poligon/shared';
import { safeNext } from '../lib/navigation';
import { returnRoute, useRouteMemory } from '../lib/preferences';
import { useSession } from '../lib/session';
import { Loading } from '../ui/states';
import { Footer } from './Footer';
import { Header } from './Header';

const ChatWidget = lazy(() => import('../components/chat/ChatWidget'));

export function AppLayout() {
  const { user, loading } = useSession();
  const restoring = useRouteMemory();
  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Preskoči na sadržaj
      </a>
      <Header />
      <div id="main" className="app__main">
        {loading || restoring ? (
          <Loading />
        ) : (
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        )}
      </div>
      <Footer />
      {user && (
        <Suspense fallback={null}>
          <ChatWidget />
        </Suspense>
      )}
    </div>
  );
}

/** Pages behind login; with `roles`, only for those global roles. */
export function RequireUser({ roles }: { roles?: UserRole[] }) {
  const { user } = useSession();
  const location = useLocation();
  if (!user) {
    return (
      <Navigate
        to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  }
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/**
 * Login and registration pages redirect away once signed in: to ?next= when given, otherwise
 * back to the page the user was on last time (see returnRoute).
 */
export function GuestOnly() {
  const { user } = useSession();
  const [params] = useSearchParams();
  if (user) return <AfterSignIn next={params.get('next')} />;
  return <Outlet />;
}

function AfterSignIn({ next }: { next: string | null }) {
  const [target, setTarget] = useState<string | null>(next ? safeNext(next) : null);
  useEffect(() => {
    if (target) return;
    let live = true;
    void returnRoute().then((t) => live && setTarget(t));
    return () => {
      live = false;
    };
  }, [target]);
  return target ? <Navigate to={target} replace /> : <Loading />;
}
