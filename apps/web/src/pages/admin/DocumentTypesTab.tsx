import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DocumentType } from '@poligon/shared';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { TextAreaField, TextField } from '../../ui/Field';
import { Modal } from '../../ui/Modal';
import { QueryView } from '../../ui/states';
import { useDocumentTypes } from '../documents/DocumentsPage';

export function DocumentTypesTab() {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const types = useDocumentTypes();
  const [editing, setEditing] = useState<DocumentType | 'new' | null>(null);
  const [form, setForm] = useState({ name: '', description: '' });

  const open = (type: DocumentType | 'new') => {
    setEditing(type);
    setForm(
      type === 'new'
        ? { name: '', description: '' }
        : { name: type.name, description: type.description ?? '' },
    );
  };
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['document-types'] });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name, description: form.description.trim() || null };
      return editing === 'new'
        ? api.post('/document-types', body)
        : api.put(`/document-types/${(editing as DocumentType).id}`, body);
    },
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
    onError: toast.error,
  });
  const remove = async (type: DocumentType) => {
    const ok = await confirm({
      title: t('Obrisati vrstu?', 'Delete type?'),
      message: t(
        `„${type.name}” se može obrisati samo ako ga nijedan dokument ne koristi.`,
        `“${type.name}” can only be deleted if no document uses it.`,
      ),
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/document-types/${type.id}`);
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <section className="card stack">
      <div className="row">
        <h2 className="grow">{t('Vrste dokumenata', 'Document types')}</h2>
        <Button variant="primary" size="sm" onClick={() => open('new')}>
          {t('Nova vrsta', 'New type')}
        </Button>
      </div>
      <QueryView query={types}>
        {(items) => (
          <ul className="list">
            {items.map((ty) => (
              <li key={ty.id} className="list-item">
                <div className="grow">
                  <strong>{ty.name}</strong>
                  {ty.description && <div className="muted small">{ty.description}</div>}
                </div>
                <Button size="sm" onClick={() => open(ty)}>
                  {t('Uredi', 'Edit')}
                </Button>
                <Button size="sm" variant="danger" onClick={() => void remove(ty)}>
                  {t('Obriši', 'Delete')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? t('Nova vrsta', 'New type') : t('Uredi vrstu', 'Edit type')}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>{t('Odustani', 'Cancel')}</Button>
            <Button variant="primary" type="submit" form="type-form" loading={save.isPending}>
              {t('Spremi', 'Save')}
            </Button>
          </>
        }
      >
        <form
          id="type-form"
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <TextField
            label={t('Naziv', 'Name')}
            required
            maxLength={50}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <TextAreaField
            label={t('Opis', 'Description')}
            rows={3}
            maxLength={1000}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </form>
      </Modal>
    </section>
  );
}
