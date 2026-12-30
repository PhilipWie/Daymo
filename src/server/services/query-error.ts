/**
 * Runs database work and replaces its errors. Drizzle puts the query parameters
 * into its messages, here usernames and hashes, and Next.js logs uncaught errors.
 */
export async function withoutQueryDetails<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } };
    const found = cause?.code ?? code;
    // No `cause`, which would be logged with all its details.
    throw new Error(`Database query failed (${typeof found === "string" ? found : "no code"}).`);
  }
}
