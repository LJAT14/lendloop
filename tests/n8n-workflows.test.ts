// Runs the JavaScript inside the exported n8n Code nodes against signatures
// made by convex/lib/hmac.ts, in both directions, and checks the workflow
// files themselves (wiring, retries, error workflow, no secrets).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { sign, verify } from "../convex/lib/hmac.ts";

type N8nNode = {
  name: string;
  type: string;
  parameters: { jsCode?: string };
  retryOnFail?: boolean;
  credentials?: Record<string, { id: string; name: string }>;
};
type Workflow = {
  id: string;
  name: string;
  nodes: N8nNode[];
  connections: Record<string, { main: { node: string }[][] }>;
  settings: { errorWorkflow?: string };
};

const dir = new URL("../n8n/workflows/", import.meta.url);
const load = (f: string): Workflow => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const REQUEST = load("lendloop-request-notifications.json");
const OVERDUE = load("lendloop-overdue-reminders.json");
const ERRORS = load("lendloop-error-alerts.json");
const ALL = [REQUEST, OVERDUE, ERRORS];

const OUT = "outbound-test-secret";
const IN = "inbound-test-secret";
const ENV = {
  LENDLOOP_OUTBOUND_SECRET: OUT,
  LENDLOOP_INBOUND_SECRET: IN,
  LENDLOOP_APP_URL: "https://lendloop.example",
  LENDLOOP_ADMIN_EMAIL: "admin@example.com",
};

