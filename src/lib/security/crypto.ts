import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** Derive a 32-byte key from TOKEN_ENCRYPTION_KEY (any length secret). */
function key(secret: string): Buffer {
  return createHash("sha256").update(secret).digest();
}

/** AES-256-GCM encryption for OAuth tokens at rest. Output: iv.tag.ciphertext (base64). */
export function encrypt(plaintext: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ct].map((b) => b.toString("base64")).join(".");
}

export function decrypt(payload: string, secret: string): string {
  const [iv, tag, ct] = payload.split(".").map((p) => Buffer.from(p, "base64"));
  if (!iv || !tag || !ct) throw new Error("Malformed encrypted payload");
  const decipher = createDecipheriv("aes-256-gcm", key(secret), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}
