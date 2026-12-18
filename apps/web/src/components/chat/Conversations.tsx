import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Conversation, PublicUser } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { useLabels } from '../StatusBadge';
import { Avatar } from '../../ui/Avatar';
import { SearchIcon } from '../../ui/icons';
import { Loading } from '../../ui/states';
import { CONVERSATIONS_KEY } from './keys';

/** The list of conversations, newest first, with a search and an "unread only" switch. */
export function Conversations({ onOpen }: { onOpen: (u: PublicUser) => void }) {
  const { t, lang } = useI18n();
  const { user } = useSession();
  const labels = useLabels();
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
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
      <div className="chat__empty">
        <div className="chat__empty-art" aria-hidden="true">
          💬
        </div>
        <strong>{t('Još nemate poruka', 'No messages yet')}</strong>
        <span className="muted small">
          {t('Započnite razgovor gumbom +.', 'Start a conversation with +.')}
        </span>
      </div>
    );
  }

  const needle = search.trim().toLowerCase();
  const shown = list.data.filter(
    (c) =>
      (!unreadOnly || c.unreadCount > 0) &&
      (!needle ||
        c.partner.displayName.toLowerCase().includes(needle) ||
        (c.partner.email ?? '').toLowerCase().includes(needle) ||
        (c.lastMessage.body ?? '').toLowerCase().includes(needle)),
  );
  const unreadTotal = list.data.filter((c) => c.unreadCount > 0).length;

  return (
    <>
      <div className="chat__search">
        <label className="search-input">
          <SearchIcon size={14} />
          <span className="sr-only">{t('Pretraži razgovore', 'Search conversations')}</span>
          <input
            className="input"
            type="search"
            placeholder={t('Pretraži razgovore…', 'Search conversations…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="chat__tabs" role="group">
          <button
            type="button"
            className={!unreadOnly ? 'is-active' : ''}
            onClick={() => setUnreadOnly(false)}
          >
            {t('Svi', 'All')}
          </button>
          <button
            type="button"
            className={unreadOnly ? 'is-active' : ''}
            onClick={() => setUnreadOnly(true)}
          >
            {t('Nepročitani', 'Unread')} {unreadTotal > 0 && <span>{unreadTotal}</span>}
          </button>
        </div>
      </div>
      {shown.length === 0 ? (
        <div className="state muted small">{t('Ništa ne odgovara.', 'Nothing matches.')}</div>
      ) : (
        <ul className="list chat__list">
          {shown.map((c, i) => (
            <li key={c.partner.id} style={{ animationDelay: `${Math.min(i, 10) * 25}ms` }}>
              <button
                className={`list-item list-item--button chat__conv${c.unreadCount > 0 ? ' chat__conv--unread' : ''}`}
                onClick={() => onOpen(c.partner)}
              >
                <Avatar user={c.partner} size={38} />
                <span className="grow chat__preview">
                  <span className="row">
                    <strong className="grow chat__name">{c.partner.displayName}</strong>
                    <span className="muted small">
                      {formatRelative(c.lastMessage.sentAt, lang)}
                    </span>
                  </span>
                  <span className="row">
                    <span className="muted small chat__snippet grow">
                      {c.lastMessage.senderId === user?.id &&
                        `${t('Vi', 'You')}${c.lastMessage.readAt ? ' ✓✓' : ''}: `}
                      {c.lastMessage.deleted ? (
                        <em>{t('poruka je obrisana', 'message deleted')}</em>
                      ) : (
                        c.lastMessage.body
                      )}
                    </span>
                    {c.unreadCount > 0 && <span className="chat__count">{c.unreadCount}</span>}
                  </span>
                  <span className="chat__role muted">
                    {labels.userRole(c.partner.role)}
                    {!c.canReply && ` · ${t('onemogućen', 'disabled')}`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
