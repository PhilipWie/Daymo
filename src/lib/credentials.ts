// Also loaded by the migration script, so keep imports relative and with `.ts`.
import { z } from "zod";

export const passwordLength = { min: 12, max: 128 };
export const usernameMaxLength = 64;
/** For a password that is checked, not set: far above what can be set. */
export const currentPasswordMaxLength = 1000;

/** Characters, not UTF-16 units, after the same normalisation as for hashing. */
const length = (value: string) => [...value.normalize("NFC")].length;

export const newPasswordSchema = z
  .string()
  .refine((value) => length(value) >= passwordLength.min)
  .refine((value) => length(value) <= passwordLength.max);

export const usernameSchema = z.string().trim().min(1).max(usernameMaxLength);
