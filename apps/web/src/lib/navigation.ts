/** Only paths on this site, so ?next= cannot send someone to another website after login. */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
    return '/documents';
  }
  return next;
}
