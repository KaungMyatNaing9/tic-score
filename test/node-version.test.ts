import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { promisify } from "node:util";
import { messageFor } from "../dist/node-version.js";

const exec = promisify(execFile);

test("the CLI and the pre-test script agree on the engines range", async () => {
  const pkg = JSON.parse(await readFile("package.json", "utf8")) as { engines: { node: string } };
  const spec = pkg.engines.node;
  assert.equal(spec, ">=22.6.0");
  const probe = await exec("node", [
    "--input-type=module",
    "-e",
    `import { messageFor } from "./scripts/check-node.mjs";
     const versions = ["v20.20.2","20.20.2","v22.5.1","22.5.1","v22.6.0","22.6.0","v22.24.0","v24.0.0"];
     for (const version of versions) console.log(JSON.stringify({ version, message: messageFor(version, ${JSON.stringify(spec)}) }));`,
  ]);
  const rows = probe.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { version: string; message: string | null });
  for (const row of rows) {
    assert.equal(row.message, messageFor(row.version, spec), row.version);
  }
  assert.match(messageFor("v20.20.2", spec) ?? "", /needs Node\.js 22\.6\.0/);
  assert.match(messageFor("v20.20.2", spec) ?? "", /v20\.20\.2/);
  assert.match(messageFor("v22.5.1", spec) ?? "", /v22\.5\.1/);
  assert.equal(messageFor("v22.6.0", spec), null);
  assert.equal(messageFor("v22.6.1", spec), null);
  const current = await exec("node", ["scripts/check-node.mjs"]);
  assert.equal(current.stderr, "");
});
