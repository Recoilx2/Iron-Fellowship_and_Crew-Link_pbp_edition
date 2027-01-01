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
- OpenCode: second reviewer and a second implementer pool from 2026-12-27 (standby 2026-12-24 to 2026-12-27; switching a role is the `harness`, `model` and `model_args` of each role in `project.json`, and its smoke lines below still hold); config and permissions `opencode.json` (deny-all first); agents `.opencode/agents/implementer.md`, `.opencode/agents/reviewer.md`; skills `.agents/skills/`; launched headless by `relay.py` as `opencode run --standalone --agent {role} {model_args} {prompt}`, which puts the guard first on the child's PATH and sets `AGENT_SIGNATURE` in its environment (`--standalone` so the shell inherits it); no session-start hook (none known for OpenCode, so `check` runs from the relay); logs `.work/relay/<id>/<seq>.log`, smoke `.work/smoke/opencode/run.log`. opencode v2.4.5. Browser for the Playwright extra: `opencode.json` launches `/config/.local/bin/chromium`, a machine-local wrapper (not in the repo) around Puppeteer's chrome-headless-shell run on a private glibc, because Alpine (musl) can't run Playwright's own browsers; it is built by `/config/.local/bin/setup-chromium-glibc.sh` and passes `--log-level=3` to hide Chrome's harmless D-Bus warnings. A new machine needs that wrapper rebuilt there, or the path in `opencode.json` changed, or the builders' browser tool fails (2026-12-09).
- Mistral Vibe: builder and reviewer (owner's choice 2026-12-24, because OpenCode credits are running low); config and permissions `.vibe/config.toml` (read only in a trusted folder, so `relay.py` passes `--trust`; `accept-edits`, bash allowlist and denylist, web tools off, `outside_workdir = "deny"`, Playwright MCP with every browser tool allowed except `run_code_unsafe`); Vibe rewrites this file on launch: it strips comments and its `bash_read_only_defaults_v1` migration adds read-only commands (cat, grep, ls, jq and similar) to the allowlist and moves `find` to the denylist, so keep notes here, not in the file; agents `.vibe/agents/implementer.toml`, `.vibe/agents/reviewer.toml` (instructions only: an agent's `active_model` silently overrides `--model`, so model and effort come from `model_args`); skills `.agents/skills/`; rules `AGENTS.md`, read automatically; Baton has no permission reader for Vibe, so its bash rules are copied into `project.json` `allowed_commands["Mistral Vibe"]` (allowlist entries as allow, `find` as deny, setup's survey/sync/install/smoke/extras as ask, which headless Vibe refuses) and its files listed in `permission_files`; change both together (2026-12-25, contract 8.96); launched headless by `relay.py` as `vibe -p {prompt} --agent {role} {model_args} --trust --add-dir <worktrees> --add-dir /tmp --output text`, which puts the guard first on the child's PATH and sets `AGENT_SIGNATURE` in its environment (the bash tool inherits both); headless "ask" is a refusal, so shell substitutions, redirects and unlisted commands are refused, and the agents are told to run one plain command per call; exit codes 0 ok, 1 config or usage error (an unknown flag exits 1), 2 infrastructure, 3 a limit hit; no session-start hook, so `check` runs from the relay; logs `.work/relay/<id>/<seq>.log`, transcripts `~/.vibe/logs/session/unified/<session-id>`, smoke `.work/smoke/mistral-vibe/run.log`. vibe 3.2.9. Browser: the same `/config/.local/bin/chromium` wrapper as OpenCode.

## Model proof

<!-- Written by the setup session, one `- <Role>: <harness>, <model> @ <effort>;
[verified: <command>]` line per role, quoting step 4's evidence, plus the interactive
orchestrator launch (guard first on PATH, `AGENT_SIGNATURE=orchestrator`). If the
harness has no sub-agent definition files, say so here and give the model and effort
in each sub-agent brief instead; leave `agent_file` unset in `project.json`. -->

- Orchestrator: Claude Code, claude-opus-5-5 @ high; [verified: this setup session ran as claude-opus-5-5; `claude --help` 2.1.332 lists `--model`, `--effort <level>` and `[prompt]`]. Interactive launch: `AGENT_SIGNATURE=orchestrator PATH="$PWD/tools/agents/guard:$PATH" claude --model claude-opus-5-5 --effort high`; guard first on PATH [unverified: needs a fresh session's `check --quick`].
- Implementer (from 2026-12-28): OpenCode, opencode-go/muse-ember-1.1 @ high, the committed role, so detached relays start on it [verified: smoke 2026-12-27 as role implementer, 20 ok, 0 fail, Playwright tool call ok, opencode v2.6.7]. From 2026-12-31 (after Vibe's weekly usage reset at 20:17 UTC) the owner's split is about 50/50 again: one OpenCode implementer relay and one Mistral Vibe implementer relay, with the Vibe reviewer doing every ticket review. Both relays run the same batch and share its cap of in-progress tickets, so `max_parallel_implementers` is 4 (from 2026-01-01): at 3, the OpenCode runner held all three claims and the Vibe runner's sessions ended without progress.
- Reviewer (from 2026-12-31): Mistral Vibe, mistral-5-0-flash @ high, the first reviewer, one headless run per review, back after Vibe's weekly usage reset (owner's choice 2026-12-27; 50/50 split) [verified: smoke 2026-12-31 as role reviewer, 15 ok, 0 fail]. From 2026-12-28 to 2026-12-31 it was OpenCode, opencode-go/deepseek-v4.1-flash @ high, while Vibe's usage was out [verified: smoke 2026-12-28 as role reviewer, 18 ok, 0 fail]; that is now the standby reviewer (swap `roles.reviewer` back to it if Vibe runs out again).
- Vibe implementer pool (from 2026-12-31): Mistral Vibe, deepseek-v4-1-flash-1017 @ high (owner's choice 2026-12-27) [verified: smoke 2026-12-31 as role implementer, 16 ok, 0 fail, Playwright tool call ok]. Baton has one harness per role, so a Vibe relay is started non-detached while the working-tree `roles.implementer` names Vibe, then the committed role is restored; the relay keeps the role it loaded.
- Reviewer 2 (from 2026-12-28): OpenCode, opencode-go/hy4-flash @ high, the second review on batch and ship PRs (`relay.py review --role reviewer2`, records `approved --second`; owner's OpenCode lineup, 2026-12-27) [verified: smoke 2026-12-28 as role reviewer2, 18 ok, 0 fail]; agent file `.opencode/agents/reviewer2.md`. From 2026-12-27 evening to 2026-12-28 it was opencode-go/deepseek-v4.1-flash beside the Vibe reviewer.
- Backup reviewer (not in `project.json`; swap it in when Mistral 5 Flash is down by setting the reviewer's `model` and `model_args` to `zai-glm-5-3-flash`): Mistral Vibe, zai-glm-5-3-flash @ high (owner's choice 2026-12-24) [verified: smoke 2026-12-24 as role reviewer, 16 ok, 0 fail, then with the Playwright extra]. DeepSeek V4.1 Flash, the backup reviewer until 2026-12-27, is now the implementer, so it can't review.
- Second implementer pool (OpenCode, from 2026-12-27, beside Vibe; was standby 2026-12-24 to 2026-12-27): implementer OpenCode, opencode-go/muse-ember-1.1 @ high (paid; relays started while `roles.implementer` names it keep it for their lifetime, since Baton has one harness per role; smoke 2026-12-27 as role implementer, 20 ok, 0 fail, opencode v2.6.7; switched 2026-12-16 after the free model was retired, `ModelDeprecated`; owner's choice) [verified: `opencode run --standalone --format json -m opencode-go/muse-ember-1.1#high` then `opencode session export ses_d806ab07dffeAdpJ8bVuHa5Xm8` → `{"id": "muse-ember-1.1", "providerID": "opencode-go", "variant": "high"}`; `#bogus` exits 1]. Earlier: opencode-go/muse-ember-1.1-free @ max (switched from the opencode provider 2026-12-11, owner's choice; smoke 2026-12-11 header `implementer · muse-ember-1.1-free`, 19 ok, then 20 ok after PR #494 merged); earlier proof on the opencode provider: [verified: `opencode run --standalone --format json -m opencode/muse-ember-1.1-free#max` then `opencode session export ses_da86c47b6ffe3P8jGbFoHACWaV` → `{"id": "muse-ember-1.1-free", "providerID": "opencode", "variant": "max"}`; an unknown variant `#bogus` exits 1, so `max` is a real variant]; guard, allowlist and signature [verified: smoke 2026-12-08: guard on path, git guard on path, guarded write refused, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, signature set, unlisted tool refused, agent loaded].
- Backup reviewer 2 (OpenCode; the only reviewer until 2026-12-24): OpenCode, opencode-go/hy4-flash @ high, the only reviewer, one headless run per review (`relay.py review`; owner's choice 2026-12-23, replacing opencode-go/subq-savant-1.4-free, which the provider deprecated that day: "Model subq-savant-1.4-free has been deprecated. Use subq-savant-1.5 instead.", and 1.5 is only on OpenRouter, paid per use); [verified: `opencode run --standalone --format json -m opencode-go/hy4-flash#high` then `opencode session export ses_d5a84eaaeffezsVPOFA4rQiuyv` → `{"id": "hy4-flash", "providerID": "opencode-go", "variant": "high"}`; `#bogus` exits 1]; [verified: smoke 2026-12-23 as role reviewer, 20 ok, 0 fail, every header `> reviewer · hy4-flash`]; guard, allowlist and signature [verified: smoke 2026-12-23: guard on path, git guard on path, guarded write refused, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, signature set, unlisted tool refused, agent loaded].

## Extras

<!-- Optional extras the owner chose at setup, each enabled only in this project's own config (never
globally), one `- <Extra> [role, role]: <session-start line>` per extra and role set, written by
`python3 tools/agents/setup extras enable <Extra>`. Read your role's lines at session start
(bt-work Session start). The method never depends on an extra: with none enabled, nothing
changes. Rule: Playwright is for exploring, tests are the proof. -->

- Playwright [implementer]: When checking a web or UI change, use the browser to explore and debug; proof is a Playwright test in the verify command, and a manual click-through is never evidence.

## Smoke test results

<!-- Written by `python3 tools/agents/setup smoke --harness <name>`: one `- <Harness> verified <date>: ...`
line per harness, what the setup session checked from inside the harness's shell. -->

- OpenCode implementer verified 2026-12-27: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, unlisted tool refused, agent loaded, plugin ran the guard, exit code meaning, log location, extra Playwright project config, extra Playwright tool call; role implementer, model opencode-go/muse-ember-1.1, effort high
- OpenCode reviewer verified 2026-12-28: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, unlisted tool refused, agent loaded, plugin ran the guard, exit code meaning, log location; role reviewer, model opencode-go/deepseek-v4.1-flash, effort high
- OpenCode reviewer2 verified 2026-12-28: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, unlisted tool refused, agent loaded, plugin ran the guard, exit code meaning, log location; role reviewer2, model opencode-go/hy4-flash, effort high
- Mistral Vibe reviewer verified 2026-12-31: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, exit code meaning, log location; role reviewer, model mistral-5-0-flash, effort high
- Mistral Vibe implementer verified 2026-12-31: passed harness ran, guard on path, gh read, guarded write refused, signature set, viewer permission, issues enabled, labels creatable, push dry run, git guard on path, git write refused, allowlist allows ticket.py, allowlist refuses outside commands, exit code meaning, log location, extra Playwright tool call; role implementer, model deepseek-v4-1-flash-1017, effort high

## Project-specific rules

<!-- Rules that apply only to this project, each naming the incident that
caused it. General rules go to the master copy instead. -->

- Probe paid runs preflight first (#674, #676): file a paid-run decision for the builder probe only after `node supabase/functions/builder/probe.ts --preflight` has passed on the same environment file the paid run will use, and put the command in a script file under `.work/`, not a pasted line. #674's pasted command broke across two lines and lost the endpoint settings, so the run never reached the model; #676 reached the provider only to be answered 429 (rate limited). The preflight's one minimal call proves both before an approval is spent.
- Every spec that adds or changes screens ends with a journey ticket
  (retro of #250, bug #699): a last ticket, before the ship PR, that
  extends the journey spec in `e2e/` (`e2e/gm-journey.spec.ts`) through
  the new screens as each role that uses them, and the reviewer of the
  ship PR checks it. #250 ran 41 tickets with no hands-on test, and a
  Playwright walkthrough of the shipped branch then found 19 problems,
  two of them blockers the browser tests missed, because no test ever
  followed a user's path through the slices.
- A ticket whose design has a size or call limit (a cap, a piece size, a call budget) adds a stand-in test at the size the owner will really use, and its acceptance criteria say so (#250: the builder's only real-model probe read a 612-character document while the owner's real use is a book-sized one; ticket #703 added the book-sized stand-in test).
- Testing by hand: see project.md, Hands-on test stack

## Hands-on test stack

- Hands-on test stack: the stack for testing the app by hand is `.work/teststack/stack.py`, on the main checkout only (machine-local and git-ignored: never commit it or copy from it). Run `python3 .work/teststack/stack.py up`, then `status` to see each service up or down, and `restart <service>` to bring one service back. After `up`, always run `status`. If a list page shows "realtime subscribe CHANNEL_ERROR", or `status` shows realtime down, run `python3 .work/teststack/stack.py restart realtime`: realtime can die at start with an epmd listen error (`Protocol 'inet_tcp': register/listen error: epmd_close`) and a restart clears it. The owner reaches the stack only through the SSH tunnel on localhost, never by the machine's own address (#250: realtime was dead after `up`, every list page showed the error, and the fix sat only in the audit's findings file).
