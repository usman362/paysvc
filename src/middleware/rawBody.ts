import type { Request, Response, NextFunction } from "express";

export function rawBody(req: Request, _res: Response, next: NextFunction) {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(Buffer.from(c)));
  req.on("end", () => {
    (req as any).rawBody = Buffer.concat(chunks);
    try {
      req.body = JSON.parse((req as any).rawBody.toString("utf8") || "{}");
    } catch {
      req.body = {};
    }
    next();
  });
}
