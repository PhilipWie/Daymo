// Encrypts the key of the assistant with a key that follows from the password of
// the database. A dump of the database alone does not reveal it. After a change
// of that password nothing can be opened any more.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

import { Client } from "pg";

import { parseEnv } from "../env";

const VERSION = "v1";
const INFO = "daymo assistant key v1";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * The password of the database, by the rules of its client, so that both always
 * agree: that of `DATABASE_URL`, else `PGPASSWORD` as it is, which Compose uses.
 * A password file is not supported.
 */
export function databasePassword(url = parseEnv().DATABASE_URL): string {
  // Nothing is connected: the client only reads its settings.
  const { password } = new Client({ connectionString: url });
  // Without one, the encryption would protect nothing.
  if (!password) throw new Error("There is no database password to derive a key from.");
  return password;
}

const deriveKey = (password: string) => Buffer.from(hkdfSync("sha256", password, "", INFO, 32));

/** `owner` must be named again to open it, here the user ID. */
export function seal(text: string, owner: string, password: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(password), nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(owner));
  const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `${VERSION}.${nonce.toString("base64url")}.${sealed.toString("base64url")}`;
}

/** Null if it cannot be opened: another password or owner, or changed. */
export function open(box: string, owner: string, password: string): string | null {
  const [version, nonce, sealed, ...more] = box.split(".");
  if (version !== VERSION || !nonce || !sealed || more.length) return null;
  const bytes = Buffer.from(sealed, "base64url");
  const start = Buffer.from(nonce, "base64url");
  if (start.length !== NONCE_BYTES || bytes.length < TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(password), start, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(owner));
    decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
    const text = decipher.update(bytes.subarray(0, -TAG_BYTES));
    return Buffer.concat([text, decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
