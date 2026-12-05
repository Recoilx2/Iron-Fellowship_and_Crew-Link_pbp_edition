# Project settings and rules

Owned by this project; sync never overwrites it. Machine-readable settings
are in `project.json`.

## Settings

In `project.json`; the code reads them and prints what you need (`batch start`
prints `max_parallel_implementers`; `next` says when a survey, housekeeping, retro or
checkpoint is due). Setup writes `harness_commands`, the relay's headless command
per harness; `setup.py smoke` proves it.

- `checkpoint_after_jobs` (default 8; projects set up earlier have it as
  `restart_after_jobs`, which is still read): after this many merges and review
  verdicts on open specs since the orchestrator's last `Report` note, `next`
  says "Checkpoint due": post a Report and keep working.
- `test_paths` (optional): globs for the test files `ticket.py revert-check`
  keeps as on the PR head. Unset: a path with a `test`, `tests`, `spec` or
  `__tests__` folder at any depth, or a file named `test_*`, `*_test.*`,
  `*.test.*` or `*.spec.*`.
- `keep_session_logs` (default 20): `ticket.py tidy` keeps this many newest
  relay sessions per identity.
- `ticket_limits` (default 8 acceptance criteria, 10 Touches entries): `lint`
  refuses bigger slices and bugs.

## Harness locations

