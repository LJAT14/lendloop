import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { sign, verify, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";
import { todayUtc } from "./lib/dates";
import {
  ACTIVITY_KINDS,
  ACTIVITY_STATUSES,
  type ActivityKind,
  type ActivityStatus,
} from "./automation";

// n8n -> Convex endpoints. Every call must carry a valid HMAC signature made
// with LENDLOOP_INBOUND_SECRET. Responses with data are signed with
// LENDLOOP_OUTBOUND_SECRET so n8n can check them too.

const MAX_BODY_BYTES = 10 * 1024;
const MAX_OVERDUE_BATCH = 200;
const KEY_PATTERN = /^[A-Za-z0-9:._-]{1,200}$/;

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

/** Check size and signature, then parse. Returns the parsed body or an error response. */
async function readSigned(req: Request): Promise<{ body: unknown } | { error: Response }> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return { error: json({ error: "payload too large" }, 413) };
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return { error: json({ error: "payload too large" }, 413) };
  }

  const result = await verify(
    process.env.LENDLOOP_INBOUND_SECRET,
    req.headers.get(TIMESTAMP_HEADER),
    req.headers.get(SIGNATURE_HEADER),
    raw,
  );
  if (!result.ok) {
    // Log the reason for the operator; tell the caller nothing useful.
    console.warn(`Rejected n8n call to ${new URL(req.url).pathname}: ${result.reason}`);
    return result.reason === "server not configured"
      ? { error: json({ error: "not configured" }, 503) }
      : { error: json({ error: "unauthorized" }, 401) };
  }

  if (raw.trim() === "") return { body: {} };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: json({ error: "invalid JSON" }, 400) };
  }
}

/** Sign a JSON response so n8n can verify it came from Convex. */
async function signedJson(body: unknown): Promise<Response> {
  const secret = process.env.LENDLOOP_OUTBOUND_SECRET;
  if (!secret) return json({ error: "not configured" }, 503);
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000);
  return new Response(raw, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      [TIMESTAMP_HEADER]: String(ts),
      [SIGNATURE_HEADER]: await sign(secret, ts, raw),
    },
  });
}

const http = httpRouter();

http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async () => json({ ok: true, time: new Date().toISOString() })),
});

/**
 * Daily reminder source. Body: {} (optionally {"limit": n}). Returns overdue
 * loans that have not been reminded today, each with the reminderKey n8n must
 * write back once the email is sent.
 */
http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const parsed = await readSigned(req);
    if ("error" in parsed) return parsed.error;
    const body = (parsed.body ?? {}) as { limit?: unknown };
    const limit =
      typeof body.limit === "number" && Number.isInteger(body.limit) && body.limit > 0
        ? Math.min(body.limit, MAX_OVERDUE_BATCH)
        : MAX_OVERDUE_BATCH;
    const today = todayUtc();
    const loans = await ctx.runQuery(internal.automation.overdueForReminder, { today, limit });
    return await signedJson({ date: today, count: loans.length, loans });
  }),
});

/**
 * Write-back for both workflows. Body:
 *   { requestId, idempotencyKey, kind, status, detail? }
 * Safe to repeat: the same idempotencyKey is stored only once.
 */
http.route({
  path: "/n8n/activity",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const parsed = await readSigned(req);
    if ("error" in parsed) return parsed.error;
    const b = parsed.body as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return json({ error: "body must be an object" }, 400);

    const { requestId, idempotencyKey, kind, status, detail } = b;
    if (typeof requestId !== "string" || requestId.length > 64) {
      return json({ error: "requestId is required" }, 400);
    }
    if (typeof idempotencyKey !== "string" || !KEY_PATTERN.test(idempotencyKey)) {
      return json({ error: "idempotencyKey must be 1-200 chars of [A-Za-z0-9:._-]" }, 400);
    }
    if (typeof kind !== "string" || !(ACTIVITY_KINDS as readonly string[]).includes(kind)) {
      return json({ error: `kind must be one of: ${ACTIVITY_KINDS.join(", ")}` }, 400);
    }
    if (typeof status !== "string" || !(ACTIVITY_STATUSES as readonly string[]).includes(status)) {
      return json({ error: `status must be one of: ${ACTIVITY_STATUSES.join(", ")}` }, 400);
    }
    if (detail !== undefined && typeof detail !== "string") {
      return json({ error: "detail must be a string" }, 400);
    }

    const outcome = await ctx.runMutation(internal.automation.recordActivity, {
      requestId,
      idempotencyKey,
      kind: kind as ActivityKind,
      status: status as ActivityStatus,
      detail: detail?.slice(0, 200),
    });
    if (outcome === "unknown_request") return json({ error: "unknown request" }, 404);
    return json({ ok: true, duplicate: outcome === "duplicate" });
  }),
});

export default http;
