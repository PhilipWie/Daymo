// The tokens with which agents get in. Also loaded by the database schema, so
// keep imports relative and with `.ts`.
import { z } from "zod";

export const apiTokenScopes = ["read", "read_write"] as const;
export type ApiTokenScope = (typeof apiTokenScopes)[number];

export const apiTokenNameMaxLength = 100;
/** Tokens of one user that are not revoked. */
export const maxActiveApiTokens = 50;

export const newApiTokenSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    // Characters as the database counts them, not UTF-16 units.
    .refine((name) => [...name].length <= apiTokenNameMaxLength)
    // PostgreSQL takes no null character.
    .refine((name) => !name.includes("\0")),
  scope: z.enum(apiTokenScopes),
});
