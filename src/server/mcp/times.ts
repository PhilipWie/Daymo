// The times that tools take: local ones, or those with an offset that other tools
// answer, so that an agent can pass them on unchanged.
import { localTimeOf } from "../../lib/offset-time";
import { parseTimeZone } from "../../lib/time-zone";

import { ToolError } from "./results";

export const timeFormats =
  "YYYY-MM-DDTHH:MM in that time zone, or with an offset as other tools answer it, " +
  "such as 2027-01-05T09:00:00+01:00";

/**
 * `start` and `end` as local times of the zone in which the service reads them:
 * `timeZone` if one is given, else `fallback`.
 */
export function localTimes<T extends { start?: string; end?: string; timeZone?: string }>(
  input: T,
  fallback: string,
): T {
  const zone = input.timeZone === undefined ? fallback : parseTimeZone(input.timeZone);
  // The service refuses the unknown zone by its name.
  if (!zone) return input;
  const result = { ...input };
  for (const field of ["start", "end"] as const) {
    const given = input[field];
    if (given === undefined) continue;
    const found = localTimeOf(given, zone);
    if (found.problem === "seconds") {
      throw new ToolError(`${field}: times are full minutes. Use 00 as seconds.`);
    }
    if (found.problem) {
      throw new ToolError(
        `${field}: ${given} is in the hour that the clock in ${zone} shows twice, and only its ` +
          "first pass can be given. Choose a time outside that hour, or leave the field out " +
          "to keep a time as it is.",
      );
    }
    result[field] = found.value;
  }
  return result;
}
