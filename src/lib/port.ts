/** Reads a TCP port from an environment value, using `fallback` when it is unset. */
export function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;

  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`Invalid port "${value}". Use a whole number from 1 to 65535.`);
  }
  return port;
}
