import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { Conversation, Message, MessageHistory, PublicUser } from '@poligon/shared';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useSocketEvent } from '../../lib/realtime';
import { useStoredState } from '../../lib/preferences';
import { useSession } from '../../lib/session';
import { Avatar } from '../../ui/Avatar';
import { BackIcon, ChatIcon, CloseIcon, PlusIcon } from '../../ui/icons';
import { UserPicker } from '../UserPicker';
import { Conversations } from './Conversations';
import { CONVERSATIONS_KEY, UNREAD_KEY, threadKey } from './keys';
import { Thread } from './Thread';
import { playChime } from './sound';
import { useChatLayout } from './useChatLayout';

const CLOSE_MS = 160;

function ExpandIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {expanded ? (
        <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
      ) : (
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
      )}
    </svg>
  );
}

function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M11 5 6 9H2v6h4l5 4z" />
      {muted ? (
        <path d="m23 9-6 6M17 9l6 6" />
      ) : (
        <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
      )}
    </svg>
  );
}

function DockIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M14 15h4v-4" />
    </svg>
  );
}

/**
 * The chat button and its window. The button can be dragged to any height on either side; the
 * window opens next to it, can be dragged by its header, resized from the corner and enlarged.
 * Both always stay inside the viewport. It stays open across page changes.
 */