const requireFn = createRequire(import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
type Item = { json: Record<string, any> };

function codeOf(wf: Workflow, name: string): string {
  const n = wf.nodes.find((x) => x.name === name);
  assert.ok(n?.parameters.jsCode, `${wf.name}: no Code node "${name}"`);
  return n.parameters.jsCode;
}

/** Execute Code-node JS with the n8n globals it uses stubbed out. */
async function runCode(
  jsCode: string,
  opts: {
    input?: Item[];
    nodes?: Record<string, Item[]>;
    helpers?: Record<string, unknown>;
    env?: Record<string, string>;
  } = {},
): Promise<any> {
  const input = opts.input ?? [];
  const $input = { first: () => input[0], all: () => input };
  const $ = (name: string) => ({ first: () => opts.nodes![name][0], item: opts.nodes![name][0] });
  const fn = new AsyncFunction("$input", "$env", "$", "$execution", "require", "$json", jsCode);
  return await fn.call(
    { helpers: opts.helpers ?? {} },
    $input,
    { ...ENV, ...opts.env },
    $,
    { id: "exec-42" },
    requireFn,
    input[0]?.json,
  );
}

const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------------------
// Request notification workflow
// ---------------------------------------------------------------------------

const PAYLOAD = JSON.stringify({
  eventId: "evt123",
  type: "request.created",
  occurredAt: "2026-12-11T10:00:00.000Z",
  request: { id: "req456", status: "pending", startDate: "2026-12-14", endDate: "2026-12-16" },
  tool: { name: "Cordless drill" },
  recipient: { firstName: "Sam", email: "sam@example.com" },
  counterpart: { firstName: "Alex" },
});

function webhook(headers: Record<string, string>, rawBinary = true) {
  return {
    input: [{ json: { headers, body: JSON.parse(PAYLOAD) } }],
    helpers: {
      getBinaryDataBuffer: async () => {
        if (!rawBinary) throw new Error("no binary data");
        return Buffer.from(PAYLOAD, "utf8");
      },
    },
  };
}

async function signedHeaders(ts = now(), body = PAYLOAD) {
  return { "x-lendloop-timestamp": String(ts), "x-lendloop-signature": await sign(OUT, ts, body) };
}

test("n8n accepts a webhook signed by Convex (raw body and fallback)", async () => {
  const headers = await signedHeaders();
  for (const raw of [true, false]) {
    const [out] = await runCode(codeOf(REQUEST, "Verify signature"), webhook(headers, raw));
    assert.equal(out.json.valid, true);
    assert.equal(out.json.eventId, "evt123");
  }
});

test("n8n rejects tampered, stale, unsigned and unconfigured webhooks", async () => {
  const verifyCode = codeOf(REQUEST, "Verify signature");
  const good = await signedHeaders();
  const flipped = good["x-lendloop-signature"].replace(/.$/, (c) => (c === "0" ? "1" : "0"));
  const cases: [Record<string, string>, Record<string, string>, string][] = [
    [{ ...good, "x-lendloop-signature": flipped }, {}, "bad signature"],
    [await signedHeaders(now() - 301), {}, "timestamp outside tolerance"],
    [{}, {}, "missing signature headers"],
    [good, { LENDLOOP_OUTBOUND_SECRET: "" }, "LENDLOOP_OUTBOUND_SECRET is not set in n8n"],
  ];
  for (const [headers, env, reason] of cases) {
    const [out] = await runCode(verifyCode, { ...webhook(headers), env });
    assert.deepEqual(out.json, { valid: false, reason });
  }
});

test("the notification email goes to the recipient with the right text", async () => {
  const verified = await runCode(codeOf(REQUEST, "Verify signature"), webhook(await signedHeaders()));
  const [mail] = await runCode(codeOf(REQUEST, "Build email"), { input: verified });
  assert.equal(mail.json.to, "sam@example.com");
  assert.equal(mail.json.subject, "[LendLoop] New request to borrow your Cordless drill");
  assert.match(mail.json.text, /^Hi Sam,/);
  assert.match(mail.json.text, /Alex would like to borrow your Cordless drill/);
});

test("Convex accepts n8n's signed write-backs, which carry no email address", async () => {
  const verified = await runCode(codeOf(REQUEST, "Verify signature"), webhook(await signedHeaders()));
  const mail = await runCode(codeOf(REQUEST, "Build email"), { input: verified });
  const expected = {
    "Sign write-back (sent)": ["notification_sent", "notify:evt123"],
    "Sign write-back (failed)": ["notification_failed", "notify-failed:evt123"],
  };
  for (const [node, [kind, key]] of Object.entries(expected)) {
    const [out] = await runCode(codeOf(REQUEST, node), { nodes: { "Build email": mail } });
    const { body, ts, signature } = out.json;
    assert.deepEqual(await verify(IN, ts, signature, body), { ok: true });
    const parsed = JSON.parse(body);
    assert.equal(parsed.kind, kind);
    assert.equal(parsed.idempotencyKey, key);
    assert.equal(parsed.requestId, "req456");
    assert.ok(!body.includes("@"), "write-back must not contain an email address");
  }
});

// ---------------------------------------------------------------------------
// Overdue reminder workflow
// ---------------------------------------------------------------------------

const LIST = JSON.stringify({
  date: "2026-12-11",
  count: 1,
  loans: [
    {
      requestId: "req789",
      reminderKey: "overdue:req789:2026-12-11",
      toolName: "Hedge trimmer",
      dueDate: "2026-12-08",
      daysOverdue: 3,
      borrower: { firstName: "Kim", email: "kim@example.com" },
      lender: { firstName: "Jo" },
    },
  ],
});

async function signedList(body = LIST, signWith = LIST) {
  const ts = now();
  return {
    json: {
      body,
      statusCode: 200,
      headers: { "x-lendloop-timestamp": String(ts), "x-lendloop-signature": await sign(OUT, ts, signWith) },
    },
  };
}

test("Convex accepts n8n's signed overdue-loans request", async () => {
  const [out] = await runCode(codeOf(OVERDUE, "Sign request"));
  assert.deepEqual(await verify(IN, out.json.ts, out.json.signature, out.json.body), { ok: true });
});

test("n8n verifies Convex's signed overdue list and makes one email per loan", async () => {
  const items = await runCode(codeOf(OVERDUE, "Verify response, one item per loan"), {
    input: [await signedList()],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].json.to, "kim@example.com");
  assert.equal(items[0].json.subject, "[LendLoop] Reminder: please return the Hedge trimmer");
  assert.match(items[0].json.text, /due back on 8 Dec 2026 \(3 days ago\)/);
});

test("n8n refuses to email anyone from a tampered overdue list", async () => {
  const tampered = await signedList(LIST.replace("kim@example.com", "eve@evil.example"), LIST);
  await assert.rejects(
    runCode(codeOf(OVERDUE, "Verify response, one item per loan"), { input: [tampered] }),
    /Overdue list rejected: bad signature/,
  );
});

test("reminder write-backs: success uses the reminderKey, failure a different key", async () => {
  const items = await runCode(codeOf(OVERDUE, "Verify response, one item per loan"), {
    input: [await signedList()],
  });
  const nodes = { "Verify response, one item per loan": items };
  const sent = await runCode(codeOf(OVERDUE, "Sign write-back (sent)"), { nodes });
  const failed = await runCode(codeOf(OVERDUE, "Sign write-back (failed)"), { nodes });
  for (const out of [sent, failed]) {
    assert.deepEqual(await verify(IN, out.json.ts, out.json.signature, out.json.body), { ok: true });
  }
  assert.equal(JSON.parse(sent.json.body).idempotencyKey, "overdue:req789:2026-12-11");
  assert.equal(
    JSON.parse(failed.json.body).idempotencyKey,
    "overdue:req789:2026-12-11:failed:exec-42",
  );
});

// ---------------------------------------------------------------------------
// Error workflow and static checks
// ---------------------------------------------------------------------------

test("the error alert goes to the admin with metadata only", async () => {
  const [alert] = await runCode(codeOf(ERRORS, "Build alert"), {
    input: [
      {
        json: {
          workflow: { id: "x", name: "LendLoop: request notifications" },
          execution: { id: "9", lastNodeExecuted: "Write back to Convex", error: { message: "HTTP 503" } },
        },
      },
    ],
  });
  assert.equal(alert.json.to, "admin@example.com");
  assert.match(alert.json.subject, /request notifications/);
  assert.match(alert.json.text, /Write back to Convex/);
});

test("workflow wiring is valid and both main workflows report to the error workflow", () => {
  for (const wf of ALL) {
    const names = new Set(wf.nodes.map((n) => n.name));
    for (const [from, c] of Object.entries(wf.connections)) {
      assert.ok(names.has(from), `${wf.name}: unknown source node ${from}`);
      for (const output of c.main) {
        for (const link of output) assert.ok(names.has(link.node), `${wf.name}: unknown target ${link.node}`);
      }
    }
  }
  assert.equal(REQUEST.settings.errorWorkflow, ERRORS.id);
  assert.equal(OVERDUE.settings.errorWorkflow, ERRORS.id);
});

test("every HTTP and email node retries on failure", () => {
  for (const wf of ALL) {
    for (const n of wf.nodes) {
      if (n.type === "n8n-nodes-base.httpRequest" || n.type === "n8n-nodes-base.emailSend") {
        assert.equal(n.retryOnFail, true, `${wf.name}: ${n.name} should retry`);
      }
    }
  }
});

test("no secrets in the exported workflows: only $env references and credential names", () => {
  for (const wf of ALL) {
    const text = JSON.stringify(wf);
    assert.doesNotMatch(text, /test-secret|sk_(live|test)_|pk_(live|test)_|whsec_/);
    assert.doesNotMatch(text, /"(password|secret|apiKey|token)"\s*:/i);
    assert.doesNotMatch(text, /[0-9a-f]{32,}/, `${wf.name}: long hex string looks like a key`);
    for (const n of wf.nodes) {
      for (const cred of Object.values(n.credentials ?? {})) {
        assert.deepEqual(Object.keys(cred).sort(), ["id", "name"]);
      }
    }
  }
  // The signing workflows read their secrets from the environment.
  for (const wf of [REQUEST, OVERDUE]) {
    const text = JSON.stringify(wf);
    assert.match(text, /\$env\.LENDLOOP_OUTBOUND_SECRET/);
    assert.match(text, /\$env\.LENDLOOP_INBOUND_SECRET/);
  }
});
