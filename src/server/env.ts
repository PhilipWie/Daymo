// Also loaded by the migration script, so keep imports relative and with `.ts`.
import { z } from "zod";

import {
  newPasswordSchema,
  passwordLength,
  usernameMaxLength,
  usernameSchema,
} from "../lib/credentials.ts";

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

// Only read while no user exists, so the app itself never needs them.
const initialUserSchema = z.object({
  DAYMO_USERNAME: z
    .string({ error: "is not set" })
    .pipe(usernameSchema.catch(""))
    .refine((value) => value !== "", {
      error: `must have 1 to ${usernameMaxLength} characters`,
    }),
  DAYMO_INITIAL_PASSWORD: z
    .string({ error: "is not set" })
    .refine((value) => newPasswordSchema.safeParse(value).success, {
      error: `must have ${passwordLength.min} to ${passwordLength.max} characters`,
    }),
});

function parse<T>(schema: z.ZodType<T>, source: Record<string, string | undefined>): T {
  const result = schema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
  throw new Error(`Invalid environment: ${problems.join("; ")}.`);
}

/** Validates the environment. Throws an error that names each invalid variable. */
export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  return parse(envSchema, source);
}

export function parseInitialUserEnv(source: Record<string, string | undefined> = process.env) {
  // Compose passes an empty string for a variable that is not set.
  const set = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  return parse(initialUserSchema, set);
}
