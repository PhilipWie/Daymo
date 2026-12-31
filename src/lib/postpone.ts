// Which blocks of a task move to tomorrow. Used by the service and by the view
// that shows the result at once.

type Times = { startsAt: Date | string; endsAt: Date | string };

/**
 * Of the blocks of a task today: those that have not ended. A task that is only
 * planned, not due, and whose blocks are all over moves its last one.
 */
export function blocksToMove<T extends Times>(
  today: T[],
  { now, due }: { now: Date; due: boolean },
): T[] {
  const ahead = today.filter(({ endsAt }) => new Date(endsAt) > now);
  if (ahead.length > 0 || due) return ahead;
  const start = ({ startsAt }: T) => new Date(startsAt).getTime();
  return [...today].sort((a, b) => start(a) - start(b)).slice(-1);
}
