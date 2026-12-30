// Argon2id with the function built into Node.js. Also loaded by the migration
// script, so this imports nothing but Node.js modules.
import { argon2, randomBytes, timingSafeEqual } from "node:crypto";

// Above the OWASP minimum of m=19456, t=2, p=1. The parameters are part of each
// stored hash, so they can change later without breaking existing passwords.
export const argon2Parameters = { memory: 65_536, passes: 3, parallelism: 1 };

type Parameters = typeof argon2Parameters;

const SALT_BYTES = 16;
const HASH_BYTES = 32;
// Each running hash holds `memory` KiB. More callers wait in line.
const MAX_PARALLEL = 2;

let running = 0;
const waiting: (() => void)[] = [];

async function derive(
  password: string,
  salt: Buffer,
  parameters: Parameters,
  tagLength: number,
): Promise<Buffer> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  // A woken caller takes over the place of the one that finished.
  else running += 1;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      argon2(
        "argon2id",
        { message: password.normalize("NFC"), nonce: salt, tagLength, ...parameters },
        (error, key) => (error ? reject(error) : resolve(key)),
      );
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

const base64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

/** A hash in the PHC string format: `$argon2id$v=19$m=…,t=…,p=…$salt$hash`. */
function format({ memory, passes, parallelism }: Parameters, salt: Buffer, hash: Buffer) {
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${base64(salt)}$${base64(hash)}`;
}

const phc = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, argon2Parameters, HASH_BYTES);
  return format(argon2Parameters, salt, hash);
}

/** Whether the password belongs to the hash. A malformed hash matches nothing. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const match = phc.exec(stored);
  if (!match) return false;
  const [, memory, passes, parallelism, salt, hash] = match;
  const expected = Buffer.from(hash!, "base64");
  const actual = await derive(
    password,
    Buffer.from(salt!, "base64"),
    { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) },
    expected.length,
  );
  return timingSafeEqual(actual, expected);
}

/**
 * A hash that no password matches. Checking against it takes as long as checking
 * a real one, so that an unknown username cannot be told apart.
 */
export const dummyHash = format(argon2Parameters, randomBytes(SALT_BYTES), randomBytes(HASH_BYTES));
