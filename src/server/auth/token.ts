/**
 * Secrets we hand to a browser or put in an email. We only ever store the
 * SHA-256, so a leaked database can't be used to sign in or reset a password.
 */
import { sha256 } from "@oslojs/crypto/sha2";
import { encodeBase32LowerCaseNoPadding, encodeHexLowerCase } from "@oslojs/encoding";

/** 160 random bits. */
export function generateToken(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return encodeBase32LowerCaseNoPadding(bytes);
}

export function isToken(value: string): boolean {
  return /^[a-z2-7]{32}$/.test(value);
}

export function hashToken(token: string): string {
  return encodeHexLowerCase(sha256(new TextEncoder().encode(token)));
}
