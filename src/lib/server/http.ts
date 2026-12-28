import { sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLog, rateLimits } from "@/db/schema";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
  }
}

export const json = (data: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

export function clientIp(req: Request) {
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
}

/** Fixed-window limiter stored in Postgres so it works across serverless instances. */
export async function rateLimit(key: string, max: number, windowSeconds: number) {
  const window = sql`now() + make_interval(secs => ${windowSeconds})`;
  const [row] = await db
    .insert(rateLimits)
    .values({ key, count: 1, resetAt: window })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.resetAt} < now() then 1 else ${rateLimits.count} + 1 end`,
        resetAt: sql`case when ${rateLimits.resetAt} < now() then ${window} else ${rateLimits.resetAt} end`,
      },
    })
    .returning({ count: rateLimits.count });
  if (row.count > max) throw new ApiError(429, "Too many requests. Please wait a moment.");
}

/** CSRF defence: state-changing requests must be same-origin JSON. */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (origin) {
    const hosts = [req.headers.get("x-forwarded-host"), req.headers.get("host")];
    let host = "";
    try {
      host = new URL(origin).host;
    } catch {}
    if (!hosts.includes(host)) throw new ApiError(403, "Cross-origin request rejected");
  }
  if (!req.headers.get("content-type")?.includes("application/json"))
    throw new ApiError(415, "Expected application/json");
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text();
  if (raw.length > 40_000) throw new ApiError(413, "Request too large");
  try {
    const body = JSON.parse(raw || "{}");
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new ApiError(400, "Invalid JSON body");
}

export function str(value: unknown, name: string, min: number, max: number): string {
  if (typeof value !== "string") throw new ApiError(400, `${name} is required`);
  const v = value.trim();
  if (v.length < min || v.length > max) throw new ApiError(400, `${name} must be ${min}-${max} characters`);
  return v;
}

export function int(value: unknown, name: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ApiError(400, `Invalid ${name}`);
  return n;
}

export async function audit(action: string, userId: number | null, detail = "") {
  await db.insert(auditLog).values({ action, userId, detail: detail.slice(0, 300) });
}

export async function handleError(error: unknown, path: string) {
  if (error instanceof ApiError) return json({ error: error.message, ...error.extra }, error.status);
  // Log only the error class and code: messages may contain user data.
  const e = error as { name?: string; code?: string; cause?: { code?: string } };
  const detail = `${path} ${e.name ?? "Error"} ${e.code ?? e.cause?.code ?? ""}`;
  console.error("API error:", detail);
  await audit("server_error", null, detail).catch(() => {});
  return json({ error: "Something went wrong on the server. Please retry." }, 500);
}
