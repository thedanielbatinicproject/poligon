import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentComment, DocumentDetail, DocumentFile } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useStoredState } from '../../lib/preferences';
import { useSocketEvent } from '../../lib/realtime';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { CheckIcon, TrashIcon } from '../../ui/icons';
import { EmptyState } from '../../ui/states';
import { can } from './useDocument';

export const commentsKey = (documentId: number) => ['documents', 'comments', documentId];

/** All comments of a document, kept current by `document.comments_changed`. */
export function useComments(documentId: number) {
  const queryClient = useQueryClient();
  useSocketEvent(
    'document.comments_changed',
    useCallback(
      (p: { documentId: number }) => {
        if (p.documentId === documentId)
          void queryClient.invalidateQueries({ queryKey: commentsKey(documentId) });
      },
      [documentId, queryClient],
    ),
  );
  return useQuery({
    queryKey: commentsKey(documentId),
    queryFn: async () =>
      (await api.get<{ items: DocumentComment[] }>(`/documents/${documentId}/comments`)).items,
  });
}

/** A new comment being written: the selected text and its anchors. */
export type CommentDraft = {
  kind: 'comment' | 'suggestion';
  fileId: number | null;
  quote: string;
  anchorStart: string;
  anchorEnd: string;
};

type Thread = { root: DocumentComment; replies: DocumentComment[] };
type Filter = 'open' | 'resolved' | 'all';

type Props = {
  doc: DocumentDetail;
  comments: DocumentComment[];
  files: DocumentFile[];
  draft: CommentDraft | null;
  onDraftDone: () => void;
  activeId: number | null;
  onSelect: (comment: DocumentComment) => void;
  /** Comments whose text was deleted (cannot be placed any more). */
  detached: Set<number>;
};

/**
 * Comments and suggested changes on the text, in threads. Mentors (and anyone) comment on a
 * selection or propose a replacement; whoever edits the text accepts or rejects it.
 */
