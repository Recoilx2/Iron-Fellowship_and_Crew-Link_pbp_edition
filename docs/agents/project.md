# Project settings and rules

Owned by this project; sync never overwrites it. Machine-readable settings
are in `project.json`.

## Settings

In `project.json`; the code reads them and prints what you need (`batch start`
prints `max_parallel_implementers`; `next` says when a survey, housekeeping, retro or
checkpoint is due). Setup writes `harness_commands`, the relay's headless command
per harness; `tools/agents/setup smoke` proves it.

- `checkpoint_after_jobs` (default 8; projects set up earlier have it as
  `restart_after_jobs`, which is still read): after this many merges and review
  verdicts on open specs since the orchestrator's last `Report` note, `next`
  says "Checkpoint due": post a Report and keep working.
- `resume_command`: the line that starts a fresh orchestrator session resumed
  with `/bt-resume`, proved by setup; `watch.py` gives it to the owner. Empty:
  it says to start an orchestrator session and type `/bt-resume`.
- `watch_stale_minutes` (default 30, never below 10): `watch.py` treats the
  orchestrator's session as ended when `ticket.py next` hasn't stamped
  `.work/watch/heartbeat` for this long (`next --wait` stamps it at least every
  5 minutes), then tells the owner if work is still in flight.
- `test_paths` (optional): globs for the test files `ticket.py revert-check`
  keeps as on the PR head. Unset: a path with a `test`, `tests`, `spec` or
  `__tests__` folder at any depth, or a file named `test_*`, `*_test.*`,
  `*.test.*` or `*.spec.*`.
- `keep_session_logs` (default 20): `ticket.py tidy` keeps this many newest
  relay sessions per identity.
- `ticket_limits` (default 8 acceptance criteria, 10 Touches entries): `lint`
  refuses bigger slices and bugs.

## Harness locations

