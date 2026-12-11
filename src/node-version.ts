import { readFileSync } from "node:fs";

type Triple = [number, number, number];

/** Null when this Node.js satisfies the engines spec. */
export function messageFor(nodeVersion: string, enginesSpec: string): string | null {
  const min = parseMin(enginesSpec);
  const actual = parseVersion(nodeVersion);
  if (!min || !actual) {
    return `tic-score could not read its Node.js requirement (${enginesSpec || "missing"}). This is Node.js ${displayVersion(nodeVersion)}.`;
  }
  if (!isOlder(actual, min)) return null;
  const need = formatTriple(min);
  return [
    `tic-score needs Node.js ${need} or newer. This is Node.js ${displayVersion(nodeVersion)}.`,
    "npm test runs TypeScript with --experimental-strip-types, which this Node.js does not provide.",
    `Install Node.js ${need} or newer and run this again.`,
  ].join("\n");
}

export function enginesSpecFromPackage(packageJsonUrl: URL): string {
  const pkg = JSON.parse(readFileSync(packageJsonUrl, "utf8")) as { engines?: { node?: string } };
  return pkg.engines?.node ?? "";
}

export function packageJsonUrl(): URL {
  return new URL("../package.json", import.meta.url);
}

function parseMin(spec: string): Triple | null {
  const match = /^>=(\d+)\.(\d+)\.(\d+)$/.exec(spec.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function parseVersion(version: string): Triple | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isOlder(actual: Triple, min: Triple): boolean {
  for (let i = 0; i < 3; i += 1) {
    const left = actual[i] ?? 0;
    const right = min[i] ?? 0;
    if (left !== right) return left < right;
  }
  return false;
}

function formatTriple(value: Triple): string {
  return `${value[0]}.${value[1]}.${value[2]}`;
}

function displayVersion(version: string): string {
  const trimmed = version.trim();
  if (trimmed.startsWith("v")) return trimmed;
  return `v${trimmed}`;
}
