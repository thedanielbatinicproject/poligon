import type { IncomingMessage } from 'node:http';
import { parseCookie } from 'cookie';
import signature from 'cookie-signature';
import type { CurrentUser } from '@poligon/shared';
import type { AuthService } from '../modules/auth/auth.service.js';
import { SESSION_COOKIE } from '../modules/auth/session.js';
import type { PgSessionStore } from '../modules/auth/session-store.js';

export type SocketIdentity = { user: CurrentUser; sid: string };

/**
 * Who is behind a WebSocket handshake: the same signed session cookie as the HTTP API.
 * Browsers send cookies on cross-site WebSocket requests too, so the Origin is checked first.
 */
export class SocketAuthenticator {
  constructor(
    private readonly deps: {
      secret: string;
      allowedOrigin: string;
      store: PgSessionStore;
      auth: AuthService;
    },
  ) {}

  originAllowed(req: IncomingMessage): boolean {
    return req.headers.origin === this.deps.allowedOrigin;
  }

  private sessionId(req: IncomingMessage): string | null {
    const raw = parseCookie(req.headers.cookie ?? '')[SESSION_COOKIE];
    if (!raw?.startsWith('s:')) return null;
    const sid = signature.unsign(raw.slice(2), this.deps.secret);
    return sid === false ? null : sid;
  }

  async identify(req: IncomingMessage): Promise<SocketIdentity | null> {
    const sid = this.sessionId(req);
    return sid ? this.identifySession(sid) : null;
  }

  /** Re-check a session that was valid earlier (logout, disabled account, expiry). */
  async identifySession(sid: string): Promise<SocketIdentity | null> {
    const data = await new Promise<Record<string, unknown> | null>((resolve) =>
      this.deps.store.get(sid, (err, session) =>
        resolve(err ? null : ((session as Record<string, unknown> | null) ?? null)),
      ),
    );
    const userId = data?.userId;
    const authMethod = data?.authMethod;
    if (typeof userId !== 'number' || (authMethod !== 'local' && authMethod !== 'google')) {
      return null;
    }
    try {
      return { user: await this.deps.auth.currentUser(userId, authMethod), sid };
    } catch {
      return null;
    }
  }
}