<!-- Filled in at setup, one `- <Harness>: ...` line each (`- OpenCode: not used` if so; setup check
stops warning once it's there): where the harness keeps its rules, hooks and session logs, how the gh
guard is put first on its PATH, and how AGENT_SIGNATURE reaches a sub-agent's shell. The facts come
from the harness's profile in the Baton repo's `harnesses/`. -->

- Claude Code: lead; rules `AGENTS.md` via `CLAUDE.md`; skills `.claude/skills/`; hooks `.claude/settings.json` (SessionStart `setup check --quick`, PreToolUse guard); guard first on PATH via `env.PATH` in the gitignored `.claude/settings.local.json` (written by `setup check --fix`, read at launch); `AGENT_SIGNATURE=orchestrator` set in the launching environment; transcripts `~/.claude/projects/<project>/<session-id>.jsonl`. Claude Code 2.1.332.
- OpenCode: builder and reviewer; config and permissions `opencode.json` (deny-all first); agents `.opencode/agents/implementer.md`, `.opencode/agents/reviewer.md`, `.opencode/agents/reviewer2.md`; skills `.agents/skills/`; launched headless by `relay.py` as `opencode run --standalone --agent {role} {model_args} {prompt}`, which puts the guard first on the child's PATH and sets `AGENT_SIGNATURE` in its environment (`--standalone` so the shell inherits it); no session-start hook (none known for OpenCode, so `check` runs from the relay); logs `.work/relay/<id>/<seq>.log`, smoke `.work/smoke/opencode/run.log`. opencode v2.4.5. Browser for the Playwright extra: `opencode.json` launches `/config/.local/bin/chromium`, a machine-local wrapper (not in the repo) around Puppeteer's chrome-headless-shell run on a private glibc, because Alpine (musl) can't run Playwright's own browsers; it is built by `/config/.local/bin/setup-chromium-glibc.sh` and passes `--log-level=3` to hide Chrome's harmless D-Bus warnings. A new machine needs that wrapper rebuilt there, or the path in `opencode.json` changed, or the builders' browser tool fails (2026-12-09).

## Model proof

<!-- Written by the setup session, one `- <Role>: <harness>, <model> @ <effort>;
[verified: <command>]` line per role, quoting step 4's evidence, plus the interactive
orchestrator launch (guard first on PATH, `AGENT_SIGNATURE=orchestrator`). If the
harness has no sub-agent definition files, say so here and give the model and effort
in each sub-agent brief instead; leave `agent_file` unset in `project.json`. -->

- Orchestrator: Claude Code, claude-opus-5-5 @ high; [verified: this setup session ran as claude-opus-5-5; `claude --help` 2.1.332 lists `--model`, `--effort <level>` and `[prompt]`]. Interactive launch: `AGENT_SIGNATURE=orchestrator PATH="$PWD/tools/agents/guard:$PATH" claude --model claude-opus-5-5 --effort high`; guard first on PATH [unverified: needs a fresh session's `check --quick`].
- Implementer: OpenCode, opencode-go/muse-ember-1.1 @ high (paid; switched 2026-12-16 after the free model was retired, `ModelDeprecated`; owner's choice) [verified: `opencode run --standalone --format json -m opencode-go/muse-ember-1.1#high` then `opencode session export ses_d806ab07dffeAdpJ8bVuHa5Xm8` → `{"id": "muse-ember-1.1", "providerID": "opencode-go", "variant": "high"}`; `#bogus` exits 1]. Earlier: opencode-go/muse-ember-1.1-free @ max (switched from the opencode provider 2026-12-11, owner's choice; smoke 2026-12-11 header `implementer · muse-ember-1.1-free`, 19 ok, then 20 ok after PR #494 merged); earlier proof on the opencode provider: [verified: `opencode run --standalone --format json -m opencode/muse-ember-1.1-free#max` then `opencode session export ses_da86c47b6ffe3P8jGbFoHACWaV` → `{"id": "muse-ember-1.1-free", "providerID": "opencode", "variant": "max"}`; an unknown variant `#bogus` exits 1, so `max` is a real variant]; guard, allowlist and signature [verified: smoke 2026-12-08: guard on path, git guard on path, guarded write refused, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, signature set, unlisted tool refused, agent loaded].
- Reviewer: OpenCode, opencode-go/deepseek-v4.1-flash @ high, one headless run per review (`relay.py review`); [verified: `opencode run --standalone --format json -m opencode-go/deepseek-v4.1-flash#high` then `opencode session export ses_dae35ae7dffeE8smUouJWPX7o5` → `{"id": "deepseek-v4.1-flash", "providerID": "opencode-go", "variant": "high"}`]; guard, allowlist and signature [verified: smoke 2026-12-08, same OK lines as the implementer].
- Reviewer2: OpenCode, opencode-go/subq-savant-1.4-free @ high, the second reviewer (`relay.py review --role reviewer2`; owner's choice 2026-12-16); [verified: `opencode run --standalone --format json -m opencode-go/subq-savant-1.4-free#high` then `opencode session export ses_d8060d0e2ffetAXda7JjHrp4le` → `{"id": "subq-savant-1.4-free", "providerID": "opencode-go", "variant": "high"}`; `#bogus` exits 1]; guard, allowlist and signature [verified: smoke 2026-12-16]. Runs as itself since Baton 8.87.1 (`relay.py review` passes the selected role; was Baton #14). Smoke 2026-12-16 with the Playwright extra: 20 ok.

## Extras

<!-- Optional extras the owner chose at setup, each enabled only in this project's own config (never
globally), one `- <Extra> [role, role]: <session-start line>` per extra and role set, written by
`python3 tools/agents/setup extras enable <Extra>`. Read your role's lines at session start
(bt-work Session start). The method never depends on an extra: with none enabled, nothing
changes. Rule: Playwright is for exploring, tests are the proof. -->

- Playwright [implementer, reviewer, reviewer2]: When checking a web or UI change, use the browser to explore and debug; proof is a Playwright test in the verify command, and a manual click-through is never evidence.

## Smoke test results

<!-- Written by `python3 tools/agents/setup smoke --harness <name>`: one `- <Harness> verified <date>: ...`
line per harness, what the setup session checked from inside the harness's shell. -->

- OpenCode reviewer verified 2026-12-09: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, unlisted tool refused, agent loaded, plugin ran the guard, exit code meaning, log location, extra Playwright project config, extra Playwright tool call; role reviewer, model opencode-go/deepseek-v4.1-flash, effort high
- OpenCode implementer verified 2026-12-16: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, unlisted tool refused, agent loaded, plugin ran the guard, exit code meaning, log location, extra Playwright project config, extra Playwright tool call; role implementer, model opencode-go/muse-ember-1.1, effort high
- OpenCode reviewer2 verified 2026-12-16: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, unlisted tool refused, agent loaded, plugin ran the guard, exit code meaning, log location, extra Playwright project config, extra Playwright tool call; role reviewer2, model opencode-go/subq-savant-1.4-free, effort high

## Project-specific rules

<!-- Rules that apply only to this project, each naming the incident that
caused it. General rules go to the master copy instead. -->

Stopgap rule until the matching Baton fix is synced, then remove it:

- After any ship to `prod`, merge `origin/prod` into `spec/264-small-fixes` (through
  `ticket.py`'s base-merge path) before promoting or handing out any Small fixes
  ticket, and file a ship review's follow-ups `Blocked by: #<the spec>` until it
  ships. Incident: #266 and #267 were claimed against `spec/264-small-fixes` while
  their targets existed only on the unshipped `spec/246-...` branch, costing two
  implementer sessions.
