import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const message = messageFor(process.versions.node, pkg.engines?.node ?? "");
if (message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

export function messageFor(nodeVersion, enginesSpec) {
  const min = parseMin(enginesSpec);
  const actual = parseVersion(nodeVersion);
  if (!min || !actual) {
    return `tic-score could not read its Node.js requirement (${enginesSpec || "missing"}). This is Node.js ${displayVersion(nodeVersion)}.`;
  }
  if (!isOlder(actual, min)) return null;
  const need = `${min[0]}.${min[1]}.${min[2]}`;
  return [
    `tic-score needs Node.js ${need} or newer. This is Node.js ${displayVersion(nodeVersion)}.`,
    "npm test runs TypeScript with --experimental-strip-types, which this Node.js does not provide.",
    `Install Node.js ${need} or newer and run this again.`,
  ].join("\n");
}

function parseMin(spec) {
  const match = /^>=(\d+)\.(\d+)\.(\d+)$/.exec(String(spec).trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function parseVersion(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version).trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isOlder(actual, min) {
  for (let i = 0; i < 3; i += 1) {
    if (actual[i] !== min[i]) return actual[i] < min[i];
  }
  return false;
}

function displayVersion(version) {
  const trimmed = String(version).trim();
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
}
