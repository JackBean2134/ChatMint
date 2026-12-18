import { createHmac, timingSafeEqual } from "node:crypto";

const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const DOMAIN_SEPARATOR = "chatmint:discard-token:v1";

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("discard-token module must never be imported in client code");
  }
}

function getSigningKey(): Buffer {
  assertServerOnly();
  const explicitSecret = process.env.DISCARD_TOKEN_SECRET?.trim();
  if (explicitSecret) {
    return createHmac("sha256", DOMAIN_SEPARATOR).update(explicitSecret).digest();
  }

  const pinataJwt = process.env.PINATA_JWT?.trim();
  if (pinataJwt) {
    return createHmac("sha256", DOMAIN_SEPARATOR).update(pinataJwt).digest();
  }

  throw new Error("Missing DISCARD_TOKEN_SECRET or PINATA_JWT for discard token signing");
}

function signPayload(cid: string, expiresAtMs: number, key: Buffer): string {
  return createHmac("sha256", key).update(`${cid}:${expiresAtMs}`).digest("base64url");
}

/**
 * Issues a short-lived HMAC token authorizing the caller to unpin a specific
 * unminted image CID via /api/discard-artwork.
 */
export function issueDiscardToken(
  cid: string,
  options?: { ttlMs?: number; nowMs?: number }
): string {
  const key = getSigningKey();
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  const expiresAtMs = nowMs + ttlMs;
  const signature = signPayload(cid, expiresAtMs, key);
  return `${expiresAtMs}.${signature}`;
}

export type VerifyDiscardTokenResult =
  | { ok: true }
  | { ok: false; reason: "missing" | "malformed" | "expired" | "invalid_signature" | "server_unconfigured" };

/**
 * Verifies an HMAC discard token against the target CID and current timestamp.
 */
export function verifyDiscardToken(
  cid: string,
  token: unknown,
  nowMs: number = Date.now()
): VerifyDiscardTokenResult {
  if (typeof token !== "string" || !token.trim()) {
    return { ok: false, reason: "missing" };
  }

  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1) {
    return { ok: false, reason: "malformed" };
  }

  const expiresRaw = token.slice(0, dotIdx);
  const sigRaw = token.slice(dotIdx + 1);
  if (!/^\d+$/.test(expiresRaw) || !/^[A-Za-z0-9_-]+$/.test(sigRaw)) {
    return { ok: false, reason: "malformed" };
  }

  const expiresAtMs = Number(expiresRaw);
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs < nowMs) {
    return { ok: false, reason: "expired" };
  }

  let key: Buffer;
  try {
    key = getSigningKey();
  } catch {
    return { ok: false, reason: "server_unconfigured" };
  }

  const expectedSig = signPayload(cid, expiresAtMs, key);
  const actualBuf = Buffer.from(sigRaw, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, reason: "invalid_signature" };
  }

  return { ok: true };
}
