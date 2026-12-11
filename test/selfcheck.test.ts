import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { run } from "../dist/cli.js";
import { findLogFiles } from "../dist/discover.js";
import { recordTypeKey } from "../dist/selfcheck.js";

const CANARIES = [
  "CANARY_USER_SECRET_q7",
  "CANARY_TOOL_OUTPUT_q7",
  "CANARY_TOOL_INPUT_q7",
  "CANARY_CODEBLOCK_q7",
  "CANARY_FILEQUOTE_q7",
  "CANARY_THINKING_q7",
  "CANARY_DEV_q7",
  "CANARY_REASONING_q7",
  "CANARY_PROSE_q7",
  "promptsuggestiononlyphrase",
  "tapestry of excuses",
  "quark latch",
  "load-bearing",
  "synthetic-widget",
  "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ".jsonl",
];

const TYPE_TOKEN = /^[A-Za-z][A-Za-z0-9_-]{0,48}$/;
const TYPE_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,48}(?:\/[A-Za-z][A-Za-z0-9_-]{0,48})?$/;

function capture(cwd: string, home: string) {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout: {
        write(chunk: string) {
          stdout += chunk;
        },
      },
      stderr: {
        write(chunk: string) {
          stderr += chunk;
        },
      },
      cwd,
      env: {} as NodeJS.ProcessEnv,
      home,
      isTTY: false,
    },
    out: () => stdout,
    err: () => stderr,
  };
}

interface SelfCheckJson {
  files: {
    scanned: number;
    skipped: number;
    unreadable: number;
    directoriesMissing: number;
    byParser: { claude: number; codex: number };
  };
  recordsByType: Record<string, number>;
  dropped: { branchRecords: number; sidechainRecords: number };
  sidechainRecords: number;
  forkedSessions: number;
  parseErrors: number;
}

function assertCountsOnly(report: SelfCheckJson) {
  const walk = (value: unknown): void => {
    if (typeof value === "number") {
      assert.equal(Number.isInteger(value) && value >= 0, true);
      return;
    }
    assert.equal(value !== null && typeof value === "object" && !Array.isArray(value), true);
    for (const child of Object.values(value as Record<string, unknown>)) walk(child);
  };
  walk(report);
  for (const key of Object.keys(report.recordsByType)) assert.match(key, TYPE_KEY);
}

test("record type keys keep short tokens and drop free-form text", () => {
  assert.equal(recordTypeKey({ type: "assistant" }), "assistant");
  assert.equal(
    recordTypeKey({ type: "response_item", payload: { type: "function_call" } }),
    "response_item/function_call",
  );
  assert.equal(
    recordTypeKey({ type: "event_msg", payload: { type: "agent_message" } }),
    "event_msg/agent_message",
  );
  const leaked = "this is transcript text that must not leak";
  assert.equal(recordTypeKey({ type: leaked }), "unrecognized");
  assert.equal(
    recordTypeKey({ type: "response_item", payload: { type: "hello this is private" } }),
    "response_item",
  );
  const printed = recordTypeKey({ type: leaked });
  assert.equal(printed.includes("transcript"), false);
});

test("--self-check on fixtures prints parse stats and no log text", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "tic-self-"));
  const home = await mkdtemp(path.join(tmpdir(), "tic-home-"));
  const cap = capture(cwd, home);
  const code = await run(
    ["--self-check", "--path", "fixtures", "--no-export", "--no-redact"],
    cap.io,
  );
  assert.equal(code, 0);
  assert.equal(cap.err(), "");
  const report = JSON.parse(cap.out()) as SelfCheckJson;
  assertCountsOnly(report);
  assert.equal(report.files.scanned, 14);
  assert.equal(report.files.skipped, 2);
  assert.equal(report.files.unreadable, 0);
  assert.equal(report.files.directoriesMissing, 0);
  assert.deepEqual(report.files.byParser, { claude: 8, codex: 6 });
  assert.equal(report.dropped.branchRecords, 1);
  assert.equal(report.dropped.sidechainRecords, 0);
  assert.equal(report.sidechainRecords, 1);
  assert.equal(report.forkedSessions, 0);
  assert.equal(report.parseErrors, 5);
  assert.equal((report.recordsByType.assistant ?? 0) > 0, true);
  assert.equal((report.recordsByType["response_item/message"] ?? 0) > 0, true);
  const blob = cap.out();
  for (const canary of CANARIES) assert.equal(blob.includes(canary), false, canary);
  const written = await readdir(cwd);
  assert.deepEqual(written, []);
});

