/**
 * Hears that something was restored from the trash, or may have been: what was
 * read before can be out of date. `readAt` is when the server read what came
 * with the answer, if anything did.
 */
export const restoreListeners = new Set<(readAt?: number) => void>();
