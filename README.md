# tic-score

A local command that reads your coding agent's session logs, counts verbal tics, and prints a shareable score card. It also writes a snippet you can drop into `CLAUDE.md`, `AGENTS.md`, or a Claude Code skill so the agent stops using the phrases it actually overuses.

Nothing is uploaded. The package is MIT-licensed and **not published to npm**. Owner: [Kaung](https://github.com/KaungMyatNaing9).

```bash
npm install
node dist/cli.js --path fixtures --no-export
node dist/cli.js --self-check --path fixtures
```

Node.js 22.6.0 or newer. `engines` is `>=22.6.0`. An older Node.js fails `npm install`, `npm test`, and the CLI, and the message names the version it found and the version it needs. `npm test` runs the TypeScript tests with `--experimental-strip-types`, which Node.js added in 22.6.0. Node.js 20 and Node.js 22.5 do not have that flag.

`npm install` builds `dist/`. The first command scores the synthetic fixtures. The second prints parse stats for those same files. `--path` replaces the home directories. It does not add to them.

On your own machine:

```bash
node dist/cli.js
node dist/cli.js --self-check
```

That scans Claude Code logs under `${CLAUDE_CONFIG_DIR:-~/.claude}/projects` and Codex CLI rollouts under `${CODEX_HOME:-~/.codex}/sessions` plus `archived_sessions`. If `~/.claude` and `~/.codex` are not on the machine, the command names those folders and exits. An empty log, or a log with no JSON objects, exits with an error instead of a score. `--self-check` is the check to run on a live tree. It prints counts only. The fields are below.

`npx tic-score` from the npm registry will not work, because this package has not been published. The verified offline path from a packed tarball is:

```bash
npm pack
npm install --offline ./tic-score-0.1.0.tgz
npx --offline --no-install tic-score --version
```

The same tarball also installs a global `tic-score` command. `bin` is `./dist/cli.js`. `files` are `dist`, this README, the license, the roadmap, and `docs/LOG_FORMATS.md`. `engines` is `>=22.6.0`.

```bash
npm install -g ./tic-score-0.1.0.tgz
tic-score --version
```

## Privacy

`--redact` is on unless you pass `--no-redact`.

- The terminal card, the PNG, and the SVG contain counts and the tic phrases only. They do not contain conversation text, file paths, session ids, or tool output.
- With the default, JSON and warnings are counts only. `--no-redact` adds the scanned log paths to JSON and warnings. It still does not print message text. `--self-check` does not print paths or transcript text either way.
- There is no network client in `src/`. A unit test fails if one is imported.

## What counts

Only assistant prose.

| Dropped | Why |
| --- | --- |
| User messages | Not the agent's voice |
| Tool calls and tool results | Arguments and command output, including files the agent writes through a tool |
| Thinking and reasoning records | Not what the agent said to you |
| Codex developer / instruction messages | Setup, not a reply |
| Fenced code, indented code, unified diffs, numbered file views, and `<file>` style dumps | Quoted file contents and code |
| Claude Code `agent-aprompt_suggestion-*` files, `history.jsonl`, `session_index.jsonl` | Not transcripts |
| Codex `event_msg` copies of a reply | Kept only when no canonical assistant message already says the same thing |
| Abandoned Claude Code rewind branches | The latest leaf's ancestry is the session |

Short inline quotes are still counted. A one-line quotation of a file is not reliably separable from the agent's own sentence.

Rates are **hits per 1,000 assistant words**. A word is a letter-bearing token. `load-bearing` is one word. An em dash is not a word.

## Score

```
rate        = hits / assistant words × 1000
curated     = Σ (rate × weight) for every curated tic that occurred
discovered  = Σ min(rate, 15) × 0.4 for the top 5 phrases found off the list
C           = curated + discovered
score       = round(100 × (1 − e^(−C / 8)))
```

The card shows the largest contributors. The score still counts every curated tic, including ones that did not fit on the card. Discovered phrases are capped so one odd n-gram cannot outvote the catalog.

| Score | Band |
| --- | --- |
| 0–15 | Quiet |
| 16–35 | Noticeable |
| 36–55 | Chatty |
| 56–75 | Tic-forward |
| 76–100 | Catchphrase machine |

## What the score means

The number is a rate. Hits are divided by assistant words, so one tic in a very short log can reach the top band. A longer log with that tic only a few times scores lower. `npm run explain` prints this worked example from one Codex fixture. Every figure in the block is that command's output:

```
fixture: fixtures/codex/sessions/2026/02/02/rollout-2026-02-02T10-00-00-cccccccc-cccc-4ccc-8ccc-cccccccccccc_dddddddd-dddd-4ddd-8ddd-dddddddddddd.jsonl
assistant words: 5
Moreover: 1 hit, 200 per 1,000 words, weight 0.4
curated: 80
discovered: 0
C: 80
score = round(100 × (1 − e^(−80 / 8))) = 100
band: Catchphrase machine
```

Weights live in `src/tics.ts` and are part of the formula. The em dash weight is 0.15 because a dash is punctuation: 20 dashes per 1,000 words adds 3.0 to C. `You're absolutely right` is 1.6. `load-bearing` is 1.5. `Furthermore` is 0.3. Overlapping phrases do not double-count: `Let me know` consumes the span, so it is not also `Let me`.

### Phrases that are not on the list

After the catalog matches are masked, tic-score counts 1–3 word sequences and compares them with Peter Norvig's Google n-gram counts (the top 8,000 alphabetic unigrams and 3,728 case-folded bigrams shipped in `src/baseline/table.ts`). A phrase is reported when it:

- is not only stopwords, and is not entirely programming vocabulary
- is a unigram only if it is hyphenated, missing from the English list, or a long `-ly` adverb
- is a bigram or trigram with at least two content words, and a trigram only if one of those words is rare
- clears a count floor, shows up in enough sessions, and is not concentrated in a single session
- is at least 8× the English baseline rate

With one session, discovery is noisier. A topic phrase can pass. The card marks off-list phrases with `found`.

## Check real logs

The fixtures in this repo are synthetic. On your machine, after `npm install`:

```bash
node dist/cli.js --self-check
```

That reads the same default directories as a normal scan. `--path` replaces them. The command prints one JSON object and does not write a card or a score:

| Field | What it counts |
| --- | --- |
| `files.scanned` | Log files that were read |
| `files.skipped` | Prompt-suggestion files and index files that were not read |
| `files.unreadable` | Files that could not be read |
| `files.directoriesMissing` | Default directories that are not there |
| `files.byParser` | Files handled by the Claude parser and the Codex parser |
| `recordsByType` | JSON objects by `type`. Codex `response_item` and `event_msg` lines are `type/payload.type` when that payload type is a short token |
| `dropped.branchRecords` | Claude assistant records with text left off the latest `parentUuid` leaf |
| `dropped.sidechainRecords` | `isSidechain` records among those dropped assistant records |
| `sidechainRecords` | Records with `isSidechain: true`. The parser keeps them unless they also sit off the active branch |
| `forkedSessions` | Codex `session_meta` records with `forked_from_id`. Those sessions are not dropped |
| `parseErrors` | Lines that are not a JSON object |

Transcript text, session ids, and log paths are not printed. `--no-redact` does not change this command. A bad line inside a log that also has JSON objects is counted and not shown, and the command exits 0. A log that is empty, or has no JSON objects at all, exits 1. No logs at all exits 1. Missing `~/.claude` and `~/.codex` folders exit 1 and name those paths.

## Compare

```bash
node dist/cli.js --compare 2026-04-15
```

A date with no time is UTC midnight. Messages before that instant are one score. Messages after it are another. Messages with no timestamp stay in the overall score and are left out of the comparison. Forked Codex sessions are not deduped against their parent, so a copied history can be counted twice. That limitation is in `ROADMAP.md`.

## Fix

```bash
node dist/cli.js fix
node dist/cli.js fix --write
node dist/cli.js fix --write --target claude
node dist/cli.js fix --write --global
```

Without `--write`, the snippet is printed and nothing is written. `--write` updates, in the current directory:

- `CLAUDE.md`
- `AGENTS.md`
- `.claude/skills/tic-score/SKILL.md`

`--global` also updates `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, and `~/.claude/skills/tic-score/SKILL.md`. Re-running replaces the block between `<!-- tic-score:start -->` and `<!-- tic-score:end -->`.

## Example

Generated from the synthetic fixtures in `fixtures/`. These are not real sessions. See `fixtures/SYNTHETIC.txt`.

![Synthetic fixture share card](docs/example-card.png)

The same run, plain terminal, width 64:

```
┌──────────────────────────────────────────────────────────────────┐
│ TIC SCORE                                                     63 │
│ Tic-forward                                                      │
│ Readers can hear the model.                                      │
│                                                                  │
│ Your agent said "load-bearing" 15 times across 12 sessions.      │
│                                                                  │
│ phrase                                 /1k  times                │
│ load-bearing             ##########    2.0     15                │
│ You're absolutely right  ###-------    0.7      5                │
│ delve                    ###-------    0.5      4                │
│ Great question           ##--------    0.4      3                │
│ Let me                   ###-------    0.7      5                │
│ * quark latch            #####-----    0.9      7                │
│ * found in your logs, not on the built-in list                   │
│                                                                  │
│ 12 sessions · 7,461 assistant words                              │
│ 2026-01-02 → 2026-06-01 · claude 6 · codex 6                     │
│ score = round(100 × (1 − e^(−C / 8)))                            │
│ C = 7.68 curated + 0.38 discovered                               │
│ Score counts every curated tic, not only the rows above.         │
│                                                                  │
│ After 2026-04-15: score 89 → 7                                   │
│ load-bearing                4.6 →    0.0  down 100%              │
│ You're absolutely right     1.5 →    0.0  down 100%              │
│ delve                       0.6 →    0.5  down 23%               │
│ Great question              0.9 →    0.0  down 100%              │
│ Let me                      1.5 →    0.0  down 100%              │
│ quark latch                 2.2 →    0.0  down 100%              │
│ 1 message had no timestamp and was left out of the comparison.   │
│                                                                  │
│ Counts and phrases only. No transcript text leaves this machine. │
└──────────────────────────────────────────────────────────────────┘
```

`quark latch` is planted in the fixtures so discovery has something to find. `zephyr widget` is planted in a single session and is not reported. The ordinary prose around them is there so the per-1,000-word rates are not a wall of tics.

## Measured speed

`npm run measure` times an in-process scan of `fixtures/`. It prints the first scan, which includes the one-time baseline load, the mean of the next 20 scans, and the machine that produced those timings: platform, kernel release, architecture, CPU model, CPU count, and Node version. Those timings are not checked in. The fixture set is small, so this is not a measurement of a large real log directory.

## Tests

`npm test` typechecks, lints is separate (`npm run lint`), and runs the unit, snapshot, end-to-end, and packed-tarball tests. The tarball test fetches `@resvg/resvg-js` into the npm cache, then installs with `npm install --offline` and runs `npx --offline --no-install tic-score`. `npm ci` stores the tarball but not the registry document that offline install needs. GitHub Actions on Node.js 22 builds, typechecks, and runs `npm test`. The test imports are compiled JavaScript, so typecheck runs after the build.

`--self-check` is covered on the synthetic fixtures. Real `~/.claude` and `~/.codex` logs were not present on the machine that built this. Run `node dist/cli.js --self-check` locally to validate those trees. Format notes, including what was checked against public sources and what is only defensive, are in [docs/LOG_FORMATS.md](docs/LOG_FORMATS.md).

## License

MIT. Copyright 2026 Kaung (https://github.com/KaungMyatNaing9).
