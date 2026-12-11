import { readFile } from "node:fs/promises";
import { claudeDropStats } from "./parse/claude.js";
import {
  describeNoLogs,
  emptyOrCorruptMessage,
  locateLogFiles,
  ScanError,
  selectParser,
  unreadableMessage,
} from "./scan.js";
import type { AgentId } from "./types.js";
import { asRecord, asString } from "./util.js";

const TYPE_TOKEN = /^[A-Za-z][A-Za-z0-9_-]{0,48}$/;
const QUALIFIED_PARENTS = new Set(["response_item", "event_msg"]);

export interface SelfCheckOptions {
  paths: string[];
  home: string;
  env: NodeJS.ProcessEnv;
  agent: "auto" | AgentId;
}

export interface SelfCheckReport {
  files: {
    scanned: number;
    skipped: number;
    unreadable: number;
    directoriesMissing: number;
    byParser: Record<AgentId, number>;
  };
  recordsByType: Record<string, number>;
  dropped: {
    branchRecords: number;
    sidechainRecords: number;
  };
  sidechainRecords: number;
  forkedSessions: number;
  parseErrors: number;
}

/**
 * Record type key safe to print. Free-form strings stay out of the report.
 * Codex `response_item` and `event_msg` lines include a short `payload.type`.
 */
export function recordTypeKey(record: Record<string, unknown>): string {
  const raw = asString(record.type);
  const primary = raw !== null && TYPE_TOKEN.test(raw) ? raw : "unrecognized";
  if (!QUALIFIED_PARENTS.has(primary)) return primary;
  const payload = asRecord(record.payload);
  const sub = payload ? asString(payload.type) : null;
  if (sub !== null && TYPE_TOKEN.test(sub)) return `${primary}/${sub}`;
  return primary;
}

export function renderSelfCheck(report: SelfCheckReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export async function selfCheckLogs(options: SelfCheckOptions): Promise<SelfCheckReport> {
  const located = await locateLogFiles(options.paths, options.home, options.env);
  if (located.files.length === 0) {
    throw new ScanError(
      await describeNoLogs(options.paths, options.home, options.env, located.looked),
    );
  }

  const byParser: Record<AgentId, number> = { claude: 0, codex: 0 };
  const typeCounts = new Map<string, number>();
  let scanned = 0;
  let unreadable = 0;
  let emptyFiles = 0;
  let corruptFiles = 0;
  let parseErrors = 0;
  let branchRecords = 0;
  let sidechainRecordsDropped = 0;
  let sidechainRecords = 0;
  let forkedSessions = 0;

  for (const file of located.files) {
    let content: string;
    try {
      content = await readFile(file, "utf8");
    } catch {
      unreadable += 1;
      continue;
    }
    scanned += 1;
    const parser = selectParser(content, file, options.agent);
    byParser[parser] += 1;
    const census = censusContent(content);
    if (census.jsonObjects === 0) {
      if (content.replace(/^\uFEFF/, "").trim() === "") emptyFiles += 1;
      else corruptFiles += 1;
    }
    parseErrors += census.parseErrors;
    sidechainRecords += census.sidechainRecords;
    forkedSessions += census.forkedSessions;
    for (const [key, count] of census.recordsByType) {
      typeCounts.set(key, (typeCounts.get(key) ?? 0) + count);
    }
    if (parser === "claude") {
      const dropped = claudeDropStats(content);
      branchRecords += dropped.branchRecordsDropped;
      sidechainRecordsDropped += dropped.sidechainRecordsDropped;
    }
  }

  if (scanned === 0) throw new ScanError(unreadableMessage(unreadable));
  const jsonObjects = [...typeCounts.values()].reduce((sum, count) => sum + count, 0);
  if (jsonObjects === 0) {
    throw new ScanError(
      emptyOrCorruptMessage({
        files: scanned,
        emptyFiles,
        corruptFiles,
        badLines: parseErrors,
        path: located.files.length === 1 ? (located.files[0] ?? null) : null,
      }),
    );
  }

  return {
    files: {
      scanned,
      skipped: located.skipped.length,
      unreadable,
      directoriesMissing: located.missing.length,
      byParser,
    },
    recordsByType: sortedCounts(typeCounts),
    dropped: {
      branchRecords,
      sidechainRecords: sidechainRecordsDropped,
    },
    sidechainRecords,
    forkedSessions,
    parseErrors,
  };
}

function censusContent(content: string): {
  recordsByType: Map<string, number>;
  parseErrors: number;
  sidechainRecords: number;
  forkedSessions: number;
  jsonObjects: number;
} {
  const recordsByType = new Map<string, number>();
  let parseErrors = 0;
  let sidechainRecords = 0;
  let forkedSessions = 0;
  let jsonObjects = 0;
  for (const raw of content.split(/\n/)) {
    const line = raw.replace(/^\uFEFF/, "").trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      parseErrors += 1;
      continue;
    }
    const record = asRecord(parsed);
    if (!record) {
      parseErrors += 1;
      continue;
    }
    jsonObjects += 1;
    const key = recordTypeKey(record);
    recordsByType.set(key, (recordsByType.get(key) ?? 0) + 1);
    if (record.isSidechain === true) sidechainRecords += 1;
    if (isForkedSession(record)) forkedSessions += 1;
  }
  return { recordsByType, parseErrors, sidechainRecords, forkedSessions, jsonObjects };
}

function isForkedSession(record: Record<string, unknown>): boolean {
  if (asString(record.type) !== "session_meta") return false;
  const payload = asRecord(record.payload) ?? record;
  const fork = asString(payload.forked_from_id);
  return fork !== null && fork.trim() !== "";
}

function sortedCounts(counts: Map<string, number>): Record<string, number> {
  const keys = [...counts.keys()].sort();
  const out: Record<string, number> = {};
  for (const key of keys) out[key] = counts.get(key) ?? 0;
  return out;
}
