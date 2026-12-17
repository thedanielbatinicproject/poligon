import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PublicUser, UserRole } from '@poligon/shared';
import { api, qs } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { Avatar } from '../ui/Avatar';

type Props = {
  label: string;
  value: PublicUser | null;
  onChange: (user: PublicUser | null) => void;
  role?: UserRole;
  /** Users that cannot be picked (already members, yourself). */
  exclude?: number[];
  placeholder?: string;
};

/**
 * Searchable user picker (combobox). One component for every place that picks a person, so
 * they all behave the same (#4: v2 had several finders that each broke differently).
 */
export function UserPicker({ label, value, onChange, role, exclude = [], placeholder }: Props) {
  const { t } = useI18n();
  const id = useId();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = window.setTimeout(() => setDebounced(query.trim()), 200);
    return () => window.clearTimeout(h);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const results = useQuery({
    queryKey: ['users', 'directory', debounced, role],
    queryFn: () =>
      api.get<{ items: PublicUser[] }>(`/users/directory${qs({ q: debounced, role, limit: 20 })}`),
    enabled: open,
    placeholderData: (prev) => prev,
  });
  const items = (results.data?.items ?? []).filter((u) => !exclude.includes(u.id));

  const pick = (u: PublicUser) => {
    onChange(u);
    setQuery('');
    setOpen(false);
  };

  if (value) {
    return (
      <div className="field">
        <span className="field__label">{label}</span>
        <div className="picker__chosen">
          <Avatar user={value} size={24} />
          <span className="grow">
            {value.displayName}
            {value.email && <span className="muted small"> · {value.email}</span>}
          </span>
          <button type="button" className="btn btn--link" onClick={() => onChange(null)}>
            {t('Promijeni', 'Change')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="field picker" ref={box}>
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="input"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={placeholder ?? t('Upišite ime ili email…', 'Type a name or email…')}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, items.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && open && items[active]) {
            e.preventDefault();
            pick(items[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul className="popover picker__list" id={`${id}-list`} role="listbox">
          {results.isPending && <li className="list-item muted">{t('Traženje…', 'Searching…')}</li>}
          {!results.isPending && items.length === 0 && (
            <li className="list-item muted">{t('Nema rezultata', 'No results')}</li>
          )}
          {items.map((u, i) => (
            <li
              key={u.id}
              role="option"
              aria-selected={i === active}
              className="list-item list-item--button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(u)}
              onMouseEnter={() => setActive(i)}
            >
              <Avatar user={u} size={24} />
              <span>
                {u.displayName}
                {u.email && <span className="muted small"> · {u.email}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
