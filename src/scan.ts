import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { analyze } from "./analyze.js";
import { acceptsFile, agentHomes, defaultRoots, findLogFiles, type LogRoot } from "./discover.js";
import { type ParseResult, parseClaude } from "./parse/claude.js";
import { parseCodex } from "./parse/codex.js";
import { detectFormat } from "./parse/detect.js";
import type { AgentId, Piece, Report, WarningItem } from "./types.js";
import { parseCutoff } from "./util.js";

export interface ScanOptions {
  paths: string[];
  home: string;
  env: NodeJS.ProcessEnv;
  agent: "auto" | AgentId;
  compare: string | null;
  top: number;
  redact: boolean;
}

export class ScanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScanError";
  }
}

export interface NoLogsInfo {
  looked: readonly string[];
  customPath: boolean;
  claudeHome: string;
  codexHome: string;
  claudeExists: boolean;
  codexExists: boolean;
}

export function noLogsMessage(info: NoLogsInfo): string {
  const where = info.looked.join(", ");
  if (info.customPath) {
    return `No session logs found in ${where}. A log is a .jsonl file with one JSON object per line.`;
  }
  const readFrom = `tic-score reads ${info.claudeHome}/projects and ${info.codexHome}/sessions plus ${info.codexHome}/archived_sessions.`;
  const passPath = "Pass --path with a directory of .jsonl files.";
  if (!info.claudeExists && !info.codexExists) {
    return [
      "No Claude Code or Codex folder on this machine.",
      `${info.claudeHome} does not exist.`,
      `${info.codexHome} does not exist.`,
      readFrom,
      passPath,
    ].join("\n");
  }
  if (!info.claudeExists) {
    return [
      `${info.claudeHome} does not exist.`,
      `No session logs found in ${info.codexHome}. Looked in ${where}.`,
      passPath,
    ].join("\n");
  }
  if (!info.codexExists) {
    return [
      `${info.codexHome} does not exist.`,
      `No session logs found in ${info.claudeHome}. Looked in ${where}.`,
      passPath,
    ].join("\n");
  }
  return [
    `No session logs found. Looked in ${where}.`,
    `${info.claudeHome} and ${info.codexHome} exist, and they have no transcripts.`,
    passPath,
  ].join("\n");
}

export function unreadableMessage(count: number): string {
  const noun = count === 1 ? "log file" : "log files";
  return `Could not read ${count} ${noun}. tic-score did not score them.`;
}

export function emptyOrCorruptMessage(info: {
  files: number;
  emptyFiles: number;
  corruptFiles: number;
  badLines: number;
  path: string | null;
}): string {
  if (info.files === 1 && info.path && info.emptyFiles === 1 && info.corruptFiles === 0) {
    return `This log is empty (${info.path}). A session log is JSONL: one JSON object per line. tic-score did not score it.`;
  }
  if (info.files === 1 && info.path && info.corruptFiles === 1) {
    const lines =
      info.badLines === 1
        ? "1 line could not be parsed"
        : `${info.badLines} lines could not be parsed`;
    return `This log has no JSON objects (${info.path}). ${lines}. tic-score did not score it.`;
  }
  return `No JSON objects in ${info.files} logs (${info.emptyFiles} empty, ${info.corruptFiles} not JSON, ${info.badLines} bad lines). tic-score did not score them.`;
}

export async function describeNoLogs(
  paths: readonly string[],
  home: string,
  env: NodeJS.ProcessEnv,
  looked: readonly string[],
): Promise<string> {
  const homes = agentHomes(home, env);
  return noLogsMessage({
    looked,
    customPath: paths.length > 0,
    claudeHome: homes.claude,
    codexHome: homes.codex,
    claudeExists: paths.length > 0 ? false : await directoryExists(homes.claude),
    codexExists: paths.length > 0 ? false : await directoryExists(homes.codex),
  });
}

async function directoryExists(dir: string): Promise<boolean> {
  try {
    const info = await stat(dir);
    return info.isDirectory();
  } catch {
    return false;
  }
}

