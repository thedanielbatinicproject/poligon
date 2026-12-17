import type { CurrentUser } from '@poligon/shared';

declare global {
  namespace Express {
    interface Locals {
      /** Set by loadCurrentUser when the request has a valid session. */
      user?: CurrentUser;
    }
  }
}

export {};
