# Changelog

All notable changes to estimetry. Versions follow [semantic versioning](https://semver.org); while at 0.x, a minor version may change commands or the storage format, and says so here.

## Unreleased

## 0.4.0 — 2026-12-18

- **A new session no longer binds to the only task in progress by itself.** At the start of the session the agent gets the task and the session id and asks you whether the session works on it; if it does, it runs `emt attach <task> --session <id>`, and the work of the session since the task started counts as before. Until then the session's time stays in the journal of the project. A session still binds by itself to a task started after it saw no task in progress (`/emt-start` in the middle of a session). Before, every session of a project with one task in progress counted for that task, whatever it worked on.
- **A commit of a session without a task goes to no task**, also with one task in progress: the session active last decides. The only task in progress takes a commit only when no session is active (a commit from a terminal). Commits without a task are still found at closing from `git log`, so the code volume is not lost.
- **Work outside the plan of a task.** When a session bound to a task ticks items of a change that is neither a group of its estimate nor named by its extra work (`emt extra --change`), or a new change appears, the agent asks you on the next prompt or session start: record it as extra work of the task, or start a task for it and attach the session there. It asks once per change; the session is never unbound, and the time spent stays in the task. The check compares the plans of two checkpoints of the session and reads nothing more.
- **A proposal to close when the plan is done.** When a checkpoint shows every change of the estimate with all its checkboxes ticked, though not all are archived, the agent gets a proposal to close the task once, as it does when a change is archived. It comes again only after the plan has gone below 100% (a revision added parts) and is done again.
- Stored files: session bindings may carry `sawNoTask`, the checkpoint state of a session `planWatch`, the progress cache `planDoneProposed`, and a pending proposal `kind` (`change-completed` or `plan-done`). Files of 0.3 read as before: a proposal without `kind` is a completed change. The new behaviour starts with the update of estimetry; `emt upgrade` is not needed.

## 0.3.2 — 2026-12-04

- **A task with many changed files closes again.** The list of files in a record was cut at 1000 files but not by size, and a journal line holds 64 KiB: in a project with long paths a commit of more than about 550 files was not recorded (the `post-commit` hook gave up, see `errors.log`), and closing a task with a couple of thousand changed files failed every time. Lists are now cut by size too, the most changed files first, and the lines of the files cut away are kept as `unlisted`.
- The card shows those lines apart, as `+N −M unlisted`: whether they are code, tests or config is not known. The code volume of calibration still counts production and tests only.
- Commits lost to the limit before are counted at the closing from `git log`, as commits of the author that were not recorded. A task whose closing failed closes with `emt close` after the update; the journal needs no repair.

## 0.3.1 — 2026-11-22

- `emt calibrate` names the calibration settings in force on its second line, and says when they are the defaults: `Settings: calibration.minTasks 1, calibration.shrink 2 (the defaults); see emt help calibrate.` The first line and `--json` stay as they were.
- `emt --help` and `emt help calibrate` name the data directory as estimetry finds it: `$ESTIMETRY_HOME`, else `$XDG_DATA_HOME/estimetry`, else `~/.local/share/estimetry`; the help of calibrate takes the defaults from the calibration itself.

## 0.3.0 — 2026-11-22

- **Calibration from the first closed task.** The coefficient an estimate applies is the median of fact over estimate shrunk towards 1 with the weight n / (n + k) (`calibration.shrink`, 2 by default), instead of nothing until a slice has 5 tasks. The slices form a chain — all your tasks, the technology of the query with the most tasks, the task type — each shrunk towards the one above by the tasks no deeper slice holds, so every task counts once; the deepest applies, and the overall slice now counts too. `emt calibrate` names the slice, the number of tasks and the weight.
- **Pessimistic coefficient.** `c · e^(ln 2 / √n)`, at most 1 while your estimates run high: the agent multiplies the pessimistic hours by it and the optimistic and most likely hours by the coefficient. The estimate file takes it as `calibration.pessimistic`; the base calibration compares with is still likely over the coefficient.
- **Without calibration** an estimate is now only when no task is closed yet, every closed task is left out or has no estimate, there are fewer tasks than your `calibration.minTasks`, or some cards come from a newer estimetry; `emt calibrate` says which.
- New defaults: `calibration.minTasks: 1`, `calibration.shrink: 2`. A `minTasks` you set without `shrink` means `shrink: 0`; `minTasks: 5` alone gives the coefficient of earlier versions wherever they gave one, and the median of all your tasks where neither the type nor a technology has 5; the pessimistic hours get the pessimistic coefficient there too, a reserve earlier versions did not give. The README shows what to expect from each setting.
- `calibration.json` has schema 3: `weight` instead of `applicable` in every slice, and `shrink`. It is rewritten by the next closing or `emt rebuild`.
- `emt calibrate --json` has `schemaVersion: 2`: `coefficient` is `{ value, pessimistic, slice: { kind, key? }, n, weight }`, slices carry `weight` instead of `applicable`, and `shrink` sits beside `minTasks`.
- `emt calibrate --help` names `calibration.minTasks` and `calibration.shrink` with their defaults, and `emt --help` says where `config.yaml` lives.
- Run `emt upgrade` once: the skills are written again.

## 0.2.0 — 2026-11-21

- **Codex.** `estimetry init --tools codex`, or picking Codex in `init`, sets up the hooks of Codex (in `~/.codex/hooks.json`, or `.codex/hooks.json` of the project with `--shared-hooks`) and the `emt-…` skills (in `~/.agents/skills`, or `.agents/skills`), called as `$emt-…`. Sessions of Codex are measured like those of Claude Code, and both tools may serve one task. Codex runs a hook only once you trust it, and the agent's commands in a sandbox: in a terminal `init` asks whether to trust the estimetry hooks and to let the task commands (`emt start`, `extra`, `close`…) out of the sandbox, and records both with yes or `--trust-hooks` (`~/.codex/config.toml`, `~/.codex/rules/estimetry.rules`). `emt upgrade` trusts again the hooks it changes when you trusted them before; `emt status` warns while they are not trusted. Requires Codex 0.145 or newer.
- The rollouts of Codex sessions are imported at the session end and before a task closes: turns, subagents and tokens by model. Codex records no cost, so its sessions count in tokens only, and the cost of a task says by how many sessions it is counted (`cost from 1 of 2 sessions`, or `not reported`). Cards get `usage.withCost`.
- `init` without `--tools` now sets up the tools found on this machine (`~/.claude`, `~/.codex`) when none is installed in the project yet, instead of every tool.
- The texts outside an agent name the skills without the slash of Claude Code (`skill emt-retro`); the context the hooks give an agent names them as its tool calls them.
- The journal: `log.session` records may carry `costReported: false` and a `cacheWrite` count; records of 0.1 read as before, and 0.1 reads the new ones, though it counts a Codex session as costing nothing.
- Run `emt upgrade` once: the skills are written again.

## 0.1.2 — 2026-11-12

- The hooks `init` writes run the installation of estimetry that ran it, by the paths of its Node.js and entry point, and fall back to `estimetry` on `PATH`. A version manager (asdf, nvm) that picks another Node.js for a project, or one without estimetry, no longer stops the Claude Code hooks or the `post-commit` hook. Settings and hooks the project commits keep the plain `estimetry hook …`. Run `emt upgrade` once to rewrite the hooks.

## 0.1.1 — 2026-11-12

- The npm page shows the English README: the Russian one is now `README-ru.md`, which npm does not pack.
- macOS: a directory spelled in another case than at `init` is the same project, for the CLI and the hooks; paths are compared as the disk keeps them, and paths registered before are matched too.
- A commit from a program without your shell's `PATH` (an IDE started from the Dock on macOS) is recorded: the personal `post-commit` hook falls back to the Node.js and estimetry `init` ran with. Run `emt upgrade` once to update the hook.

## 0.1.0 — 2026-11-12

The first public version: estimates of AI-agent development work compared with the actual effort, and that experience reused in the next estimate. Claude Code is the only supported AI tool.

- `estimetry init` sets up a project: Claude Code hooks, the `/emt-…` skills, the development process (OpenSpec or none) and an optional `post-commit` hook.
- Tasks and estimates by parts of the plan: `emt task`, `emt estimate save`, `emt estimate revise` for a task in progress.
- The fact of a task measured from the hooks: the time of the agents and your own, manual time, extra work, parallel sessions, and a range of how certain the fact is. Session logs of Claude Code narrow the range and add tokens and cost.
- Plan progress by archived OpenSpec changes and checkpoints.
- Closing, retro, the card of a closed task and personal calibration: `emt close`, `emt retro`, `emt reopen`, `emt rebuild`.
- Estimates from past tasks: `emt similar` and `emt calibrate`, used by `/emt-estimate`.
- Work in git worktrees: a worktree belongs to the project of its main working copy, and the plan, checkpoints and code volume of a task are read in the working copy that holds its changes, also when the session runs in the main working copy. `emt attach --session` counts the first task of a session from the start of the task.
- `emt upgrade`: after updating estimetry, sets it up again in every project on this machine with one command, after showing the plan and asking. The session start tells the agent to suggest it when a project was set up by an older version.
- The README in English and Russian, with a reference of every command and flag ([README-ru.md](https://github.com/aleksei-shvets/estimetry/blob/main/README-ru.md)).
- Requires Node.js 22.12 or newer.
