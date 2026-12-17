import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import type { Conversation, Message, MessageHistory, PublicUser } from '@poligon/shared';
import { MESSAGE_MAX_LENGTH } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSocketEvent } from '../../lib/realtime';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { BackIcon, ChatIcon, CloseIcon, PlusIcon, SendIcon, TrashIcon } from '../../ui/icons';
import { Loading } from '../../ui/states';
import { UserPicker } from '../UserPicker';

const UNREAD_KEY = ['messages', 'unread'];
const CONVERSATIONS_KEY = ['messages', 'conversations'];
const threadKey = (partnerId: number) => ['messages', 'thread', partnerId];

/**
 * The chat button in the corner and its panel. It sits in a fixed spot with a fixed size
 * (v2's draggable window could end up off screen, #3), and stays open across page changes.
 */
export default function ChatWidget() {
  const { t } = useI18n();
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [partner, setPartner] = useState<PublicUser | null>(null);
  const [composing, setComposing] = useState(false);

  const unread = useQuery({
    queryKey: UNREAD_KEY,
    queryFn: async () => (await api.get<{ count: number }>('/messages/unread-count')).count,
  });

  // New messages: update the open thread in place, refresh the counters.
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

  const count = unread.data ?? 0;

  return (
    <div className="chat">
      {open && (
        <section className="chat__panel card" aria-label={t('Poruke', 'Messages')}>
          <header className="chat__head">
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
            <h2 className="grow">
              {partner
                ? partner.displayName
                : composing
                  ? t('Nova poruka', 'New message')
                  : t('Poruke', 'Messages')}
            </h2>
            {!partner && !composing && (
              <button
                className="btn btn--icon btn--ghost"
                aria-label={t('Nova poruka', 'New message')}
                onClick={() => setComposing(true)}
              >
                <PlusIcon />
              </button>
            )}
            <button
              className="btn btn--icon btn--ghost"
              aria-label={t('Zatvori', 'Close')}
              onClick={() => setOpen(false)}
            >
              <CloseIcon />
            </button>
          </header>
          {partner ? (
            <Thread partner={partner} />
          ) : composing ? (
            <div className="chat__compose">
              <UserPicker
                label={t('Kome', 'To')}
                value={null}
                exclude={user ? [user.id] : []}
                onChange={(u) => {
                  if (u) {
                    setPartner(u);
                    setComposing(false);
                  }
                }}
              />
            </div>
          ) : (
            <Conversations onOpen={setPartner} />
          )}
        </section>
      )}
      <button
        className="chat__fab"
        aria-label={
          count
            ? t(`Poruke, ${count} nepročitanih`, `Messages, ${count} unread`)
            : t('Poruke', 'Messages')
        }
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ChatIcon size={22} />
        {count > 0 && <span className="chat__badge">{count > 99 ? '99+' : count}</span>}
      </button>
    </div>
  );
}

