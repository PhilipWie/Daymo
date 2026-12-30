import { z } from "zod";

// The messages must never contain the value, which can hold a password.
const envSchema = z.object({
  DATABASE_URL: z
    .string({ error: "is not set" })
    .min(1, { error: "is not set", abort: true })
    .pipe(
      z.url({
        protocol: /^postgres(ql)?$/,
        // Unix sockets are not supported.
        hostname: /./,
        error: "must be a postgres:// or postgresql:// URL",
      }),
    ),
});

export type Env = z.infer<typeof envSchema>;

/** Validates the environment. Throws an error that names each invalid variable. */
export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
  throw new Error(`Invalid environment: ${problems.join("; ")}.`);
}
