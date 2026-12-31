// Keep this free of dependencies and path aliases: the database schema uses it.

/** The IANA time zone that applies until a user has chosen one. */
export const defaultTimeZone = "Europe/Berlin";

// Names such as `Europe/Berlin` or `UTC`. `Intl` also takes offsets like `+01:00`.
const zoneName = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/;

/** The name of a time zone that this runtime knows, or `null`. */
export function parseTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 100 || !zoneName.test(value)) return null;
  try {
    const known = new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    // Corrects the upper and lower case. An alias such as `Asia/Kolkata` stays, although
    // some runtimes resolve it to its old name.
    return known.toLowerCase() === value.toLowerCase() ? known : value;
  } catch {
    return null;
  }
}

/** All zones to choose from, in order. `current` is included, even if it is an alias. */
export function timeZoneNames(current: string): string[] {
  return [...new Set([...Intl.supportedValuesOf("timeZone"), "UTC", current])].sort();
}
