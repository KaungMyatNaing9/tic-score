import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);

test("a packed tarball runs the tic-score bin without a registry", async () => {
  const pack = await exec("npm", ["pack", "--ignore-scripts", "--json"], { cwd: process.cwd() });
  const packed = JSON.parse(pack.stdout) as { filename: string }[];
  const tarball = path.resolve(packed[0]?.filename ?? "");
  assert.match(tarball, /tic-score-0\.1\.0\.tgz$/);

  // `npm ci` stores the tarball, not the registry document `npm install --offline`
  // needs in order to pick @resvg/resvg-js and its platform package. Fetch that
  // dependency once, then install and run the packed CLI with the registry closed.
  const resvg = JSON.parse(
    await readFile(path.join("node_modules", "@resvg", "resvg-js", "package.json"), "utf8"),
  ) as { version: string };
  const seed = await mkdtemp(path.join(tmpdir(), "tic-seed-"));
  await exec(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--prefix",
      seed,
      `@resvg/resvg-js@${resvg.version}`,
    ],
    { cwd: process.cwd() },
  );

  const dir = await mkdtemp(path.join(tmpdir(), "tic-pack-"));
  await exec("npm", ["init", "-y"], { cwd: dir });
  await exec(
    "npm",
    ["install", "--offline", "--no-audit", "--no-fund", "--ignore-scripts", tarball],
    { cwd: dir },
  );
  const version = await exec("npx", ["--offline", "--no-install", "tic-score", "--version"], {
    cwd: dir,
  });
  assert.equal(version.stdout.trim(), "0.1.0");

  const scan = await exec(
    "npx",
    [
      "--offline",
      "--no-install",
      "tic-score",
      "--path",
      path.resolve("fixtures"),
      "--no-export",
      "--json",
    ],
    { cwd: dir },
  );
  const report = JSON.parse(scan.stdout) as { score: { value: number }; headline: string };
  assert.equal(report.score.value, 63);
  assert.match(report.headline, /load-bearing/);
  const listing = await readFile(path.join(dir, "package.json"), "utf8");
  assert.match(listing, /tic-score/);

  const prefix = await mkdtemp(path.join(tmpdir(), "tic-global-"));
  await exec(
    "npm",
    [
      "install",
      "-g",
      "--prefix",
      prefix,
      "--offline",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      tarball,
    ],
    { cwd: dir },
  );
  const installedRoot = path.join(prefix, "lib", "node_modules", "tic-score");
  const installed = JSON.parse(
    await readFile(path.join(installedRoot, "package.json"), "utf8"),
  ) as {
    bin: { "tic-score": string };
    files: string[];
    engines: { node: string };
  };
  assert.deepEqual(installed.bin, { "tic-score": "./dist/cli.js" });
  assert.deepEqual(installed.files, [
    "dist",
    "README.md",
    "LICENSE",
    "ROADMAP.md",
    "docs/LOG_FORMATS.md",
  ]);
  assert.equal(installed.engines.node, ">=22.6.0");
  const cli = await readFile(path.join(installedRoot, "dist", "cli.js"), "utf8");
  assert.equal(cli.startsWith("#!/usr/bin/env node\n"), true);
  const bin = path.join(prefix, "bin", "tic-score");
  const globalVersion = await exec(bin, ["--version"]);
  assert.equal(globalVersion.stdout.trim(), "0.1.0");
  const globalScan = await exec(bin, [
    "--path",
    path.resolve("fixtures/claude/rewind.jsonl"),
    "--no-export",
    "--json",
  ]);
  const rewound = JSON.parse(globalScan.stdout) as {
    assistantWords: number;
    score: { value: number };
  };
  assert.equal(rewound.assistantWords, 10);
  assert.equal(rewound.score.value, 0);
});
