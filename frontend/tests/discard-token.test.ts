import test from "node:test";
import assert from "node:assert/strict";
import { issueDiscardToken, verifyDiscardToken } from "../lib/server/discard-token.ts";

const SAMPLE_CID = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const OTHER_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

test("issueDiscardToken and verifyDiscardToken succeed for matching CID within TTL", () => {
  process.env.DISCARD_TOKEN_SECRET = "test-discard-secret";
  const now = 1_700_000_000_000;
  const token = issueDiscardToken(SAMPLE_CID, { nowMs: now, ttlMs: 60_000 });

  assert.deepEqual(verifyDiscardToken(SAMPLE_CID, token, now + 30_000), { ok: true });
});

test("verifyDiscardToken rejects wrong CID, tampered signature, and expired token", () => {
  process.env.DISCARD_TOKEN_SECRET = "test-discard-secret";
  const now = 1_700_000_000_000;
  const token = issueDiscardToken(SAMPLE_CID, { nowMs: now, ttlMs: 60_000 });

  assert.deepEqual(verifyDiscardToken(OTHER_CID, token, now + 1000), {
    ok: false,
    reason: "invalid_signature",
  });

  const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
  assert.deepEqual(verifyDiscardToken(SAMPLE_CID, tampered, now + 1000), {
    ok: false,
    reason: "invalid_signature",
  });

  assert.deepEqual(verifyDiscardToken(SAMPLE_CID, token, now + 60_001), {
    ok: false,
    reason: "expired",
  });
});

test("verifyDiscardToken fails closed when missing or malformed", () => {
  process.env.DISCARD_TOKEN_SECRET = "test-discard-secret";
  assert.deepEqual(verifyDiscardToken(SAMPLE_CID, undefined), { ok: false, reason: "missing" });
  assert.deepEqual(verifyDiscardToken(SAMPLE_CID, "not-a-valid-token"), {
    ok: false,
    reason: "malformed",
  });
});
