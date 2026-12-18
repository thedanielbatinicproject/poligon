import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { Language, Message, MessageHistory, PublicUser } from '@poligon/shared';
import { MESSAGE_MAX_LENGTH } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { ChevronIcon, SendIcon, TrashIcon } from '../../ui/icons';
import { Loading } from '../../ui/states';
import { getDraft, setDraft } from './drafts';
import { CONVERSATIONS_KEY, UNREAD_KEY, threadKey } from './keys';

const EMOJI = [
  '👍',
  '🙏',
  '😊',
  '😂',
  '🎉',
  '❤️',
  '👏',
  '🙂',
  '😅',
  '🤔',
  '😮',
  '😢',
  '✅',
  '❌',
  '⚠️',
  '📄',
  '📎',
  '✍️',
  '📚',
  '🎓',
  '⏰',
  '🔥',
  '💡',
  '👀',
];
/** Messages closer than this (and from the same person) are drawn as one group. */
const GROUP_MS = 5 * 60_000;

const locale = (lang: Language) => (lang === 'hr' ? 'hr-HR' : 'en-GB');
const dayKey = (iso: string) => new Date(iso).toDateString();

function dayLabel(iso: string, lang: Language, t: (hr: string, en: string) => string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t('Danas', 'Today');
  if (d.toDateString() === yesterday.toDateString()) return t('Jučer', 'Yesterday');
  return new Intl.DateTimeFormat(locale(lang), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  }).format(d);
}

