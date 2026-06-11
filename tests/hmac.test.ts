import { describe, it, expect } from "vitest";
import { hmacSha256, timingSafeEqualHex } from "../src/lib/hmac.js";

describe("hmac", () => {
  it("computes a stable signature and verifies it", () => {
    const sig = hmacSha256("secret", "hello");
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(timingSafeEqualHex(sig, sig)).toBe(true);
    expect(timingSafeEqualHex(sig, "deadbeef")).toBe(false);
  });

  it("rejects tampered payload", () => {
    const a = hmacSha256("secret", "hello");
    const b = hmacSha256("secret", "hello!");
    expect(timingSafeEqualHex(a, b)).toBe(false);
  });

  it("rejects different secret", () => {
    const a = hmacSha256("secret-a", "hello");
    const b = hmacSha256("secret-b", "hello");
    expect(timingSafeEqualHex(a, b)).toBe(false);
  });
});
