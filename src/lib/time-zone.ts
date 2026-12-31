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

const maxFormats = 100;

/**
 * One format per zone for these options. Creating one costs far more than using
 * it, and a calendar asks for thousands of local times.
 */
export function zoneFormats(options: Intl.DateTimeFormatOptions) {
  const formats = new Map<string, Intl.DateTimeFormat>();
  return (timeZone: string): Intl.DateTimeFormat => {
    let format = formats.get(timeZone);
    if (!format) {
      // Throws for an unknown name, which is therefore not kept.
      format = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
      if (formats.size >= maxFormats) formats.clear();
      formats.set(timeZone, format);
    }
    return format;
  };
}

const minutes = zoneFormats({
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** The local date and time of an instant in a zone, as `YYYY-MM-DDTHH:MM`. */
export function localTimeAt(instant: Date, timeZone: string): string {
  const parts = minutes(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/**
 * `timeZone` if this runtime knows it, else `fallback`, else the default zone. A
 * stored name may be unknown here, and nothing may fail on reading it.
 */
export function knownZone(timeZone: string, fallback: string = defaultTimeZone): string {
  for (const zone of [timeZone, fallback]) {
    try {
      minutes(zone);
      return zone;
    } catch {
      // Unknown here.
    }
  }
  return defaultTimeZone;
}