const clock = (iso: string, lang: Language) =>
  new Intl.DateTimeFormat(locale(lang), { hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  );

export function Thread({ partner }: { partner: PublicUser }) {
  const { t, lang } = useI18n();
  const { user } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [text, setTextState] = useState(() => getDraft(partner.id));
  const setText = (v: string | ((old: string) => string)) =>
    setTextState((old) => {
      const next = typeof v === 'function' ? v(old) : v;
      setDraft(partner.id, next);
      return next;
    });
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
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

  // Fixed when the thread first loads: where "new messages" start, and which ones arrive later
  // (those slide in).
  const [opened, setOpened] = useState<{ firstUnread: number | null; lastId: number } | null>(null);
  if (opened === null && thread.isSuccess) {
    setOpened({
      firstUnread: messages.find((m) => m.senderId === partner.id && !m.readAt)?.id ?? null,
      lastId: lastId ?? 0,
    });
  }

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

  useEffect(() => {
    input.current?.focus();
  }, []);

  // The text box grows with its text, up to a limit.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const toBottom = () => {
    const el = scroller.current;
    if (!el) return;
    stickToBottom.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const { message } = await api.post<{ message: Message }>(`/messages/${partner.id}`, { body });
      setText('');
      setEmojiOpen(false);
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
      input.current?.focus();
    }
  };

  const insert = (emoji: string) => {
    const el = input.current;
    if (!el) return setText((v) => v + emoji);
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    setText(text.slice(0, start) + emoji + text.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const copy = async (m: Message) => {
    try {
      await navigator.clipboard.writeText(m.body ?? '');
      toast.success(t('Kopirano.', 'Copied.'));
    } catch {
      toast.error(new Error(t('Kopiranje nije uspjelo.', 'Could not copy.')));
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

  const nearLimit = text.length > MESSAGE_MAX_LENGTH - 400;

  return (
    <>
      <div
        className="chat__messages"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          stickToBottom.current = bottom;
          if (bottom !== atBottom) setAtBottom(bottom);
          if (el.scrollTop < 40 && thread.hasNextPage && !thread.isFetchingNextPage)
            void thread.fetchNextPage();
        }}
      >
        {thread.isPending && <Loading />}
        {thread.hasNextPage && (
          <button
            className="btn btn--link btn--sm chat__older"
            onClick={() => void thread.fetchNextPage()}
          >
            {thread.isFetchingNextPage
              ? t('Učitavanje…', 'Loading…')
              : t('Starije poruke', 'Older messages')}
          </button>
        )}
        {messages.map((m, i) => {
          const mine = m.senderId === user?.id;
          const prev = messages[i - 1];
          const next = messages[i + 1];
          const newDay = !prev || dayKey(prev.sentAt) !== dayKey(m.sentAt);
          const joinsPrev =
            !newDay &&
            prev?.senderId === m.senderId &&
            new Date(m.sentAt).getTime() - new Date(prev.sentAt).getTime() < GROUP_MS;
          const joinsNext =
            next !== undefined &&
            next.senderId === m.senderId &&
            dayKey(next.sentAt) === dayKey(m.sentAt) &&
            new Date(next.sentAt).getTime() - new Date(m.sentAt).getTime() < GROUP_MS &&
            next.id !== opened?.firstUnread;
          const fresh = opened !== null && m.id > opened.lastId;
          return (
            <div key={m.id} className="chat__item">
              {newDay && (
                <div className="chat__day">
                  <span>{dayLabel(m.sentAt, lang, t)}</span>
                </div>
              )}
              {m.id === opened?.firstUnread && (
                <div className="chat__unread-mark">
                  <span>{t('Nove poruke', 'New messages')}</span>
                </div>
              )}
              <div
                className={[
                  'msg',
                  mine ? 'msg--mine' : 'msg--theirs',
                  joinsPrev && 'msg--joined-prev',
                  joinsNext && 'msg--joined-next',
                  fresh && 'msg--new',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="msg__row">
                  <div className="msg__bubble" title={formatDateTime(m.sentAt, lang)}>
                    {m.deleted ? (
                      <em className="msg__deleted">{t('poruka je obrisana', 'message deleted')}</em>
                    ) : (
                      m.body
                    )}
                  </div>
                  {!m.deleted && (
                    <div className="msg__actions">
                      <button
                        type="button"
                        aria-label={t('Kopiraj poruku', 'Copy message')}
                        title={t('Kopiraj', 'Copy')}
                        onClick={() => void copy(m)}
                      >
                        ⧉
                      </button>
                      {mine && (
                        <button
                          type="button"
                          aria-label={t('Obriši poruku', 'Delete message')}
                          title={t('Obriši', 'Delete')}
                          onClick={() => void remove(m)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {!joinsNext && (
                  <div className="msg__meta muted">
                    {clock(m.sentAt, lang)}
                    {mine && !m.deleted && (
                      <span
                        className={`msg__ticks${m.readAt ? ' msg__ticks--read' : ''}`}
                        title={
                          m.readAt
                            ? t(
                                `Pročitano ${formatDateTime(m.readAt, lang)}`,
                                `Read ${formatDateTime(m.readAt, lang)}`,
                              )
                            : t('Poslano', 'Sent')
                        }
                      >
                        {m.readAt ? '✓✓' : '✓'}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {thread.isSuccess && messages.length === 0 && (
          <div className="chat__empty">
            <div className="chat__empty-art" aria-hidden="true">
              👋
            </div>
            <span className="muted small">
              {t(
                `Pošaljite prvu poruku osobi ${partner.displayName}.`,
                `Send the first message to ${partner.displayName}.`,
              )}
            </span>
          </div>
        )}
      </div>
      {!atBottom && (
        <button
          type="button"
          className="chat__to-bottom"
          aria-label={t('Na zadnju poruku', 'To the latest message')}
          title={t('Na zadnju poruku', 'To the latest message')}
          onClick={toBottom}
        >
          <ChevronIcon size={16} />
        </button>
      )}
      {canReply ? (
        <form className="chat__input" onSubmit={(e) => void send(e)}>
          {emojiOpen && (
            <div className="chat__emoji" role="listbox" aria-label="Emoji">
              {EMOJI.map((e) => (
                <button key={e} type="button" onClick={() => insert(e)}>
                  {e}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className={`btn btn--icon btn--ghost chat__emoji-toggle${emojiOpen ? ' is-active' : ''}`}
            aria-label="Emoji"
            aria-expanded={emojiOpen}
            onClick={() => setEmojiOpen((o) => !o)}
          >
            🙂
          </button>
          <div className="chat__field">
            <textarea
              ref={input}
              className="textarea"
              rows={1}
              maxLength={MESSAGE_MAX_LENGTH}
              placeholder={t('Poruka…', 'Message…')}
              title={t('Enter šalje, Shift+Enter novi red', 'Enter sends, Shift+Enter adds a line')}
              aria-label={t('Poruka', 'Message')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            {nearLimit && (
              <span className="chat__counter">
                {text.length}/{MESSAGE_MAX_LENGTH}
              </span>
            )}
          </div>
          <Button
            type="submit"
            variant="primary"
            icon
            className="chat__send"
            loading={sending}
            disabled={!text.trim()}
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
      {messages.length > 0 && (
        <div className="chat__foot">
          <button className="btn btn--link btn--sm" onClick={() => void clear()}>
            {t('Očisti razgovor', 'Clear conversation')}
          </button>
        </div>
      )}
    </>
  );
}
