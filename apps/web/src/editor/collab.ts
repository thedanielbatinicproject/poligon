import { useEffect, useState } from 'react';
import type { Extension } from '@codemirror/state';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import { keymap } from '@codemirror/view';
import type { Awareness } from 'y-protocols/awareness';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import type { CurrentUser } from '@poligon/shared';
import { userColor } from '../lib/format';

export type CollabStatus =
  'connecting' | 'connected' | 'offline' | 'denied' | 'gone' | 'signed_out';
export type Peer = {
  clientId: number;
  name: string;
  color: string;
  id?: number;
  /** The shared text the peer has open (MAIN_TEXT or `file:<id>`). */
  file?: string;
};

/** Close codes the server sends (see apps/server/src/realtime/yjs-server.ts). */
const ACCESS_CHANGED = 4000;
const UNAUTHORIZED = 4401;
const GONE = 4404;

type Collab = {
  /** The shared document: the main text and every editable project file. */
  doc: Y.Doc | null;
  awareness: Awareness | null;
  status: CollabStatus;
  synced: boolean;
  /** Synced at least once: the editor can show the text (and keeps working offline after). */
  ready: boolean;
  peers: Peer[];
  /** Bumped when the server says our access changed, so the page reloads permissions. */
  accessEpoch: number;
};

/**
 * One shared Y.Doc per open document, synced over /yjs/<id>. The server checks the session and
 * permissions on connect and stamps our real name on the cursor.
 */
export function useCollab(documentId: number, user: CurrentUser): Collab {
  const [state, setState] = useState<Collab>({
    doc: null,
    awareness: null,
    status: 'connecting',
    synced: false,
    ready: false,
    peers: [],
    accessEpoch: 0,
  });

  useEffect(() => {
    const doc = new Y.Doc();
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const provider = new WebsocketProvider(
      `${proto}//${location.host}/yjs`,
      String(documentId),
      doc,
      {
        maxBackoffTime: 5000,
      },
    );
    const color = userColor(user.id);
    provider.awareness.setLocalStateField('user', {
      name: user.displayName,
      color,
      colorLight: `${color}33`,
      id: user.id,
    });

    // The provider is an external connection; the editor binding is created with it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState((s) => ({ ...s, doc, awareness: provider.awareness }));

    const onStatus = ({ status }: { status: 'connected' | 'disconnected' | 'connecting' }) => {
      setState((s) =>
        s.status === 'denied' || s.status === 'gone' || s.status === 'signed_out'
          ? s
          : {
              ...s,
              status:
                status === 'connected'
                  ? 'connected'
                  : status === 'connecting'
                    ? 'connecting'
                    : 'offline',
            },
      );
    };
    const onSync = (synced: boolean) =>
      setState((s) => ({ ...s, synced, ready: s.ready || synced }));
    const onClose = (event: CloseEvent | null) => {
      if (!event) return;
      if (event.code === ACCESS_CHANGED) {
        // Reconnects on its own (possibly read-only now); the page refreshes permissions.
        setState((s) => ({ ...s, accessEpoch: s.accessEpoch + 1 }));
      } else if (event.code === UNAUTHORIZED || event.code === GONE) {
        provider.shouldConnect = false;
        setState((s) => ({ ...s, status: event.code === GONE ? 'gone' : 'signed_out' }));
      }
    };
    const onAwareness = () => {
      const peers: Peer[] = [];
      provider.awareness.getStates().forEach((st, clientId) => {
        if (clientId === doc.clientID) return;
        const u = st.user as { name?: string; color?: string; id?: number } | undefined;
        const file = typeof st.file === 'string' ? st.file : undefined;
        if (u?.name)
          peers.push({ clientId, name: u.name, color: u.color ?? '#888', id: u.id, file });
      });
      setState((s) => ({ ...s, peers }));
    };

    provider.on('status', onStatus);
    provider.on('sync', onSync);
    provider.on('connection-close', onClose);
    provider.awareness.on('change', onAwareness);
    // A refused handshake (403/404 before the upgrade) only shows as repeated errors.
    let failures = 0;
    const onError = () => {
      failures += 1;
      if (failures >= 3 && !provider.synced)
        setState((s) => ({ ...s, status: s.status === 'connected' ? s.status : 'offline' }));
    };
    provider.on('connection-error', onError);

    return () => {
      provider.awareness.off('change', onAwareness);
      provider.destroy();
      doc.destroy();
      setState({
        doc: null,
        awareness: null,
        status: 'connecting',
        synced: false,
        ready: false,
        peers: [],
        accessEpoch: 0,
      });
    };
  }, [documentId, user.id, user.displayName]);

  return state;
}

/** The main text of a document; project files are `file:<id>` (see fileTextName). */
export const MAIN_TEXT = 'codemirror';

export type BoundText = {
  name: string;
  extension: Extension;
  /** The shared text; the editor must start from its current value. */
  text: Y.Text;
};

/**
 * Bind the editor to one shared text of the document (the main file or a project file). Each
 * text has its own undo history, so undo never reaches into another file.
 */
export function useCollabText(collab: Collab, name: string): BoundText | null {
  const [bound, setBound] = useState<BoundText | null>(null);
  const { doc, awareness } = collab;
  useEffect(() => {
    if (!doc || !awareness) return;
    const text = doc.getText(name);
    const undoManager = new Y.UndoManager(text);
    awareness.setLocalStateField('file', name);
    // Binding to an external Y.Doc: the editor is built from this state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBound({
      name,
      text,
      extension: [yCollab(text, awareness, { undoManager }), keymap.of(yUndoManagerKeymap)],
    });
    return () => {
      undoManager.destroy();
      setBound(null);
    };
  }, [doc, awareness, name]);
  return bound?.name === name ? bound : null;
}