export function CommentsPanel({
  doc,
  comments,
  files,
  draft,
  onDraftDone,
  activeId,
  onSelect,
  detached,
}: Props) {
  const { t } = useI18n();
  const [filter, setFilter] = useStoredState<Filter>('comments.filter', 'open', [
    'open',
    'resolved',
    'all',
  ]);

  const threads = useMemo(() => {
    const roots = comments.filter((c) => c.parentId === null);
    const out: Thread[] = roots.map((root) => ({
      root,
      replies: comments.filter((c) => c.parentId === root.id),
    }));
    return out;
  }, [comments]);
  const openCount = threads.filter((th) => th.root.state === 'open').length;
  const shown = threads.filter((th) =>
    filter === 'all'
      ? true
      : filter === 'open'
        ? th.root.state === 'open'
        : th.root.state !== 'open',
  );
  const fileName = (id: number | null) =>
    id === null ? 'main.tex' : (files.find((f) => f.id === id)?.name ?? '?');

  return (
    <div className="panel stack comments">
      {draft && <Composer doc={doc} draft={draft} onDone={onDraftDone} />}
      <div className="row comments__filters" role="group" aria-label={t('Prikaz', 'Show')}>
        {(
          [
            ['open', t(`Otvoreni (${openCount})`, `Open (${openCount})`)],
            ['resolved', t('Riješeni', 'Resolved')],
            ['all', t('Svi', 'All')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            className={`chip${filter === key ? ' chip--active' : ''}`}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {shown.length === 0 && !draft ? (
        <EmptyState title={t('Nema komentara', 'No comments')}>
          <span className="muted small">
            {can(doc, 'comment')
              ? t(
                  'Označite tekst u editoru i odaberite „Komentiraj” ili „Predloži izmjenu”.',
                  'Select text in the editor and choose “Comment” or “Suggest change”.',
                )
              : ''}
          </span>
        </EmptyState>
      ) : (
        <ul className="comments__list">
          {shown.map((th) => (
            <ThreadCard
              key={th.root.id}
              doc={doc}
              thread={th}
              file={fileName(th.root.fileId)}
              active={activeId === th.root.id}
              detached={detached.has(th.root.id)}
              onSelect={() => onSelect(th.root)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Composer({
  doc,
  draft,
  onDone,
}: {
  doc: DocumentDetail;
  draft: CommentDraft;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [suggestion, setSuggestion] = useState(draft.quote);
  const [saving, setSaving] = useState(false);
  const isSuggestion = draft.kind === 'suggestion';

  const submit = async () => {
    setSaving(true);
    try {
      await api.post(`/documents/${doc.id}/comments`, {
        body: body.trim(),
        fileId: draft.fileId,
        anchorStart: draft.anchorStart,
        anchorEnd: draft.anchorEnd,
        quote: draft.quote,
        suggestion: isSuggestion ? suggestion : null,
      });
      void queryClient.invalidateQueries({ queryKey: commentsKey(doc.id) });
      onDone();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="comment-card comment-card--draft"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="comment-card__quote" title={draft.quote}>
        {draft.quote}
      </div>
      {isSuggestion && (
        <label className="stack-sm">
          <span className="small muted">{t('Zamijeni s', 'Replace with')}</span>
          <textarea
            className="textarea comment-card__code"
            rows={Math.min(8, Math.max(2, suggestion.split('\n').length))}
            value={suggestion}
            autoFocus
            onChange={(e) => setSuggestion(e.target.value)}
          />
        </label>
      )}
      <textarea
        className="textarea"
        rows={2}
        placeholder={
          isSuggestion
            ? t('Obrazloženje (nije obavezno)', 'Reason (optional)')
            : t('Komentar…', 'Comment…')
        }
        value={body}
        autoFocus={!isSuggestion}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      <div className="row comment-card__actions">
        <span className="grow" />
        <Button size="sm" onClick={onDone}>
          {t('Odustani', 'Cancel')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          type="submit"
          loading={saving}
          disabled={isSuggestion ? suggestion === draft.quote : !body.trim()}
        >
          {isSuggestion ? t('Predloži', 'Suggest') : t('Komentiraj', 'Comment')}
        </Button>
      </div>
    </form>
  );
}

function ThreadCard({
  doc,
  thread,
  file,
  active,
  detached,
  onSelect,
}: {
  doc: DocumentDetail;
  thread: Thread;
  file: string;
  active: boolean;
  detached: boolean;
  onSelect: () => void;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const { root, replies } = thread;
  const base = `/documents/${doc.id}/comments`;
  const isSuggestion = root.suggestion !== null;
  const mine = root.author?.id === user?.id;
  const canEditText = can(doc, 'edit_content');
  const canResolve = canEditText || can(doc, 'moderate_comments') || mine;

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await action();
      void queryClient.invalidateQueries({ queryKey: commentsKey(doc.id) });
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (c: DocumentComment) => {
    const ok = await confirm({
      title:
        c.parentId === null
          ? t('Obrisati nit?', 'Delete thread?')
          : t('Obrisati odgovor?', 'Delete reply?'),
      message: c.body || c.suggestion || '',
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (ok) await run(`del${c.id}`, () => api.delete(`${base}/${c.id}`));
  };
  const canDelete = (c: DocumentComment) =>
    (c.author?.id === user?.id && can(doc, 'comment')) || can(doc, 'moderate_comments');

  const stateBadge =
    root.state === 'accepted' ? (
      <span className="badge badge--success">{t('Prihvaćeno', 'Accepted')}</span>
    ) : root.state === 'rejected' ? (
      <span className="badge badge--muted">{t('Odbijeno', 'Rejected')}</span>
    ) : root.state === 'resolved' ? (
      <span className="badge badge--muted">{t('Riješeno', 'Resolved')}</span>
    ) : isSuggestion ? (
      <span className="badge badge--info">{t('Prijedlog', 'Suggestion')}</span>
    ) : null;

  return (
    <li
      className={`comment-card${active ? ' is-active' : ''}${root.state !== 'open' ? ' is-closed' : ''}`}
      id={`comment-${root.id}`}
    >
      <button
        className="comment-card__quote comment-card__jump"
        onClick={onSelect}
        title={t('Prikaži u tekstu', 'Show in the text')}
      >
        <span className="comment-card__file">{file}</span>
        {detached && (
          <span className="badge badge--warning">{t('tekst obrisan', 'text deleted')}</span>
        )}
        <span className="comment-card__quote-text">{root.quote}</span>
      </button>
      {isSuggestion && (
        <div className="comment-diff">
          <del>{root.quote || '∅'}</del>
          <ins>{root.suggestion || '∅'}</ins>
        </div>
      )}
      {[root, ...replies].map((c) => (
        <div key={c.id} className="comment-msg">
          <div className="comment-msg__head">
            {c.author ? <Avatar user={c.author} size={22} /> : <span className="avatar" />}
            <strong className="small">
              {c.author?.displayName ?? t('Obrisani korisnik', 'Deleted user')}
            </strong>
            <span className="muted small" title={new Date(c.createdAt).toLocaleString()}>
              {formatRelative(c.createdAt, lang)}
            </span>
            {c.id === root.id && stateBadge}
            <span className="grow" />
            {canDelete(c) && (
              <button
                className="tree__action tree__action--danger"
                title={t('Obriši', 'Delete')}
                aria-label={t('Obriši', 'Delete')}
                onClick={() => void remove(c)}
              >
                <TrashIcon size={13} />
              </button>
            )}
          </div>
          {c.body && <p className="comment-msg__body">{c.body}</p>}
        </div>
      ))}
      {root.state !== 'open' && root.resolvedBy && root.resolvedAt && (
        <p className="muted small comment-card__resolved">
          <CheckIcon size={12} /> {root.resolvedBy.displayName} ·{' '}
          {formatRelative(root.resolvedAt, lang)}
        </p>
      )}
      {root.state === 'open' && (
        <>
          {can(doc, 'comment') && (
            <form
              className="comment-card__reply"
              onSubmit={(e) => {
                e.preventDefault();
                if (!reply.trim()) return;
                void run('reply', async () => {
                  await api.post(`${base}/${root.id}/replies`, { body: reply.trim() });
                  setReply('');
                });
              }}
            >
              <input
                className="input input--sm"
                placeholder={t('Odgovori…', 'Reply…')}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
              />
            </form>
          )}
          <div className="row comment-card__actions">
            {isSuggestion && canEditText && (
              <Button
                size="sm"
                variant="primary"
                loading={busy === 'accept'}
                onClick={() => void run('accept', () => api.post(`${base}/${root.id}/accept`))}
              >
                {t('Prihvati', 'Accept')}
              </Button>
            )}
            {isSuggestion && (canEditText || mine || can(doc, 'moderate_comments')) && (
              <Button
                size="sm"
                loading={busy === 'reject'}
                onClick={() => void run('reject', () => api.post(`${base}/${root.id}/reject`))}
              >
                {mine && !canEditText ? t('Povuci', 'Withdraw') : t('Odbij', 'Reject')}
              </Button>
            )}
            <span className="grow" />
            {!isSuggestion && canResolve && (
              <Button
                size="sm"
                loading={busy === 'resolve'}
                onClick={() => void run('resolve', () => api.post(`${base}/${root.id}/resolve`))}
              >
                <CheckIcon size={14} /> {t('Riješeno', 'Resolve')}
              </Button>
            )}
          </div>
        </>
      )}
      {root.state === 'resolved' && canResolve && (
        <div className="row comment-card__actions">
          <span className="grow" />
          <Button
            size="sm"
            loading={busy === 'reopen'}
            onClick={() => void run('reopen', () => api.post(`${base}/${root.id}/reopen`))}
          >
            {t('Ponovno otvori', 'Reopen')}
          </Button>
        </div>
      )}
    </li>
  );
}
