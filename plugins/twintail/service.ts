import crypto from "node:crypto";
import express from "express";
import { DEFAULT_TWINTAIL_CONFIG, processWithTwintail, type ProcessInput, type TwintailConfig } from "./engine.ts";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "8mb" }));
const host = process.env.TWINTAIL_HOST || "127.0.0.1";
const port = Number(process.env.TWINTAIL_PORT || 4318);
const token = (process.env.TWINTAIL_TOKEN || "").trim();
let config: TwintailConfig = { ...DEFAULT_TWINTAIL_CONFIG };
let processed = 0;
let lastProcessedAt: string | null = null;

function authorized(req: express.Request): boolean {
  if (!token) return true;
  const value = String(req.headers.authorization || "").replace(/^Bearer\\s+/i, "").trim();
  const a = Buffer.from(value), b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
app.use("/api/v1", (req, res, next) => {
  if (!authorized(req)) { res.status(401).json({ error: "unauthorized" }); return; }
  next();
});
app.get("/api/v1/health", (_req, res) => res.json({ ok:true, id:"twintail", version:"0.1.0", enabled:config.enabled, processed }));
app.get("/api/v1/manifest", (_req, res) => res.json({
  id:"twintail", name:"双马尾", version:"0.1.0", apiVersion:1,
  capabilities:["request-transform","response-recovery","output-cleaning","runtime-config"],
  stages:["before-request","after-response"],
}));
app.get("/api/v1/config", (_req, res) => res.json({ config }));
app.put("/api/v1/config", (req, res) => {
  const body = req.body?.config ?? req.body ?? {};
  config = {
    enabled: typeof body.enabled === "boolean" ? body.enabled : config.enabled,
    cleanInternalTails: typeof body.cleanInternalTails === "boolean" ? body.cleanInternalTails : config.cleanInternalTails,
    recoverTruncatedJson: typeof body.recoverTruncatedJson === "boolean" ? body.recoverTruncatedJson : config.recoverTruncatedJson,
    maxInputMessages: Number.isFinite(Number(body.maxInputMessages)) ? Math.min(500, Math.max(1, Math.round(Number(body.maxInputMessages)))) : config.maxInputMessages,
    requestTimeoutMs: Number.isFinite(Number(body.requestTimeoutMs)) ? Math.min(30000, Math.max(250, Math.round(Number(body.requestTimeoutMs)))) : config.requestTimeoutMs,
  };
  res.json({ ok:true, config });
});
app.post("/api/v1/process", (req, res) => {
  if (!config.enabled) { res.json({ ok:true, stage:req.body?.stage, changed:false, changes:["plugin-disabled"] }); return; }
  const input = req.body as ProcessInput;
  if (!input || !["before-request","after-response"].includes(input.stage)) {
    res.status(400).json({ error:"invalid stage" }); return;
  }
  const result = processWithTwintail(input, config);
  processed += 1;
  lastProcessedAt = new Date().toISOString();
  res.json({ ...result, processed, lastProcessedAt });
});
app.listen(port, host, () => {
  console.log(`[twintail] listening on http://${host}:${port}`);
});
