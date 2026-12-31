// How long a new time block is suggested to be. Imported by server and client code.
/** The longest that a block can be. */
export const maxBlockMinutes = 24 * 60;
export const defaultBlockMinutes = 30;

/** The estimate of the task if it has one, as far as a block can be that long. */
export function suggestedBlockMinutes(estimateMinutes: number | null | undefined): number {
  return estimateMinutes ? Math.min(estimateMinutes, maxBlockMinutes) : defaultBlockMinutes;
}
