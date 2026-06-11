import type { Request, Response, NextFunction } from "express";
import { hmacSha256, timingSafeEqualHex } from "../lib/hmac.js";
import { config } from "../config.js";

export function verifyProvider(req: Request, res: Response, next: NextFunction) {
  const sig = (req.headers["x-signature"] || "") as string;
  const raw = (req as any).rawBody as Buffer;
  if (!sig || !raw) return res.status(400).json({ error: "missing_signature" });
  const expected = hmacSha256(config.PROVIDER_WEBHOOK_SECRET, raw);
  if (!timingSafeEqualHex(expected, sig)) return res.status(400).json({ error: "bad_signature" });
  next();
}
