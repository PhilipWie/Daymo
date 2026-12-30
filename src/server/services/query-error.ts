import { DrizzleQueryError } from "drizzle-orm/errors";

// Errors of the code itself. Everything else comes from the database or the
// connection to it.
const programmingErrors = [EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError];

/** The lines of the stack that name a place, without the message above them. */
function frames(error: Error): string {
  const stack = error.stack ?? "";
  // Removed first: a message can have lines that look like a place.
  const start = error.message ? stack.indexOf(error.message) : -1;
  const rest = start < 0 ? stack : stack.slice(start + error.message.length);
  return rest
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .join("\n");
}

/**
 * Runs database work and replaces its errors. Drizzle puts the query parameters
 * into its messages, here usernames, hashes and the content of tasks, and Next.js
 * logs uncaught errors. An error of the code keeps its kind and stack, but not
 * its message, which can quote a value.
 */
export async function withoutQueryDetails<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const bug = programmingErrors.find((kind) => error instanceof kind);
    if (bug && !(error instanceof DrizzleQueryError)) {
      const replaced = new Error(`Unexpected ${bug.name}.`);
      replaced.stack = `Error: ${replaced.message}\n${frames(error as Error)}`;
      throw replaced;
    }
    const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } };
    const found = cause?.code ?? code;
    // No `cause`, which would be logged with all its details.
    throw new Error(`Database query failed (${typeof found === "string" ? found : "no code"}).`);
  }
}