test("--self-check counts a dropped sidechain and hides its text", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "tic-self-"));
  const home = await mkdtemp(path.join(tmpdir(), "tic-home-"));
  const secret = "SECRET_SIDECHAIN_TEXT_9f3c";
  const forkId = "fork-parent-9f3c2a-should-not-print";
  const log = path.join(cwd, "session.jsonl");
  await writeFile(
    log,
    [
      JSON.stringify({
        type: "user",
        uuid: "a",
        parentUuid: null,
        timestamp: "2026-01-01T00:00:00.000Z",
        message: { role: "user", content: "hi" },
      }),
      JSON.stringify({
        type: "assistant",
        uuid: "b",
        parentUuid: "a",
        timestamp: "2026-01-02T00:00:00.000Z",
        isSidechain: true,
        message: { role: "assistant", content: [{ type: "text", text: secret }] },
      }),
      JSON.stringify({
        type: "assistant",
        uuid: "c",
        parentUuid: "a",
        timestamp: "2026-01-03T00:00:00.000Z",
        message: { role: "assistant", content: [{ type: "text", text: "active leaf" }] },
      }),
      "",
    ].join("\n"),
  );
  const cap = capture(cwd, home);
  const code = await run(["--self-check", "--path", log, "--no-redact"], cap.io);
  assert.equal(code, 0);
  const report = JSON.parse(cap.out()) as SelfCheckJson;
  assert.equal(report.files.scanned, 1);
  assert.equal(report.dropped.branchRecords, 1);
  assert.equal(report.dropped.sidechainRecords, 1);
  assert.equal(report.sidechainRecords, 1);
  assert.equal(report.parseErrors, 0);
  assert.equal(cap.out().includes(secret), false);
  assert.equal(cap.out().includes("active leaf"), false);
  assert.equal(cap.out().includes("session.jsonl"), false);

  const fork = path.join(cwd, "fork.jsonl");
  await writeFile(
    fork,
    `${JSON.stringify({
      type: "session_meta",
      payload: { id: "child", forked_from_id: forkId },
    })}\n${JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "FORK_PROSE_SHOULD_NOT_APPEAR" }],
      },
    })}\n`,
  );
  const forkCap = capture(cwd, home);
  assert.equal(await run(["--self-check", "--path", fork], forkCap.io), 0);
  const forked = JSON.parse(forkCap.out()) as SelfCheckJson;
  assert.equal(forked.forkedSessions, 1);
  assert.equal(forked.dropped.branchRecords, 0);
  assert.equal(forked.recordsByType["response_item/message"], 1);
  assert.equal(forkCap.out().includes(forkId), false);
  assert.equal(forkCap.out().includes("FORK_PROSE_SHOULD_NOT_APPEAR"), false);
});

test("--self-check with --agent codex does not apply Claude branch drops", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "tic-self-"));
  const home = await mkdtemp(path.join(tmpdir(), "tic-home-"));
  const cap = capture(cwd, home);
  const code = await run(
    ["--self-check", "--agent", "codex", "--path", "fixtures/claude/rewind.jsonl"],
    cap.io,
  );
  assert.equal(code, 0);
  const report = JSON.parse(cap.out()) as SelfCheckJson;
  assert.equal(report.dropped.branchRecords, 0);
  assert.equal(report.files.byParser.codex, 1);
  assert.equal(cap.out().includes("tapestry"), false);
});

test("self-check help is documented and missing logs exit 1", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "tic-self-"));
  const home = await mkdtemp(path.join(tmpdir(), "tic-home-"));
  const help = capture(cwd, home);
  assert.equal(await run(["--help"], help.io), 0);
  assert.match(help.out(), /--self-check/);
  assert.match(help.out(), /parse stats/);
  const missing = capture(cwd, home);
  assert.equal(await run(["--self-check", "--path", cwd], missing.io), 1);
  assert.match(missing.err(), /No session logs found/);
  assert.equal(missing.out(), "");
});

test("fixture record types match an independent count of JSON objects", async () => {
  const found = await findLogFiles([{ dir: "fixtures", kind: "custom" }]);
  const independent = new Map<string, number>();
  let errors = 0;
  for (const file of found.files) {
    const text = await readFile(file, "utf8");
    for (const raw of text.split("\n")) {
      const line = raw.replace(/^\uFEFF/, "").trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line) as unknown;
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          errors += 1;
          continue;
        }
        const type = (parsed as { type?: unknown }).type;
        const primary = typeof type === "string" && TYPE_TOKEN.test(type) ? type : "unrecognized";
        independent.set(primary, (independent.get(primary) ?? 0) + 1);
      } catch {
        errors += 1;
      }
    }
  }
  const cwd = await mkdtemp(path.join(tmpdir(), "tic-self-"));
  const home = await mkdtemp(path.join(tmpdir(), "tic-home-"));
  const cap = capture(cwd, home);
  assert.equal(await run(["--self-check", "--path", "fixtures"], cap.io), 0);
  const report = JSON.parse(cap.out()) as SelfCheckJson;
  assert.equal(report.parseErrors, errors);
  for (const [type, count] of independent) {
    let summed = 0;
    for (const [key, value] of Object.entries(report.recordsByType)) {
      if (key === type || key.startsWith(`${type}/`)) summed += value;
    }
    assert.equal(summed, count, type);
  }
});
