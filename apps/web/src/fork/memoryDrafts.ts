/** The reply field's items whose files, like the words beside them, last only until a reload. */
export const MEMORY_DRAFT_ITEM = "thread-ask:";

const DRAFT_PREFIX = "fork-board-reply-";

/** The composer draft holding an item's attachments. No colon, or the store would read a thread. */
export const itemDraftId = (itemKey: string) => `${DRAFT_PREFIX}${encodeURIComponent(itemKey)}`;

const MEMORY_DRAFT = itemDraftId(MEMORY_DRAFT_ITEM);
export const isMemoryDraft = (draftId: string): boolean => draftId.startsWith(MEMORY_DRAFT);
