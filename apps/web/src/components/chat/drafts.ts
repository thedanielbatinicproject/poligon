/** Unsent text per conversation, kept while the page is open (switching threads keeps it). */
const drafts = new Map<number, string>();

export const getDraft = (partnerId: number) => drafts.get(partnerId) ?? '';
export function setDraft(partnerId: number, text: string): void {
  if (text) drafts.set(partnerId, text);
  else drafts.delete(partnerId);
}