function Conversations({ onOpen }: { onOpen: (u: PublicUser) => void }) {
  const { t, lang } = useI18n();
  const { user } = useSession();
  const list = useQuery({
    queryKey: CONVERSATIONS_KEY,
    queryFn: async () =>
      (await api.get<{ items: Conversation[] }>('/messages/conversations')).items,
  });
  if (list.isPending) return <Loading />;
  if (list.isError)
    return (
      <div className="state state--error">
        {t('Poruke se ne mogu učitati.', 'Could not load messages.')}
      </div>
    );
  if (list.data.length === 0) {
    return (
      <div className="state muted">
        {t(
          'Još nemate poruka. Započnite razgovor gumbom +.',
          'No messages yet. Start a conversation with +.',
        )}
      </div>
    );
  }
  return (
    <ul className="list chat__list">
      {list.data.map((c) => (
        <li key={c.partner.id}>
          <button className="list-item list-item--button" onClick={() => onOpen(c.partner)}>
            <Avatar user={c.partner} size={34} />
            <span className="grow chat__preview">
              <span className="row">
                <strong className="grow">{c.partner.displayName}</strong>
                <span className="muted small">{formatRelative(c.lastMessage.sentAt, lang)}</span>
              </span>
              <span className="muted small chat__snippet">
                {c.lastMessage.senderId === user?.id && `${t('Vi', 'You')}: `}
                {c.lastMessage.deleted ? (
                  <em>{t('poruka je obrisana', 'message deleted')}</em>
                ) : (
                  c.lastMessage.body
                )}
              </span>
            </span>
            {c.unreadCount > 0 && <span className="badge badge--danger">{c.unreadCount}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Thread({ partner }: { partner: PublicUser }) {
  const { t, lang } = useI18n();
  const { user } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const thread = useInfiniteQuery({
    queryKey: threadKey(partner.id),
    queryFn: ({ pageParam }) =>
      api.get<MessageHistory>(`/messages/${partner.id}${qs({ before: pageParam, limit: 50 })}`),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items[last.items.length - 1]?.id : undefined),
  });

  // Oldest first for display; pages arrive newest first.
  const messages = (thread.data?.pages ?? [])
    .flatMap((p) => p.items)
    .slice()
    .reverse();
  const canReply = thread.data?.pages[0]?.canReply ?? true;
  const lastId = messages[messages.length - 1]?.id;
  const unreadFromPartner = messages.some((m) => m.senderId === partner.id && !m.readAt);

  useEffect(() => {
    if (!unreadFromPartner) return;
    void api.post(`/messages/${partner.id}/read`).then(() => {
      void queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_KEY });
    });
  }, [partner.id, unreadFromPartner, lastId, queryClient]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [lastId, thread.isSuccess]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      const { message } = await api.post<{ message: Message }>(`/messages/${partner.id}`, { body });
      setText('');
      stickToBottom.current = true;
      queryClient.setQueryData<InfiniteData<MessageHistory>>(threadKey(partner.id), (data) => {
        if (!data || data.pages[0]?.items.some((m) => m.id === message.id)) return data;
        const [first, ...rest] = data.pages;
        return { ...data, pages: [{ ...first!, items: [message, ...first!.items] }, ...rest] };
      });
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_KEY });
    } catch (err) {
      toast.error(err);
    } finally {
      setSending(false);
    }
  };

  const remove = async (m: Message) => {
    const ok = await confirm({
      title: t('Obrisati poruku?', 'Delete message?'),
      message: t(
        'Poruka će nestati i za primatelja.',
        'The message disappears for the recipient too.',
      ),
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/messages/${partner.id}/${m.id}`);
    } catch (err) {
      toast.error(err);
    }
  };

  const clear = async () => {
    const ok = await confirm({
      title: t('Očistiti razgovor?', 'Clear conversation?'),
      message: t(
        'Dosadašnje poruke nestat će samo iz vašeg prikaza.',
        'Earlier messages disappear from your view only.',
      ),
      confirmLabel: t('Očisti', 'Clear'),
    });
    if (!ok) return;
    try {
      await api.delete(`/messages/${partner.id}`);
      void queryClient.invalidateQueries({ queryKey: threadKey(partner.id) });
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_KEY });
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <>
      <div
        className="chat__messages"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          if (el.scrollTop < 40 && thread.hasNextPage && !thread.isFetchingNextPage)
            void thread.fetchNextPage();
        }}
      >
        {thread.isPending && <Loading />}
        {thread.hasNextPage && (
          <button className="btn btn--link btn--sm" onClick={() => void thread.fetchNextPage()}>
            {t('Starije poruke', 'Older messages')}
          </button>
        )}
        {messages.map((m) => {
          const mine = m.senderId === user?.id;
          return (
            <div key={m.id} className={`msg ${mine ? 'msg--mine' : 'msg--theirs'}`}>
              <div className="msg__bubble">
                {m.deleted ? (
                  <em className="muted">{t('poruka je obrisana', 'message deleted')}</em>
                ) : (
                  m.body
                )}
              </div>
              <div className="msg__meta muted">
                {formatRelative(m.sentAt, lang)}
                {mine && !m.deleted && (m.readAt ? ' · ✓✓' : ' · ✓')}
                {mine && !m.deleted && (
                  <button
                    className="msg__delete"
                    aria-label={t('Obriši poruku', 'Delete message')}
                    onClick={() => void remove(m)}
                  >
                    <TrashIcon size={12} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {thread.isSuccess && messages.length === 0 && (
          <div className="state muted">
            {t('Pošaljite prvu poruku.', 'Send the first message.')}
          </div>
        )}
      </div>
      {canReply ? (
        <form className="chat__input" onSubmit={(e) => void send(e)}>
          <textarea
            className="textarea"
            rows={2}
            maxLength={MESSAGE_MAX_LENGTH}
            placeholder={t('Poruka… (Enter šalje)', 'Message… (Enter sends)')}
            aria-label={t('Poruka', 'Message')}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <Button
            type="submit"
            variant="primary"
            icon
            loading={sending}
            aria-label={t('Pošalji', 'Send')}
          >
            {!sending && <SendIcon size={16} />}
          </Button>
        </form>
      ) : (
        <div className="chat__input muted small">
          {t(
            'Račun ove osobe je onemogućen; odgovori nisu mogući.',
            'This account is disabled; replies are off.',
          )}
        </div>
      )}
      <div className="chat__foot">
        <button className="btn btn--link btn--sm" onClick={() => void clear()}>
          {t('Očisti razgovor', 'Clear conversation')}
        </button>
      </div>
    </>
  );
}
