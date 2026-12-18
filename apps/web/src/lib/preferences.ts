import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import type { DocumentViewState, UpdatePreferencesRequest, UserPreferences } from '@poligon/shared';
import { api } from './api';
import { useSession } from './session';

/*
 * Remembered UI state, as v2 had it: the page someone was on, the last document and where
 * they were in each document. Kept on the server, so a closed tab (or another device) opens
 * exactly where it was left.
 */

const PREFS_KEY = ['users', 'me', 'preferences'] as const;
const PATH = '/users/me/preferences';

/** Pages worth returning to; login and email-link pages are not. */
const REMEMBERED = /^\/(documents|tasks|profile|admin|mentor|playground)?(\/|$|\?)/;

export function isRememberedRoute(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && REMEMBERED.test(path);
}

/**
 * Where to go right after signing in without a ?next=: the page the user was on last time,
 * but a document only if it still exists and they may still open it.
 */
export async function returnRoute(): Promise<string> {
  const fallback = '/documents';
  try {
    const { preferences } = await api.get<{ preferences: UserPreferences }>(PATH);
    const target = preferences.lastRoute;
    if (!target || target === '/' || !isRememberedRoute(target)) return fallback;
    const doc = /^\/documents\/(\d+)(?:[/?]|$)/.exec(target);
    if (doc) await api.get(`/documents/${doc[1]}`);
    return target;
  } catch {
    return fallback;
  }
}

/** The path the page was loaded with, before any client-side navigation. */
const initialPath = window.location.pathname;
let restoreDecided = false;

export function usePreferences() {
  const { user } = useSession();
  return useQuery({
    queryKey: [...PREFS_KEY, user?.id],
    queryFn: async () => (await api.get<{ preferences: UserPreferences }>(PATH)).preferences,
    enabled: !!user,
    staleTime: Infinity,
    retry: false,
  });
}

function useSavePreferences() {
  const queryClient = useQueryClient();
  const { user } = useSession();
  return useCallback(
    (patch: UpdatePreferencesRequest, keepalive = false) => {
      queryClient.setQueryData<UserPreferences>([...PREFS_KEY, user?.id], (old) => {
        if (!old) return old;
        const next = { ...old };
        if (patch.lastRoute !== undefined) next.lastRoute = patch.lastRoute;
        if (patch.lastDocumentId !== undefined) next.lastDocumentId = patch.lastDocumentId;
        if (patch.document) {
          next.documents = {
            ...old.documents,
            [patch.document.documentId]: patch.document.state,
          };
        }
        return next;
      });
      const send = keepalive ? api.patchKeepalive(PATH, patch) : api.patch(PATH, patch);
      // Losing a remembered position is not worth an error message.
      void send.catch(() => undefined);
    },
    [queryClient, user?.id],
  );
}

/**
 * Opening the site at `/` goes back to the page the user was on last time; every later page
 * change is remembered. Returns true while that decision is pending, so Home does not flash.
 */
export function useRouteMemory(): boolean {
  const { user, loading } = useSession();
  const prefs = usePreferences();
  const save = useSavePreferences();
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname + location.search;

  const waiting = loading || (!!user && prefs.isPending);
  const target = prefs.data?.lastRoute;
  const willRestore =
    !restoreDecided &&
    !waiting &&
    !!user &&
    initialPath === '/' &&
    location.pathname === '/' &&
    !!target &&
    target !== '/' &&
    isRememberedRoute(target);

  useEffect(() => {
    if (restoreDecided || waiting) return;
    restoreDecided = true;
    if (willRestore && target) navigate(target, { replace: true });
  }, [waiting, willRestore, target, navigate]);

  useEffect(() => {
    if (waiting || !user || !isRememberedRoute(path)) return;
    if (prefs.data?.lastRoute === path) return;
    const timer = window.setTimeout(() => save({ lastRoute: path }), 800);
    return () => window.clearTimeout(timer);
  }, [waiting, user, path, prefs.data?.lastRoute, save]);

  // Show nothing at `/` until it is known whether to go elsewhere, so Home does not flash.
  return (
    (!restoreDecided && waiting && location.pathname === '/' && initialPath === '/') || willRestore
  );
}

/**
 * Where the user was in one document. `initial` is read once when the document opens
 * (wait for `ready` before showing the editor);
 * `update` is cheap to call on every cursor move: it saves a second after the last one,
 * and at once when the page is left or the tab closed.
 */
export function useDocumentViewState(documentId: number) {
  const prefs = usePreferences();
  const save = useSavePreferences();
  const pending = useRef<DocumentViewState | null>(null);
  const timer = useRef<number | null>(null);
  // Read once, when the preferences have arrived; later saves must not move the cursor.
  const read = () => ({ value: prefs.data?.documents[String(documentId)] });
  const [initial, setInitial] = useState<{ value: DocumentViewState | undefined } | null>(() =>
    prefs.isLoading ? null : read(),
  );
  if (initial === null && !prefs.isLoading) setInitial(read());

  const flush = useCallback(
    (keepalive = false) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      const state = pending.current;
      pending.current = null;
      if (state) save({ document: { documentId, state } }, keepalive);
    },
    [documentId, save],
  );

  const update = useCallback(
    (state: Partial<DocumentViewState>) => {
      const base = pending.current ??
        prefs.data?.documents[String(documentId)] ?? { anchor: 0, head: 0, scrollTop: 0 };
      pending.current = { ...base, ...state };
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => flush(), 1000);
    },
    [documentId, flush, prefs.data],
  );

  useEffect(() => {
    save({ lastDocumentId: documentId });
  }, [documentId, save]);

  useEffect(() => {
    const onHide = () => flush(true);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      flush(true);
    };
  }, [flush]);

  return { ready: initial !== null, initial: initial?.value, update };
}

/** A small UI choice (a tab, a filter) remembered in this browser. */
export function useStoredState<T extends string | boolean>(
  key: string,
  fallback: T,
  allowed?: readonly T[],
): [T, (v: T) => void] {
  const storageKey = `poligon.${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return fallback;
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== typeof fallback) return fallback;
      return !allowed || allowed.includes(parsed as T) ? (parsed as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const set = useCallback(
    (v: T) => {
      setValue(v);
      try {
        localStorage.setItem(storageKey, JSON.stringify(v));
      } catch {
        // Storage full or disabled: the choice just is not remembered.
      }
    },
    [storageKey],
  );
  return [value, set];
}
