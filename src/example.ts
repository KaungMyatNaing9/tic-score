#!/usr/bin/env node
import { realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SCORE_DIVISOR } from "./formula.js";
import { enginesSpecFromPackage, messageFor, packageJsonUrl } from "./node-version.js";
import { scanLogs } from "./scan.js";
import { round2 } from "./util.js";

const FIXTURE =
  "fixtures/codex/sessions/2026/02/02/rollout-2026-02-02T10-00-00-cccccccc-cccc-4ccc-8ccc-cccccccccccc_dddddddd-dddd-4ddd-8ddd-dddddddddddd.jsonl";

function num(value: number): string {
  const rounded = round2(value);
  if (Object.is(rounded, -0)) return "0";
  return String(rounded);
}

/** Worked score for one Codex fixture. Every figure comes from that scan. */
export async function renderWorkedExample(root = process.cwd()): Promise<string> {
  const report = await scanLogs({
    paths: [path.join(root, FIXTURE)],
    home: path.join(root, "missing-home"),
    env: {},
    agent: "auto",
    compare: null,
    top: 20,
    redact: true,
  });
  const lines = [`fixture: ${FIXTURE}`, `assistant words: ${report.assistantWords}`];
  for (const tic of report.curated) {
    if (tic.count <= 0) continue;
    const hits = tic.count === 1 ? "1 hit" : `${tic.count} hits`;
    lines.push(
      `${tic.label}: ${hits}, ${num(tic.ratePerThousand)} per 1,000 words, weight ${num(tic.weight)}`,
    );
  }
  lines.push(`curated: ${num(report.score.curatedComponent)}`);
  lines.push(`discovered: ${num(report.score.discoveredComponent)}`);
  lines.push(`C: ${num(report.score.combined)}`);
  lines.push(
    `score = round(100 × (1 − e^(−${num(report.score.combined)} / ${SCORE_DIVISOR}))) = ${report.score.value}`,
  );
  lines.push(`band: ${report.score.band}`);
  return `${lines.join("\n")}\n`;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return import.meta.url === pathToFileURL(entry).href;
  }
}

if (invokedDirectly()) {
  const tooOld = messageFor(process.versions.node, enginesSpecFromPackage(packageJsonUrl()));
  if (tooOld) {
    process.stderr.write(`${tooOld}\n`);
    process.exitCode = 1;
  } else {
    renderWorkedExample()
      .then((text) => {
        process.stdout.write(text);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Could not explain the score.";
        process.stderr.write(`${message}\n`);
        process.exitCode = 1;
      });
  }
}
