// The users for whom a message is being answered, one each. Only in memory: there
// is one app process.
const running = new Map<string, AbortController>();

/** Null while another message of this user is answered. */
export function startRun(userId: string) {
  if (running.has(userId)) return null;
  const controller = new AbortController();
  running.set(userId, controller);
  return { revoked: controller.signal, end: () => void running.delete(userId) };
}

/** Ends what is running with a key that is removed or replaced. */
export function stopRun(userId: string) {
  running.get(userId)?.abort();
}
