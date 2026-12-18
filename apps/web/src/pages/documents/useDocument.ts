import { useCallback } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentAction, DocumentDetail, DocumentRender } from '@poligon/shared';
import { api, getBlob } from '../../lib/api';
import { useSocketEvent } from '../../lib/realtime';

export const docKey = (id: number) => ['documents', 'detail', id] as const;
export const renderKey = (id: number) => ['documents', 'render', id] as const;

export function useDocumentQuery(id: number, enabled = true) {
  return useQuery({
    queryKey: docKey(id),
    queryFn: async () => (await api.get<{ document: DocumentDetail }>(`/documents/${id}`)).document,
    enabled,
  });
}

export function can(
  doc: Pick<DocumentDetail, 'permissions'> | undefined,
  action: DocumentAction,
): boolean {
  return !!doc?.permissions.includes(action);
}

/** Last render state, kept current by `render.updated` events in the document room. */
export function useRender(id: number) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: renderKey(id),
    queryFn: async () =>
      (await api.get<{ render: DocumentRender | null }>(`/documents/${id}/render`)).render,
  });
  const onUpdate = useCallback(
    (payload: { documentId: number; render: DocumentRender }) => {
      if (payload.documentId === id) queryClient.setQueryData(renderKey(id), payload.render);
    },
    [id, queryClient],
  );
  useSocketEvent('render.updated', onUpdate);
  return query;
}

/** The current PDF, refetched whenever a new one is rendered. */
export function usePdf(id: number, renderedAt: string | null | undefined) {
  return useQuery({
    queryKey: ['documents', 'pdf', id, renderedAt],
    queryFn: () => getBlob(`/documents/${id}/pdf`),
    enabled: !!renderedAt,
    // The old PDF stays on screen (and keeps its scroll position) while the new one loads.
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    gcTime: 60_000,
  });
}
