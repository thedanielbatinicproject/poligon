import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, type ReactNode } from 'react';
import type { AuthProviders, CurrentUser } from '@poligon/shared';
import { api, ApiRequestError, UNAUTHORIZED_EVENT } from './api';
import { useI18n } from './i18n';

type Session = {
  user: CurrentUser | null;
  loading: boolean;
  providers: AuthProviders | undefined;
  setUser: (user: CurrentUser | null) => void;
  logout: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);
export const ME_KEY = ['auth', 'me'] as const;

async function fetchMe(): Promise<CurrentUser | null> {
  try {
    return (await api.get<{ user: CurrentUser }>('/auth/me')).user;
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 401) return null;
    throw err;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const { setLang } = useI18n();
  const me = useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 60_000 });
  const providers = useQuery({
    queryKey: ['auth', 'providers'],
    queryFn: () => api.get<AuthProviders>('/auth/providers'),
    staleTime: Infinity,
  });

  // Any 401 means the server no longer knows this session; ask again, so a stale "signed in"
  // turns into the login page instead of error messages everywhere.
  useEffect(() => {
    const recheck = () => void queryClient.invalidateQueries({ queryKey: ME_KEY });
    window.addEventListener(UNAUTHORIZED_EVENT, recheck);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, recheck);
  }, [queryClient]);

  // A signed-in user's saved language wins over the browser's.
  const preferred = me.data?.preferredLanguage;
  useEffect(() => {
    if (preferred) setLang(preferred);
  }, [preferred, setLang]);

  const setUser = useCallback(
    (user: CurrentUser | null) => queryClient.setQueryData(ME_KEY, user),
    [queryClient],
  );
  const logout = useCallback(async () => {
    await api.post('/auth/logout');
    // Set the user on the query the page is watching first. clear() would remove that query,
    // and the header would keep showing the old user from it until a reload.
    queryClient.setQueryData(ME_KEY, null);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
  }, [queryClient]);

  return (
    <SessionContext.Provider
      value={{
        user: me.data ?? null,
        loading: me.isPending,
        providers: providers.data,
        setUser,
        logout,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession outside SessionProvider');
  return ctx;
}
