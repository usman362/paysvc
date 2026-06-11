import crypto from "node:crypto";

export function hmacSha256(secret: string, body: Buffer | string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
