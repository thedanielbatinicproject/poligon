import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useSession } from './session';

const SocketContext = createContext<Socket | null>(null);

/** One Socket.IO connection while signed in (same origin, session cookie). */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const [socket, setSocket] = useState<Socket | null>(null);
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    const s = io({ path: '/socket.io', transports: ['websocket'], withCredentials: true });
    // The socket is an external connection; its lifetime follows the signed-in user.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSocket(s);
    return () => {
      s.disconnect();
      setSocket(null);
    };
  }, [userId]);

  return <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>;
}

export function useSocket(): Socket | null {
  return useContext(SocketContext);
}

/** Subscribe to one server event while the component is mounted. */
export function useSocketEvent<T>(event: string, handler: (payload: T) => void): void {
  const socket = useSocket();
  useEffect(() => {
    if (!socket) return;
    socket.on(event, handler);
    return () => {
      socket.off(event, handler);
    };
  }, [socket, event, handler]);
}

/** Join a document's room (render status, access changes) while it is open. */
export function useDocumentRoom(documentId: number | null): void {
  const socket = useSocket();
  useEffect(() => {
    if (!socket || !documentId) return;
    const join = () => socket.emit('document:join', documentId);
    join();
    socket.on('connect', join); // rejoin after a reconnect
    return () => {
      socket.off('connect', join);
      socket.emit('document:leave', documentId);
    };
  }, [socket, documentId]);
}
