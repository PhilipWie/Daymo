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

/**
 * The zones that the setting offers, about one for each offset. Any other zone
 * that the runtime knows is still valid.
 */
export const importantTimeZones = [
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Halifax",
  "America/Sao_Paulo",
  "Atlantic/Azores",
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Athens",
  "Africa/Cairo",
  "Europe/Moscow",
  "Asia/Dubai",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Dhaka",
  "Asia/Bangkok",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
] as const;

export type ImportantTimeZone = (typeof importantTimeZones)[number];

export const isImportantTimeZone = (zone: string): zone is ImportantTimeZone =>
  (importantTimeZones as readonly string[]).includes(zone);

/** `America/New York`, for a zone without a translated name. */
export const readableTimeZone = (zone: string) => zone.replaceAll("_", " ");

/** The minutes that a zone is ahead of UTC at an instant, or `null` if it is unknown. */
function offsetAt(instant: Date, zone: string): number | null {
  try {
    const local = Date.parse(`${localTimeAt(instant, zone)}Z`);
    // The local time has no seconds.
    return local / 60_000 - Math.floor(instant.getTime() / 60_000);
  } catch {
    return null;
  }
}

/** `UTC+1` or `UTC-3:30`. */
function formatOffset(minutes: number): string {
  const size = Math.abs(minutes);
  const rest = size % 60 ? `:${String(size % 60).padStart(2, "0")}` : "";
  return `UTC${minutes < 0 ? "-" : "+"}${Math.floor(size / 60)}${rest}`;
}

/**
 * The choices of the setting, sorted by their offset at `instant` and then by
 * name. `current` is included, even if it is not one of the important ones.
 */
export function timeZoneOptions(
  current: string,
  instant: Date,
  name: (zone: ImportantTimeZone) => string,
  locale: string,
): { value: string; label: string }[] {
  const zones = new Set<string>([...importantTimeZones, current]);
  return [...zones]
    .map((zone) => ({
      value: zone,
      name: isImportantTimeZone(zone) ? name(zone) : readableTimeZone(zone),
      offset: offsetAt(instant, zone),
    }))
    .sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0) || a.name.localeCompare(b.name, locale))
    .map(({ value, name, offset }) => ({
      value,
      label: offset === null ? name : `${name} (${formatOffset(offset)})`,
    }));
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

/** An instant as ISO 8601 with the offset that the zone has then, to the second. */
export function isoWithOffset(instant: Date, zone: string): string {
  // Null for an unknown zone, which callers have ruled out.
  const offset = offsetAt(instant, zone) ?? 0;
  const local = new Date(instant.getTime() + offset * 60_000).toISOString().slice(0, 19);
  const size = Math.abs(offset);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${local}${offset < 0 ? "-" : "+"}${two(Math.floor(size / 60))}:${two(size % 60)}`;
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