export default function ChatWidget() {
  const { t } = useI18n();
  const { user } = useSession();
  const queryClient = useQueryClient();
  const layout = useChatLayout();
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const [partner, setPartner] = useState<PublicUser | null>(null);
  const [composing, setComposing] = useState(false);
  const [peek, setPeek] = useState<{ message: Message; from: PublicUser | null } | null>(null);
  const [nudge, setNudge] = useState(0);
  const [muted, setMuted] = useStoredState<boolean>('chat.muted', false);
  const mutedRef = useRef(muted);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  const open = phase === 'open';
  const openRef = useRef({ open, partnerId: partner?.id });
  useEffect(() => {
    openRef.current = { open, partnerId: partner?.id };
  }, [open, partner?.id]);

  const unread = useQuery({
    queryKey: UNREAD_KEY,
    queryFn: async () => (await api.get<{ count: number }>('/messages/unread-count')).count,
  });

  const show = useCallback(() => setPhase('open'), []);
  const hide = useCallback(() => {
    setPhase((p) => (p === 'open' ? 'closing' : p));
    window.setTimeout(() => setPhase((p) => (p === 'closing' ? 'closed' : p)), CLOSE_MS);
  }, []);
  const toggle = () => (open ? hide() : show());

  // Esc closes the window (unless a dialog above it is open).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) hide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, hide]);

  // New messages: update the open thread in place, refresh the counters, and show a preview
  // by the button when the message is not already in view.
  const onNew = useCallback(
    (p: { message: Message }) => {
      const other = p.message.senderId === user?.id ? p.message.recipientId : p.message.senderId;
      queryClient.setQueryData<InfiniteData<MessageHistory>>(threadKey(other), (data) => {
        if (!data || data.pages[0]?.items.some((m) => m.id === p.message.id)) return data;
        const [first, ...rest] = data.pages;
        return { ...data, pages: [{ ...first!, items: [p.message, ...first!.items] }, ...rest] };
      });
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_KEY });
      void queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
      const incoming = p.message.senderId !== user?.id;
      const inView = openRef.current.open && openRef.current.partnerId === other;
      if (incoming && !mutedRef.current && (!inView || document.hidden)) playChime();
      if (incoming && !inView) {
        const known = queryClient
          .getQueryData<Conversation[]>(CONVERSATIONS_KEY)
          ?.find((c) => c.partner.id === other)?.partner;
        setPeek({ message: p.message, from: known ?? null });
        setNudge((n) => n + 1);
        if (!known) {
          void api.get<{ user: PublicUser }>(`/users/${other}`).then(
            ({ user: from }) =>
              setPeek((cur) => (cur?.message.id === p.message.id ? { ...cur, from } : cur)),
            () => undefined,
          );
        }
      }
    },
    [queryClient, user?.id],
  );
  const onChanged = useCallback(
    (p: { message: Message }) => {
      const other = p.message.senderId === user?.id ? p.message.recipientId : p.message.senderId;
      queryClient.setQueryData<InfiniteData<MessageHistory>>(
        threadKey(other),
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((pg) => ({
              ...pg,
              items: pg.items.map((m) => (m.id === p.message.id ? p.message : m)),
            })),
          },
      );
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_KEY });
    },
    [queryClient, user?.id],
  );
  const onRead = useCallback(
    (p: { readerId: number; partnerId: number; upTo: number }) => {
      // Either the partner read our messages (show ✓✓) or we read theirs on another tab.
      const other = p.readerId === user?.id ? p.partnerId : p.readerId;
      void queryClient.invalidateQueries({ queryKey: threadKey(other) });
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_KEY });
      void queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
    },
    [queryClient, user?.id],
  );
  useSocketEvent('message.new', onNew);
  useSocketEvent('message.deleted', onChanged);
  useSocketEvent('message.read', onRead);

  // The preview fades away on its own.
  useEffect(() => {
    if (!peek) return;
    const h = window.setTimeout(() => setPeek(null), 6000);
    return () => window.clearTimeout(h);
  }, [peek]);

  const count = unread.data ?? 0;

  // The unread count also shows in the browser tab's title: "(3) Poligon".
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\) /, '');
    document.title = count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base;
  }, [count]);
  const openThread = (u: PublicUser) => {
    setPartner(u);
    setComposing(false);
    setPeek(null);
    show();
  };

  const panelClass = [
    'chat__panel',
    'card',
    `chat__panel--${layout.side}`,
    phase === 'closing' && 'chat__panel--closing',
    layout.narrow && 'chat__panel--narrow',
    layout.dragging === 'panel' && 'chat__panel--dragging',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      {phase !== 'closed' && (
        <section
          className={panelClass}
          style={layout.panelStyle}
          aria-label={t('Poruke', 'Messages')}
        >
          <header
            className={`chat__head${layout.narrow ? '' : ' chat__head--drag'}`}
            {...layout.headHandlers}
            onDoubleClick={(e) => {
              if (!(e.target as Element).closest('button') && !layout.narrow)
                layout.toggleExpanded();
            }}
            title={layout.narrow ? undefined : t('Povuci za pomicanje', 'Drag to move')}
          >
            {partner || composing ? (
              <button
                className="btn btn--icon btn--ghost"
                aria-label={t('Natrag', 'Back')}
                onClick={() => {
                  setPartner(null);
                  setComposing(false);
                }}
              >
                <BackIcon />
              </button>
            ) : null}
            {partner && <Avatar user={partner} size={28} />}
            <div className="grow chat__title">
              <h2>
                {partner
                  ? partner.displayName
                  : composing
                    ? t('Nova poruka', 'New message')
                    : t('Poruke', 'Messages')}
              </h2>
              {!partner && !composing && count > 0 && (
                <span className="muted small">{t(`${count} nepročitanih`, `${count} unread`)}</span>
              )}
            </div>
            {!partner && !composing && (
              <button
                className="btn btn--icon btn--ghost"
                aria-label={t('Nova poruka', 'New message')}
                title={t('Nova poruka', 'New message')}
                onClick={() => setComposing(true)}
              >
                <PlusIcon />
              </button>
            )}
            <button
              className="btn btn--icon btn--ghost"
              aria-label={muted ? t('Uključi zvuk', 'Unmute') : t('Isključi zvuk', 'Mute')}
              aria-pressed={muted}
              title={
                muted
                  ? t('Zvuk novih poruka je isključen', 'New message sound is off')
                  : t('Zvuk novih poruka je uključen', 'New message sound is on')
              }
              onClick={() => {
                setMuted(!muted);
                if (muted) playChime();
              }}
            >
              <SoundIcon muted={muted} />
            </button>
            {!layout.narrow && !layout.docked && (
              <button
                className="btn btn--icon btn--ghost"
                aria-label={t('Vrati uz gumb', 'Dock by the button')}
                title={t('Vrati uz gumb', 'Dock by the button')}
                onClick={layout.dock}
              >
                <DockIcon />
              </button>
            )}
            {!layout.narrow && (
              <button
                className="btn btn--icon btn--ghost"
                aria-label={layout.expanded ? t('Smanji', 'Shrink') : t('Povećaj', 'Enlarge')}
                title={layout.expanded ? t('Smanji', 'Shrink') : t('Povećaj', 'Enlarge')}
                onClick={layout.toggleExpanded}
              >
                <ExpandIcon expanded={layout.expanded} />
              </button>
            )}
            <button
              className="btn btn--icon btn--ghost"
              aria-label={t('Zatvori', 'Close')}
              title={t('Zatvori (Esc)', 'Close (Esc)')}
              onClick={hide}
            >
              <CloseIcon />
            </button>
          </header>
          <div className="chat__body" key={partner?.id ?? (composing ? 'new' : 'list')}>
            {partner ? (
              <Thread partner={partner} />
            ) : composing ? (
              <div className="chat__compose">
                <UserPicker
                  label={t('Kome', 'To')}
                  value={null}
                  exclude={user ? [user.id] : []}
                  onChange={(u) => u && openThread(u)}
                />
                <p className="muted small">
                  {t(
                    'Upišite ime ili email osobe kojoj želite pisati.',
                    'Type the name or email of the person to write to.',
                  )}
                </p>
              </div>
            ) : (
              <Conversations onOpen={openThread} />
            )}
          </div>
          {!layout.narrow && (
            <div
              className="chat__grip"
              aria-hidden="true"
              title={t('Povuci za promjenu veličine', 'Drag to resize')}
              {...layout.resizeHandlers}
            />
          )}
        </section>
      )}

      {peek && !open && (
        <button
          className={`chat__peek chat__peek--${layout.side}`}
          style={{
            top: Math.max(8, layout.fabStyle.top - 76),
            ...(layout.side === 'right'
              ? { right: layout.fabRight }
              : { left: layout.fabStyle.left }),
          }}
          onClick={() => {
            if (peek.from) openThread(peek.from);
            else show();
          }}
        >
          {peek.from && <Avatar user={peek.from} size={30} />}
          <span className="chat__peek-text">
            <strong>{peek.from?.displayName ?? t('Nova poruka', 'New message')}</strong>
            <span className="small">{peek.message.body}</span>
          </span>
        </button>
      )}

      {!(layout.narrow && phase !== 'closed') && (
        <button
          className={[
            'chat__fab',
            open && 'chat__fab--open',
            layout.dragging === 'fab' && 'chat__fab--dragging',
          ]
            .filter(Boolean)
            .join(' ')}
          key={`fab-${nudge}`}
          data-nudge={nudge > 0 ? 'true' : undefined}
          style={layout.fabStyle}
          aria-label={
            count
              ? t(`Poruke, ${count} nepročitanih`, `Messages, ${count} unread`)
              : t('Poruke', 'Messages')
          }
          title={t('Poruke (povuci za pomicanje)', 'Messages (drag to move)')}
          aria-expanded={open}
          {...layout.fabHandlers}
          onClick={() => {
            if (layout.consumeDrag()) return;
            toggle();
          }}
        >
          <span className="chat__fab-icon chat__fab-icon--chat">
            <ChatIcon size={22} />
          </span>
          <span className="chat__fab-icon chat__fab-icon--close">
            <CloseIcon size={22} />
          </span>
          {count > 0 && (
            <span className="chat__badge" key={count}>
              {count > 99 ? '99+' : count}
            </span>
          )}
        </button>
      )}
    </>
  );
}
