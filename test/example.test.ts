import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { promisify } from "node:util";
import { renderWorkedExample } from "../dist/example.js";

const exec = promisify(execFile);

test("the README worked example is the output of npm run explain", async () => {
  const printed = await exec("node", ["dist/example.js"], { cwd: process.cwd() });
  assert.equal(printed.stderr, "");
  assert.equal(printed.stdout, await renderWorkedExample());
  const readme = await readFile("README.md", "utf8");
  const fence = readme.match(/```\n(fixture: [\s\S]*?)```/);
  assert.ok(fence);
  assert.equal(fence[1], printed.stdout);
  assert.match(readme, /## What the score means/);
});