<!-- Filled in by the orchestrator at setup, one `- <Harness>: ...` line each
(`- OpenCode: not used` if so; setup check stops warning once it's there):
where the harness keeps its rules, hooks and session logs, and how the gh
guard is put first on its PATH. Claude Code (CLI and VS Code extension), with
no hooks needed: `python3 tools/agents/setup.py check --fix` sets `env.PATH`
in `.claude/settings.local.json` (machine-local, gitignored; verified to put
the shim first for the Bash tool); alternatively launch the CLI as
`PATH="$PWD/tools/agents/guard:$PATH" claude`. `CLAUDE_ENV_FILE` is for
hooks only, so it fails under a managed-hooks-only policy.
AGENT_SIGNATURE is per session and sub-agent: record how this harness sets it
for a sub-agent, which exports it in every shell command. -->

- Claude Code: 2.1.337 (re-checked 2026-12-05), the VS Code extension's bundled binary (set up when no `claude` was on PATH; `/usr/local/bin/claude` exists now, but `harness_commands` still uses `~/.vscode-server/extensions/anthropic.claude-code-*/resources/native-binary/claude`, resolved to the newest version); rules `AGENTS.md` via `CLAUDE.md`; skills `.claude/skills/bt-*`; hooks in `.claude/settings.json` (SessionStart runs `setup.py check --quick`, PreToolUse runs the guard); reviewer definition `.claude/agents/reviewer.md`; guard first on PATH through `env.PATH` in the gitignored `.claude/settings.local.json` (`setup.py check --fix` writes it per machine and checkout), or `PATH="$PWD/tools/agents/guard:$PATH"` at launch [verified: smoke 2026-12-05 as user `syscode`, reviewer 15/15]; logs: launcher capture `.work/smoke/claude-code/run.log` / `.work/relay/<id>/<seq>.log`, transcripts `~/.claude/projects/<cwd with non-alphanumerics as ->/<session>.jsonl`, sub-agents under `<session>/subagents/agent-<id>.jsonl` and `.meta.json` [verified: reviewer probe 2026-12-03, session 5c18d054]; signature `AGENT_SIGNATURE=orchestrator` at launch [verified: smoke], a sub-agent exports the identity from its brief (`reviewer#1`) in every shell command [unverified: the reviewer probe ran no shell command]. `.gitignore` ignores `.claude/*` except Baton's files (`setup.py check --fix` writes the exceptions).
- OpenCode: v2.4.5 (re-checked 2026-12-05), `/usr/local/bin/opencode-bin` (same binary as `opencode`), headless with `--agent {role}` since 7.11; rules `AGENTS.md`; skills `.agents/skills/bt-*`; implementer definition `.opencode/agents/implementer.md`; permissions in `opencode.json` (deny-all `*`/`*` first, then the tool, shell and external-directory allows from `harnesses/opencode.md`; the deny-all also removes Serena, which the machine's managed `/etc/opencode/opencode.json` starts and whose shell tool would bypass the allowlist); no session-start hook: the implementer runs bt-work's Session start itself; guard first on PATH and signature through the launching environment, which reaches the shell only with `--standalone` (`relay.py` and `setup.py smoke` set PATH, PWD and AGENT_SIGNATURE) [verified: smoke]; interactive: `AGENT_SIGNATURE=implementer PATH="$PWD/tools/agents/guard:$PATH" opencode`; logs: launcher capture `.work/smoke/opencode/run.log` / `.work/relay/<id>/<seq>.log`, plus `~/.local/share/opencode/log` and `opencode session export <id>`. Baton's runs now happen as user `syscode` (HOME `/config`; `opencode debug paths`, 2026-12-05), not root as at setup. They load `/config/.config/opencode` (on 2026-12-05 it held only `service.json`: no plugins and no global AGENTS.md), the project's `opencode.json` and `.opencode/`, `/workspace/.opencode` and `/etc/opencode` (Context7, DeepWiki, Serena). If plugins or a global AGENTS.md come back in `/config/.config/opencode`, Baton's runs load them too. The implementer smoke run on 2026-12-05 records `agent loaded` as failed, but that is a false failure: OpenCode 2.4.5 prints the `> implementer · <model>` header on stderr, and `smoke` reads the first line of stdout+stderr joined (`.work/smoke/opencode/run.log` shows the header after the model's text).

## Model proof

<!-- Written by the setup session, one `- <Role>: <harness>, <model> @ <effort>;
[verified: <command>]` line per role, quoting step 4's evidence, plus the interactive
orchestrator launch (guard first on PATH, `AGENT_SIGNATURE=orchestrator`). If the
harness has no sub-agent definition files, say so here and give the model and effort
in each sub-agent brief instead; leave `agent_file` unset in `project.json`. -->

- Orchestrator: Claude Code, claude-opus-5-5 @ high; [verified: `claude -p "Reply with the single word OK…" --model opus --effort high --output-format json` 2026-12-03, session 212512e1, `modelUsage` lists `claude-opus-5-5` (plus `claude-haiku-5-5`, Claude Code's background helper); `--effort` values low, medium, high, xhigh, max from `claude --help`, 2.1.335; `CLAUDE_CODE_EFFORT_LEVEL` unset]. Interactive launch: `AGENT_SIGNATURE=orchestrator PATH="$PWD/tools/agents/guard:$PATH" "$(ls -d ~/.vscode-server/extensions/anthropic.claude-code-*/resources/native-binary/claude | sort -V | tail -1)" --model opus --effort high` [unverified as an interactive session; the same binary, env and flags passed the headless smoke test].
- Reviewer: Claude Code sub-agent `.claude/agents/reviewer.md` (`model: opus`, `effort: high`), claude-opus-5-5 @ high; [verified: headless run asking for the reviewer sub-agent, 2026-12-03, session 5c18d054: `subagents/agent-a3b05b02150528006.meta.json` → `"agentType":"reviewer"`, `"model":"claude-opus-5-5"`]. Effort comes from the frontmatter; the meta file doesn't record it [unverified]. Headless: `setup.py smoke --harness "Claude Code" --role reviewer` passed 15/15 [verified: smoke: `harness ran`, `guard on path`, `git guard on path`, `guarded write refused`, `git write refused`, `allowlist allows ticket.py`, `allowlist refuses outside commands`, `signature set` OK].
- Implementer: OpenCode, opencode-go/deepseek-v4.1-flash @ high (the variant); [verified: `setup.py smoke --harness OpenCode --role implementer` 2026-12-03 passed 15/15 (`harness ran`, `guard on path`, `git guard on path`, `guarded write refused`, `git write refused`, `allowlist allows ticket.py`, `allowlist refuses outside commands`, `signature set` OK), then `opencode-bin session export ses_dc2e6df2effeAY870VnmySDqQa` → `{"id": "deepseek-v4.1-flash", "providerID": "opencode-go", "variant": "high"}`; `opencode debug agents` resolves `.opencode/agents/implementer.md` to the same triple]. Serena denial [verified: by hand, `opencode-bin run --standalone --model opencode-go/deepseek-v4.1-flash#high` 2026-12-03: the model's `serena_run_shell_command` call failed "Unknown tool 'serena_run_shell_command'" and a tool search for "serena" returned 0 items]. The owner set this model as the only one for OpenCode work (it replaced hy4-flash-free on 2026-12-03).

## Extras

<!-- Optional extras the owner chose at setup, each enabled only in this project's own config (never
globally), one `- <Extra> [role, role]: <session-start line>` per extra and role set, written by
`python3 tools/agents/setup.py extras enable <Extra>`. Read your role's lines at session start
(bt-work Session start). The method never depends on an extra: with none enabled, nothing
changes. Rules: Playwright is for exploring, tests are the proof; RTK must never filter the verify
command's evidence. -->

## Smoke test results

<!-- Written by `python3 tools/agents/setup.py smoke --harness <name>`: one `- <Harness> verified <date>: ...`
line per harness, what the setup session checked from inside the harness's shell. -->

- OpenCode implementer FAILED 2026-12-05: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, unlisted tool refused, exit code meaning, log location; failed agent loaded; role implementer, model opencode-go/deepseek-v4.1-flash, effort high
- Claude Code reviewer verified 2026-12-05: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, exit code meaning, log location; role reviewer, model claude-opus-5-5, effort high

## Project-specific rules

<!-- Rules that apply only to this project, each naming the incident that
caused it. General rules go to the master copy instead. -->

- **No Docker in the agent sandbox.** Never install or start it. The verify
  command covers lint, types, `npm test` and `npm run test:supabase`; the stack
  tests (`src/**/*.live.test.ts`) skip without a stack, so a green verify says
  nothing about them. They and the Playwright browser tests (`e2e/`) run only in
  the `live` and `e2e` jobs of `.github/workflows/supabase-smoke.yml` on every
  PR, and `ticket.py merge` refuses while those checks fail or are pending. To
  run them on a machine with Docker, see the headers of `supabase/tests/live.sh`
  and `supabase/tests/e2e.sh` (`npm run test:e2e`); both fail on any skipped
  test. (Incident: the sandbox has no Docker; rule since 6bdfe659, 2026-11-11.)
- **UI tickets add a browser test** for their main flow under `e2e/`. The
  orchestrator writes it into the ticket's Acceptance criteria, proved by the
  PR's `e2e` job, because the implementer reads the ticket, not this file.
  (Incident: browser tests added in CI, #107, 2026-11-13.)
- **Fork: file only on origin.** `origin` is
  Recoilx2/Iron-Fellowship_and_Crew-Link_pbp_edition, a fork of
  scottbenton/Iron-Fellowship_and_Crew-Link; never file issues or PRs upstream.
  `gh` targets origin because `git config remote.origin.gh-resolved` is
  `base`; keep it so. (Incident: `gh` can default a fork to its upstream
  parent; rule since 898ebaf5, 2026-11-11.)