export async function scanLogs(options: ScanOptions): Promise<Report> {
  const cutoff = options.compare ? parseCutoff(options.compare) : null;
  if (options.compare && cutoff === null) {
    throw new ScanError(`Could not parse --compare date "${options.compare}". Use YYYY-MM-DD.`);
  }

  const located = await locateLogFiles(options.paths, options.home, options.env);
  if (located.files.length === 0) {
    throw new ScanError(
      await describeNoLogs(options.paths, options.home, options.env, located.looked),
    );
  }

  const pieces: Piece[] = [];
  const warnings: WarningItem[] = [];
  const files: string[] = [];
  let malformedLines = 0;
  let sessions = 0;
  let emptyFiles = 0;
  let corruptFiles = 0;
  let jsonRecords = 0;
  const agents: Record<AgentId, number> = { claude: 0, codex: 0 };

  for (const file of located.files) {
    let content: string;
    try {
      content = await readFile(file, "utf8");
    } catch {
      warnings.push({ message: "unreadable file", file });
      continue;
    }
    files.push(file);
    const detected = options.agent === "auto" ? detectFormat(content) : options.agent;
    const sessionId = path.basename(file);
    const parsed = parseFile(content, sessionId, detected);
    malformedLines += parsed.result.malformed;
    const objects = countJsonObjects(content);
    jsonRecords += objects;
    if (objects === 0) {
      if (content.replace(/^\uFEFF/, "").trim() === "") emptyFiles += 1;
      else corruptFiles += 1;
    }
    const usable = parsed.result.records > 0 || parsed.result.pieces.length > 0;
    if (parsed.result.malformed > 0) {
      warnings.push({
        message: `skipped ${parsed.result.malformed} malformed line${parsed.result.malformed === 1 ? "" : "s"}`,
        file,
      });
    }
    if (usable) {
      sessions += 1;
      agents[parsed.agent] += 1;
    }
    pieces.push(...parsed.result.pieces);
  }

  if (files.length === 0) {
    throw new ScanError(unreadableMessage(located.files.length));
  }
  if (jsonRecords === 0) {
    throw new ScanError(
      emptyOrCorruptMessage({
        files: files.length,
        emptyFiles,
        corruptFiles,
        badLines: malformedLines,
        path: files.length === 1 ? (files[0] ?? null) : null,
      }),
    );
  }

  const analysis = analyze(pieces, {
    compareCutoff: cutoff,
    top: options.top,
    sessions,
  });

  return {
    ...analysis,
    sessions,
    filesScanned: files.length,
    malformedLines,
    skippedFiles: located.skipped.length,
    agents,
    warnings: options.redact
      ? summarizeWarnings(warnings, malformedLines, located.skipped.length)
      : [
          ...warnings,
          ...(located.skipped.length > 0
            ? [
                {
                  message: `skipped ${located.skipped.length} index or prompt-suggestion file${located.skipped.length === 1 ? "" : "s"}`,
                },
              ]
            : []),
        ],
    files: options.redact ? [] : files,
  };
}

function countJsonObjects(content: string): number {
  let count = 0;
  for (const raw of content.split(/\n/)) {
    const line = raw.replace(/^\uFEFF/, "").trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) count += 1;
    } catch {
      // The parser reports this line as malformed.
    }
  }
  return count;
}

function summarizeWarnings(
  warnings: WarningItem[],
  malformedLines: number,
  skipped: number,
): WarningItem[] {
  const summary: WarningItem[] = [];
  if (malformedLines > 0) {
    summary.push({
      message: `skipped ${malformedLines} malformed line${malformedLines === 1 ? "" : "s"}`,
    });
  }
  if (skipped > 0) {
    summary.push({
      message: `skipped ${skipped} index or prompt-suggestion file${skipped === 1 ? "" : "s"}`,
    });
  }
  const unreadable = warnings.filter((warning) => warning.message === "unreadable file").length;
  if (unreadable > 0) {
    summary.push({
      message: `skipped ${unreadable} unreadable file${unreadable === 1 ? "" : "s"}`,
    });
  }
  return summary;
}

export async function locateLogFiles(
  paths: readonly string[],
  home: string,
  env: NodeJS.ProcessEnv,
): Promise<{ files: string[]; skipped: string[]; looked: string[]; missing: string[] }> {
  if (paths.length === 0) {
    const roots = defaultRoots(home, env);
    const found = await findLogFiles(roots);
    return {
      files: found.files,
      skipped: found.skipped,
      looked: roots.map((root) => root.dir),
      missing: found.missing,
    };
  }

  const files: string[] = [];
  const skipped: string[] = [];
  const looked: string[] = [];
  const directories: LogRoot[] = [];
  let missing: string[] = [];

  for (const input of paths) {
    const resolved = path.resolve(input);
    looked.push(resolved);
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(resolved);
    } catch {
      throw new ScanError(`Path not found: ${input}`);
    }
    if (info.isFile()) {
      if (acceptsFile(resolved, "custom")) files.push(resolved);
      else skipped.push(resolved);
      continue;
    }
    if (!info.isDirectory()) {
      throw new ScanError(`Path is not a file or directory: ${input}`);
    }
    directories.push({ dir: resolved, kind: "custom" });
  }

  if (directories.length > 0) {
    const found = await findLogFiles(directories);
    files.push(...found.files);
    skipped.push(...found.skipped);
    missing = found.missing;
  }
  files.sort();
  return { files, skipped, looked, missing };
}

/** Parser a scan would use. Unknown files are tried with both, matching `scanLogs`. */
export function selectParser(content: string, sessionId: string, agent: "auto" | AgentId): AgentId {
  if (agent !== "auto") return agent;
  const detected = detectFormat(content);
  if (detected === "claude" || detected === "codex") return detected;
  return parseFile(content, sessionId, "unknown").agent;
}

function parseFile(
  content: string,
  sessionId: string,
  format: "claude" | "codex" | "unknown",
): { result: ParseResult; agent: AgentId } {
  if (format === "codex") return { result: parseCodex(content, sessionId), agent: "codex" };
  if (format === "claude") return { result: parseClaude(content, sessionId), agent: "claude" };
  const claude = parseClaude(content, sessionId);
  const codex = parseCodex(content, sessionId);
  if (codex.pieces.length > claude.pieces.length) return { result: codex, agent: "codex" };
  if (claude.pieces.length > 0 || claude.records >= codex.records) {
    return { result: claude, agent: "claude" };
  }
  return { result: codex, agent: "codex" };
}
