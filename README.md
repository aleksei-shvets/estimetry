# estimetry

**English** | [Русский](https://github.com/aleksei-shvets/estimetry/blob/main/README-ru.md)

Compares work estimates with the actual effort in AI-agent development and reuses that experience in the next estimate.

The CLI is `estimetry`, with the short alias `emt`.

## Install

You need:
- Node.js 22.12 or newer;
- git;
- an AI tool: [Claude Code](https://docs.claude.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) 0.145 or newer, or both.

```sh
npm install -g estimetry
emt --version
```

Install it globally. The hooks `init` writes run this installation by its paths, so neither a version manager (asdf, nvm) that picks another Node.js for a project nor a program without your shell's `PATH` stops them.

To update later: `npm install -g estimetry@latest`, then `emt upgrade` once (see [After upgrading estimetry](#after-upgrading-estimetry)).

> estimetry is at 0.x: commands and the storage format may still change between minor versions. [CHANGELOG.md](CHANGELOG.md) says what changed and what to do after an upgrade.

## Getting started

1. In the root of a repository, run `estimetry init`. It sets up the hooks and the `emt-…` skills of the AI tools it finds on your machine. Codex runs a hook only once you trust it: init asks whether to trust the estimetry hooks for you.
2. Start a new session there and ask how long a task will take, or run `/emt-estimate`. The agent creates the task, estimates it by parts and saves the estimate once you approve it.
3. Run `/emt-start` and work as usual. The hooks measure the time of the agents and your own time; `emt status` shows it.
4. When the work is done, run `/emt-close`. The agent closes the task and asks you why the fact differs from the estimate.

The skills are the same in both tools: Claude Code calls them as `/emt-…`, Codex as `$emt-…` (`$emt-estimate`, `$emt-start`). This README names them the Claude Code way.

Every closed task makes the next estimate more grounded: `emt similar` finds past tasks like the new one, and `emt calibrate` gives your own coefficient from the first closed task, more confident with every next one.

## Help

`emt --help` lists every command, nested ones included (`task new`, `estimate save`, `parallel on`), grouped by stage: setup, tasks and estimates, measuring, closing. Each comes with its options; required ones are marked. Examples of the usual order close the list.

`emt <command> --help` or `emt help <command>` shows one command in full, e.g. `emt help task new`.

The same list with every flag is in the [command reference](#command-reference) at the end of this README.

## Setting up a project: `estimetry init`

Run it in the root of a repository:

```sh
estimetry init
```

In a terminal it asks a few questions:
- which AI tools to set up: Claude Code, Codex, or both;
- the development process (OpenSpec or none);
- how to share data with your team;
- whether to install a git hook.

`estimetry init --no-interactive` uses flags and defaults instead, and so does any run in CI or without a terminal. Running init again is safe: it updates what it installed and leaves everything else alone.

### What it installs

By default init sets up the tools already installed in the project, else those it finds on this machine (`~/.claude`, `~/.codex`), else all of them.

**Claude Code:**

| What | Where | Who gets it |
|---|---|---|
| Hooks for 12 Claude Code events, each running this installation (`<node> <estimetry> hook claude-code <event>`, else `estimetry hook claude-code <event>` from `PATH`) | `.claude/settings.local.json` | you |
| Skills `estimetry`, `emt-estimate`, `emt-start`, `emt-extra`, `emt-parallel`, `emt-manual`, `emt-close`, `emt-retro` (also the `/emt-…` commands) | `~/.claude/skills/` (or `$CLAUDE_CONFIG_DIR/skills/`) | you, in every project |

With `--shared-hooks` the hooks go to `.claude/settings.json` and the skills to `.claude/skills/` of the project. A reminder to run `/emt-estimate` before naming a deadline is added to `CLAUDE.md`, between `<!-- estimetry:start -->` and `<!-- estimetry:end -->`. These are files the project commits, so the whole team gets them.

**Codex:**

| What | Where | Who gets it |
|---|---|---|
| Hooks for 10 Codex events, each running this installation (`<node> <estimetry> hook codex <event>`, else `estimetry hook codex <event>` from `PATH`) | `~/.codex/hooks.json` (or `$CODEX_HOME/hooks.json`) | you, in every project |
| The same skills, called as `$emt-…` | `~/.agents/skills/` | you, in every project |
| With your consent: a trust of each hook | `~/.codex/config.toml`, `[hooks.state."…"]` | you |
| With your consent: a rule that lets the task commands (`emt start`, `extra`, `close`…) run outside the sandbox of Codex | `~/.codex/rules/estimetry.rules`, also with `--shared-hooks` | you |

Codex has no personal settings inside a project, so the hooks of a personal install serve every project on the machine; in a project without estimetry they do nothing. With `--shared-hooks` the hooks go to `.codex/hooks.json` and the skills to `.agents/skills/` of the project, and the reminder to run `$emt-estimate` goes to `AGENTS.md`. Codex reads the hooks of a project only once you trust the project.

**Both:**

| What | Where | Who gets it |
|---|---|---|
| Project id and development process | `.estimetry/config.yaml` | the team; commit it so clones of the repository are one project |

With `--track-commits` a `post-commit` hook is installed into the repository's hooks directory. This respects `core.hooksPath`, worktrees and husky (`.husky/post-commit`). An existing hook keeps its content: estimetry adds its own block between `# >>> estimetry >>>` and `# <<< estimetry <<<`. The hook runs estimetry in the background, so commits never wait for it. Colleagues without estimetry see nothing. A personal hook (in `.git`, or a hooks directory outside the repository) runs this installation by its paths, like the Claude Code hooks, so a commit from an IDE started from the Dock is recorded too. A hook the project commits (husky, `core.hooksPath` inside the repository) holds no paths of your machine and needs `estimetry` on `PATH`.

No task data ever goes into the repository. Tasks, estimates and the event journal live in `ESTIMETRY_HOME` if set, else in `$XDG_DATA_HOME/estimetry/`, else in `~/.local/share/estimetry/`; the paths below name the last.

### Flags

| Flag | Meaning |
|---|---|
| `--tools <ids>` | AI tools, comma-separated: `claude-code` (alias `claude`), `codex` (alias `openai-codex`) |
| `--flow <id>` | `openspec` or `none`; detected by default (`openspec/` in the root means OpenSpec) |
| `--share <mode>` | `none`, `calibration` or `cards`; only saved for now |
| `--track-commits` / `--no-track-commits` | install or remove the git hook |
| `--shared-hooks` / `--no-shared-hooks` | install for the whole team or for yourself only |
| `--trust-hooks` / `--no-trust-hooks` | trust the hooks in tools that ask for it (Codex) and let the task commands run outside their sandbox; asked in a terminal, not done without one |
| `--force` | overwrite generated skills you have edited |
| `--no-interactive` | do not ask questions |
| `--json` | print the report as JSON |

A repeated run keeps what is installed: once the git hook or the shared install is in place, `estimetry init` without flags leaves it so. To undo it, run `estimetry init --no-track-commits` or `estimetry init --no-shared-hooks`.

### Good to know

- **Your edits to generated skills are kept.** Every generated skill carries `metadata.generatedBy` and a hash of its content. If you edit one, init keeps your version and reports it as `skipped`; `--force` overwrites it. A file of the same name that estimetry did not create is never touched.
- **Codex runs a hook only once you trust it, and the agent's commands in a sandbox.** Neither the CLI nor the VS Code extension of Codex always asks, so the hooks may stay silent. In a terminal init asks whether to trust them; with yes (or `--trust-hooks`) it records the trust in `~/.codex/config.toml`, as `/hooks` in Codex would, and adds a rule that lets the task commands write to the store of estimetry without asking: the sandbox allows writes only inside the project. `init`, `upgrade` and `rebuild` stay outside the rule; `close` and `renegotiate` are in it, so the agent closes a task without a prompt of Codex, only after you agree in the conversation. The rule is yours even with a shared install, and it is also the mark of your consent: `emt upgrade` trusts again the hooks it changes while the rule is there, and `--no-trust-hooks` takes it away (the trusts Codex keeps stay; take them back in `/hooks`). Without a terminal nothing is trusted unless you pass `--trust-hooks`. A `config.toml` with an inline or dotted `hooks` table or a multi-line string is not changed: then trust the hooks in `/hooks`. The rule allows `emt` by name: keep project directories (direnv `./bin`, `node_modules/.bin`) out of your `PATH` in Codex, or the agent could put an `emt` of its own there. `emt status` warns while they are not trusted.
- **Personal and shared Codex hooks together run twice.** Codex adds up the hooks of every file. The fact stays right, since repeated events are dropped, but init warns and you may remove the estimetry hooks from `~/.codex/hooks.json`.
- **Codex may copy Claude Code settings.** Its migration of Claude Code settings (hooks, skills) can bring the Claude Code hooks of estimetry into Codex. Set up Codex with `estimetry init --tools codex` instead, and remove such copies.
- **A rewritten hook is yours.** estimetry recognises its hooks by the command it writes: the paths of the installation that fall back to `estimetry hook claude-code` (or `hook codex`), or that prefix alone. If you change that command, init treats the hook as yours and adds its own next to it.
- **`settings.local.json` may not be ignored by git.** Claude Code adds `**/.claude/settings.local.json` to your global git excludes only when it writes that file itself. If init creates it and git does not ignore it, init offers to add the same line. With `--no-interactive` it only warns.
- **Hooks run the installation that ran `init`.** `npm install -g` under the same Node.js replaces it in place. After installing estimetry under another Node.js, or removing the one that ran `init`, run `emt upgrade`: until then the hooks run the old installation or fall back to `estimetry` on `PATH`. Run through `npx`, or on Windows, init writes no paths, and the hooks need `estimetry` on `PATH`. The hooks also keep the data directory of that `init` unless `ESTIMETRY_HOME` is set where they run: an `init` with a temporary `ESTIMETRY_HOME` sends the hooks of the project there too.

## Estimating a task

Ask the agent how long a task will take, or run `/emt-estimate`. Before it names any number, the agent:
1. agrees with you on the task type and the technologies the task really touches;
2. sketches the parts of the plan and runs `emt similar` — closed tasks like this one, with their estimates, fact, extra work and lessons;
3. runs `emt calibrate` — your coefficients and the one the estimate may apply;
4. shows the estimate by parts with what it rests on, and saves it with `emt estimate save` only after you approve it.

```sh
emt similar --type feature --stack typescript,node --hours 8
emt calibrate --type feature --stack typescript,node
emt calibrate --type feature --revise     # for a revision of a task in progress
```

- **Similarity** weighs the shared technologies (half), the type of the first estimate and, with `--hours`, the size. Each task shows what its similarity is made of. Without `--stack`, the stack of the project counts.
- **The coefficient** comes from the first closed task. It is the median of fact over estimate, shrunk towards 1 with the weight n / (n + k), `k` being `calibration.shrink` (2 by default): one task weighs ⅓, two ½, six ¾. The slices form a chain: all your tasks, the technology of the query with the most tasks, the task type. Each is shrunk towards the one above by the tasks no deeper slice holds, so every task counts once, and the deepest one applies. `emt calibrate` names the slice, the number of tasks and the weight; below 50% the agent tells you the coefficient is still cautious.
- **The pessimistic coefficient**, `c · e^(ln 2 / √n)`, keeps a reserve while the tasks are few; while your estimates run high (`c < 1`) it is at most 1.
- **Without calibration** the estimate is only when no task is closed yet, every closed task is left out or has no estimate, there are fewer than your `calibration.minTasks`, or some cards come from a newer estimetry. `emt calibrate` says which, and the agent tells you.
- **A calibrated estimate** multiplies the optimistic and most likely hours of every part by the coefficient and the pessimistic hours by the pessimistic coefficient, and records both (`calibrated: true`, `calibration.coefficient`, `calibration.pessimistic`), so the next coefficient is computed from the estimate before it. A reserve goes only into the pessimistic hours, on top of that: extra work you absorbed is already in the coefficient.
- **Nothing is written** by `emt similar` and `emt calibrate`; `calibration.json` is updated by closings and `emt rebuild`.
- **A changed email.** Calibration is personal, by `author.id` in `config.yaml`. List earlier ids so that their cards stay yours:

  ```yaml
  author:
    id: new@example.com
    aliases: [old@example.com]
  ```

## Measuring a task

Once a task is started (`emt start`), the hooks of Claude Code and Codex record its sessions into the task's journal; sessions of both tools may serve one task. `emt status` shows the fact measured so far: the time of the agents, your own time, and how certain the numbers are.

### What counts

- **Agent time** — while the main agent works on a turn or a subagent runs, including tools that take a while.
- **Your time** — while the session is yours: reviewing results and writing the next prompt. Pauses longer than the idle threshold do not count.
- **Not counted** — commands left running in the background after the agent finished its turn (`run_in_background`, or a subagent waiting for its own background job). The machine works then, not the agent.

### How certain the fact is

Some stretches are decided by a rule, not by an event: a silence of 20 minutes after the agent answered may be you reviewing the result, or you away. `emt status` shows the range the fact lies in:

```
fact         29h 43m of 58h 30m (51%)
uncertainty  27h 53m – 34h 0m (21% of the fact, above the 5% target)
```

- **The lower bound** leaves out the doubtful stretches the rules counted: silences between half the threshold and the threshold, tools that ran longer than twice the threshold, the start of a turn a session joined midway.
- **The upper bound** adds the doubtful stretches the rules left out: pauses up to twice the threshold, the tail of a turn or subagent that never reported its end, long waits that ended without a duration.

Estimates and calibration compare with the fact itself; the range only tells how far it could move. Most of it is usually your own silences after a finished turn: nothing records whether you worked then, so it stays open.

### Session logs, tokens and cost

Claude Code keeps a log of every session. estimetry reads it when a session ends (also on `/clear` and `/resume`) and before a task closes, and keeps in the task's journal only what it needs:
- when the agent's turns and subagents began and ended: a turn whose end the hooks missed ends where the log ends it, and a session that joined midway starts its turn where the log starts it;
- tokens by model, with their times, and the session's total cost.

The texts of the log — prompts, answers, tool inputs and outputs, descriptions and types of subagents — are never read into the journal.

`emt status` and the card show the tokens of the task and its cost, with how many of its sessions had a log. When only part of a session's tokens belongs to the task (the session began before `emt start`, or served another task too), the task gets the matching share of the session's cost, weighing each kind of token by its price relative to an input token, and the cost is marked approximate.

The cost is the total Claude Code itself records in the session log, at API prices. On a subscription it is not what you pay: read it as a measure for comparing tasks with each other, not as spending.

Sessions that ended before you installed this version are read when the task closes. Claude Code deletes logs after 30 days; for longer tasks raise `cleanupPeriodDays` in its settings.

**Codex** keeps a rollout of every session in `~/.codex/sessions/`. estimetry reads it in the same way: turns, subagents and tokens by model. Codex records no cost, so its sessions count in tokens only. The cost of a task then stands for its Claude Code sessions, and the status says by how many: `cost from 1 of 2 sessions`, or `not reported` when there are none. Codex compresses rollouts older than a week, and those are not read; the end of a session imports its rollout long before that. The internal subagents of Codex (such as the review of commands before you approve them) leave no hooks and are not counted.

### Which task a session serves

- **One task in progress** — a new session does not bind to it by itself. At the start of the session the agent gets the task and the session id and asks you whether the session works on it. If it does, the agent runs `emt attach <task> --session <id>`. Until then the session's time is kept in a journal of the project; once attached, its work since the task started counts.
- **Several tasks in progress** — the agent gets the session id at the start of the session and asks you which task it is. It then runs `emt attach <task> --session <id>`. For the first task of the session, its work since the task started counts too. The same command switches a running session to another task; the time before and after the switch goes to the right task.
- **No task in progress** — the session's time is kept in a journal of the project and counts for no task. Start a task, even with `emt start --at "<when you began>"`, and the session binds to it by itself: it saw the task started. The session's work since the start moves into it.
- **Work outside the plan** — a session bound to a task may tick items of a change that is neither a group of the task's estimate nor named by its extra work (`emt extra --change`). Then the agent asks you on the next prompt. If the work is part of the task, it records it with `/emt-extra`. If it is separate work, it starts a task for it and attaches the session there with `emt attach <task> --session <id>`. It asks once per change, and nothing moves by itself: the time already spent stays in the task.

### Restarts and parallel sessions

The hooks find the project by the directory the AI tool runs in, not by the session id. In Codex a session begins with its first prompt, not when Codex starts: Codex tells the hooks of a session only then.

- **After a restart** (VS Code, a crash, a reboot) the new session has a new id and binds again by the rules above: answer the agent whether it works on the task in progress, or which one of several it is. Once attached, the work the new session did since the task started counts too.
- **A turn cut off by a crash** gets no end. Its tail is closed by the idle threshold and shows as uncertainty (`± …` in `emt status`). The time between the crash and the restart does not count.
- **Two sessions on one task** both write into its journal. Overlapping agent time counts once, so the fact is shorter than the work of both agents together. Switch on parallel mode (`emt parallel on --agents 2`): calibration then uses the sequential equivalent, the sum of the agents' work.
- **Two sessions on two tasks** each serve their own task after `emt attach`. A commit goes to the task of the session active last: the git hook does not know which session made it. When both commit at the same moment, one commit may land in the other task. This affects only the code volume of the card, not the time.
- **A commit of a session without a task** (not attached yet, or let go by closing) goes to no task, even with one task in progress. A commit with no active session, from a terminal, goes to the only task in progress. A commit without a task is still found at closing, if it is yours and reachable from `HEAD`, so the code volume is not lost.

### Code in another working copy or repository

The agent may run in one repository, where the OpenSpec artifacts are, and write code elsewhere.

- **Time and plan progress** are not affected: time goes to the task of the session, and the plan is read where the artifacts are.
- **A git worktree** of a registered working copy belongs to its project, with or without a committed `.estimetry/config.yaml`: a task started in the worktree is a task of that project, and a session opened in the main working copy sees it. Another clone without the config is a project of its own.
- **The plan of a task kept in a worktree** is read in the working copy that holds its changes (the groups of its estimate and of every revision of it) — where they moved last when copies differ — even when the session runs in the main working copy: the percent done, the completion of a change, checkpoints and the code volume at closing. A worktree without its own `.estimetry/config.yaml` takes the flow of the other working copies of the project.
- **Commits in a worktree** are recorded into the task: worktrees share the git hooks of the repository (with `init --track-commits`). The code volume is measured at closing in the working copy of the task, wherever `emt close` runs: the commits reachable from its `HEAD` and its uncommitted changes. Uncommitted changes of other worktrees are not seen.
- **Another repository** belongs to the task only when you add it: run `estimetry init --track-commits` and `emt attach <task>` in it. Then its commits are recorded and its code is measured at closing.

The code volume is a self-check only: it never changes the fact or the coefficients.

### Checkpoints

Every 20 minutes of work a checkpoint records the state of the plan (the checkboxes of OpenSpec `tasks.md`), `HEAD` and the uncommitted changes, all of the working copy of the task. It runs only in background hooks. Set the interval in `~/.local/share/estimetry/config.yaml`:

```yaml
measurement:
  checkpointMinutes: 20   # 10 to 30
```

After a checkpoint, the agent is reminded with your next prompt to record work outside the plan with `/emt-extra`.

### Plan progress

`emt status` also shows how much of the plan is done:

```
plan            51% done by changes (58h 30m of 58h 30m in groups)
  not started   close-retro-cards, estimate-mode
changes         4 done, last hooks-and-flows 2026-11-01 (approx.)
```

- **Parts are linked by `group`.** A part of the estimate whose `group` is the name of an OpenSpec change is linked to that change, in any project of the task. An archived change counts as 100% done, an active one by its checked boxes, a change not created yet as 0%. The percent is weighted by the most likely hours of the linked parts.
- **The plan of a task** is its active changes plus the archived ones dated no earlier than the day before the task started. An older archive with the same name belongs to earlier work.
- **Groups without a change** are listed as `not started`, as `possible typo` when a change has a similar name, or as `archived before start`.
- **Without groups** (or without an estimate) the plan is counted by the checkboxes of all its changes and marked as not linked to the estimate.
- **Not tracked** when the project's flow is `none` or unknown, the project has no `.estimetry/config.yaml`, or it is not on this machine. For a task in several projects, the percent counts the projects estimetry can read and lists the others under `not tracked`: their groups may look not started although they are done.
- **Several working copies** of a project (worktrees, clones): the plan is read in the working copy of the task, the one that holds its changes (see [Code in another working copy or repository](#code-in-another-working-copy-or-repository)); without such a copy, in the one you work in.

A change is completed when its directory appears in the archive, however it got there: `openspec archive`, a skill moving it, or you in a terminal. The next hook call of a session bound to the task records it, with the time of the move. Changes already archived when estimetry first looks at a task are recorded with their date only, marked `(approx.)`. A change moved back out of the archive no longer counts as completed. The start of a session shows the percent too (`plan 51% done`), and `emt parallel on` records it.

## Revising the estimate

Once a task is started, its estimate is the plan the fact is compared with, and `emt estimate save` refuses to change it. When the plan turns out wrong but the scope and deadline stay — a design error, something the analysis missed — revise it:

```sh
emt estimate revise plan2.yaml --reason "design was wrong" --category missed-analysis --spent exclude --lost-from "2026-11-02 10:00"
```

`emt task show <task>` gives the parts of the estimate in force (with `--json`, in the format of an estimate file): start the new one from them.

- `--spent include` — the work so far counts toward the new estimate.
- `--spent exclude` — the work since `--lost-from` (by default since the start or the previous revision) up to the revision (`--at`, by default now) was thrown away. It is not deleted: `emt status` shows it apart as lost and compares only the counted fact with the new estimate.
- `--covers <id>` — extra work already recorded for the same loss, so the loss is not counted twice. Only with `--spent exclude`, and an extra work can be covered by one revision only. The command lists the extra work recorded in the window, with ids, so you can name it.
- Archived changes of the thrown-away work leave the plan: they give no percent, no completion and no proposal to close. A change archived again later counts as usual.

The first estimate stays in the journal and in the card: calibration compares the whole fact with it, so a late revision cannot make an estimate look right. The revised estimate is measured too, against the counted fact (see [Calibration](#calibration)). If the customer agreed to more scope or time, use `emt renegotiate` instead.

## Closing a task

A task closes only when you agree. When a change of the task moves into the archive, the agent gets a note on your next prompt and asks whether it was the last one and whether to close the task. The same happens once when every change of the estimate has all its checkboxes ticked, even before they are archived; it happens again only after the plan has gone below 100% (a revision added parts) and is done again. The agent never closes the task by itself.

```sh
emt close            # shows the fact and the plan, then asks
emt close --yes      # without a terminal (an agent): only after you agreed
emt close --at "2026-11-02 18:00"   # the work ended earlier
emt close --abandoned               # the task was dropped; it is not used for calibration
```

Closing records the code volume and the plan, ends parallel mode, and lets the sessions of the task go: a session that closed a task does not move to another task by itself. At its next start the agent asks you about the tasks in progress, or you run `emt attach <task> --session <id>`.

Then hold the retro with the agent (`/emt-retro`): why the fact differs from the estimate and one lesson for next time.

```sh
emt retro --reason "manual-testing: two devices instead of one" --reason "API docs were outdated" --lesson "plan manual testing per platform"
```

A reason that starts with the id of an estimate part (`manual-testing:`) is about that part. Running `emt retro` again replaces the retro.

- **More work agreed with the customer.** `emt renegotiate "Payments v2" --description "refunds added"` closes the task as it is and creates a new task for the rest, linked to it. Estimate and start the new task as usual.
- **Closed by mistake.** `emt reopen T-3` opens the task again; its card goes away until the next closing.
- **Manual time of a part.** `emt manual 40m "testing on device" --part manual-testing` counts the time toward that part of the estimate.
- **Closed tasks** are listed with `emt task list --closed`; `emt task show T-3` shows the card.

### The card

Every closed task gets a card in `~/.local/share/estimetry/cards/<task>.yaml`, about 50 lines. It holds:
- the estimate and the fact, also by parts of the estimate;
- extra work and parallel mode;
- the code volume, as lines of production code, tests, config and docs;
- the retro.

Time is split between parts by the checkboxes their changes closed between checkpoints. Time no part can claim is shown as `unattributed`.

A revised task keeps both estimates: `estimate` and `parts` are the first estimate, `currentEstimate` and `currentParts` the one in force at the closing. The card also lists every revision with the work its window lost and how much was counted when it was made, and gives the counted fact next to the whole one. Time is split between the parts of the current estimate from the moment of the last revision; what was counted before it is shown as `before revision`. Extra work named in `--covers` is listed apart, as covered by the revision.

The code volume counts the task's recorded commits still reachable from `HEAD`, plus what is not committed. Without recorded commits it counts your commits since the task started. Generated files (lock files, `*.g.dart`, `dist/` and the like) are left out. Lines are only a self-check: they never change the fact or the coefficients.

Names, descriptions and the retro sit in a separate `text` section of the card, apart from the numbers.

### Calibration

`calibration.json` holds your coefficients, computed from your cards:
- fact over estimate, overall, by task type and by technology (median, mean, number of tasks);
- the share of extra work by category, and how much scope renegotiations added;
- how well the code volume was forecast;
- which kinds of parts run over.

Every slice has a weight, n / (n + k), next to its median and mean (see [Estimating a task](#estimating-a-task) for how the coefficient is built from them):

```json
{
  "schemaVersion": 3,
  "minTasks": 1,
  "shrink": 2,
  "authors": {
    "you@example.com": {
      "tasks": 4,
      "ratio": {
        "overall": { "n": 4, "median": 0.5, "mean": 0.55, "weight": 0.667 },
        "byType": { "feature": { "n": 3, "median": 0.6, "mean": 0.62, "weight": 0.6 } }
      }
    }
  }
}
```

**Settings.** Two settings in `config.yaml` of the data directory (`~/.local/share/estimetry/`, see [Setting up a project](#setting-up-a-project-estimetry-init) for `ESTIMETRY_HOME` and `XDG_DATA_HOME`) decide how soon calibration starts and how strongly it acts:

```yaml
calibration:
  minTasks: 1   # a slice counts from this many closed tasks; below it in all your tasks, no coefficient
  shrink: 2     # k in n / (n + k): larger is more cautious, 0 applies the median as it is
```

Setting `minTasks` without `shrink` means `shrink: 0`: a threshold you chose yourself keeps the coefficient it gave.

**What to expect.** Say every closed task took half of its estimate (fact over estimate 0.5), all of one type and technology. The coefficient and the pessimistic coefficient after 1, 3, 5 and 10 closed tasks (— is without calibration):

| Settings | 1 task | 3 tasks | 5 tasks | 10 tasks |
|---|---|---|---|---|
| default: `minTasks: 1`, `shrink: 2` | ×0.79 / ×1.00 | ×0.66 / ×0.98 | ×0.61 / ×0.83 | ×0.56 / ×0.70 |
| faster: `shrink: 1` | ×0.71 / ×1.00 | ×0.59 / ×0.89 | ×0.56 / ×0.77 | ×0.53 / ×0.66 |
| more cautious: `shrink: 5` | ×0.89 / ×1.00 | ×0.77 / ×1.00 | ×0.71 / ×0.96 | ×0.63 / ×0.78 |
| later start: `minTasks: 3`, `shrink: 2` | — | ×0.66 / ×0.98 | ×0.61 / ×0.83 | ×0.56 / ×0.70 |
| as in 0.2: `minTasks: 5` | — | — | ×0.50 / ×0.68 | ×0.50 / ×0.62 |
| the median as it is: `shrink: 0` | ×0.50 / ×1.00 | ×0.50 / ×0.75 | ×0.50 / ×0.68 | ×0.50 / ×0.62 |

- The coefficient moves from 1 towards your median as tasks close; `shrink` sets how fast. The pessimistic coefficient stays at 1 while there is little experience and comes down to the coefficient with it.
- When your estimates run low, nothing caps the pessimistic coefficient: with fact over estimate 1.5 the default gives ×1.14 / ×2.29 after one task and ×1.40 / ×1.75 after ten.
- With tasks of several types and technologies the coefficient comes from the chain of slices: the tasks of the type weigh by their number, your other tasks fill in the rest of the weight, and what is still missing stays at 1.
- `minTasks: 5` gives the coefficient of earlier versions wherever they gave one, with two differences. When neither the type nor a technology has 5 tasks, the median of all your tasks applies, where earlier versions gave none. The pessimistic hours are multiplied by the pessimistic coefficient, not by the coefficient, so they keep a reserve earlier versions did not give.

**Seeing them.** The second line of `emt calibrate` names the settings in force, and says when they are the defaults: `Settings: calibration.minTasks 1, calibration.shrink 2 (the defaults); see emt help calibrate.` `emt calibrate --json` has them as `minTasks` and `shrink`.

**Changing them.** Edit `config.yaml` and run `emt calibrate --type <type> --stack <a,b>`: it computes from your cards at once and names the coefficient, the slice, the number of tasks and the weight. Estimates already saved keep their coefficient. `calibration.json` follows at the next closing or with `emt rebuild`, which also rewrites a `calibration.json` of an earlier schema.

Tasks in parallel mode count with their sequential equivalent. Abandoned tasks and tasks with manual time only are left out.

Revised tasks give two accuracies:
- the main coefficient compares the whole fact with the **first** estimate, by the type of that estimate: that is the number the PM got;
- `revised` compares the counted fact with the **current** estimate: how good the estimate made at the revision was, and how far into the work revisions usually come;
- `revisions` shows, by task type, category and `--spent`, how much revisions grow the estimate and how much work they throw away.

The parts of a revised task count only if no more than 5% of its counted fact was spent before the revision. Tasks with `--spent exclude` stay out of the code volume and lines per hour: rolled back lines say nothing about the size of the task.

`emt rebuild` rebuilds task snapshots, cards and `calibration.json` from the journals, for example after an upgrade changed a formula.

### What is never stored

The journal keeps when things happened, not what was said or done: no prompt texts, no tool inputs or outputs, no commands, no commit messages. Commits are recorded as their hash, parents, `patch-id` and lines per file. From session logs it keeps times, token counts by model and the cost; a log that cannot be read leaves only a code in `errors.log`.

### After upgrading estimetry

Run `emt upgrade` once, from any directory. It sets estimetry up again in every working copy of every registered project on this machine (worktrees included), each with the choices it already has: tools, flow, a personal or shared install, the commit hook. It shows what will change and asks first; without a terminal it needs `--yes`. A copy where estimetry was never set up is skipped, and so is one that is not on this machine. With a shared install the plan warns that the files it changes are committed by the project. To update a single project instead, run `emt init` inside it.

Until then the hooks keep working: an update under the same Node.js replaces the installation they run; only what `init` wrote is old — the hook settings in each project, the skills and, with a shared install, the reminder in `CLAUDE.md` or `AGENTS.md`. Codex asks to trust its hooks again after `emt upgrade` changes them. At the start of a session in a project set up by an older version, the agent is told to suggest `emt upgrade`; it never runs it on its own.

Update every installed copy of estimetry at once. Cards written by an older version are rebuilt from the journals on the next closing, `emt task show` or `emt rebuild`. A newer card stops an older estimetry from rewriting `calibration.json` and is reported instead; versions before this check skip such cards silently, so close no task with them.

## Command reference

Every command and flag, by stage, as `emt --help` lists them. `estimetry` and `emt` are the same command.

<!-- commands:start: generated from the CLI by `npm run docs:commands` -->

### Setup

- **`emt init`** — set up estimetry in this project: hooks, skills and commands of the AI tool, project config
  - `--tools <ids>` — AI tools, comma-separated: claude-code, codex (default: installed, else found on this machine)
  - `--flow <id>` — development process: openspec or none (default: detected)
  - `--share <mode>` — sharing with the team: none, calibration, cards
  - `--track-commits` — install a git post-commit hook
  - `--no-track-commits` — remove the git post-commit hook
  - `--shared-hooks` — install for the whole team, into files the project commits
  - `--no-shared-hooks` — install for yourself only (default)
  - `--trust-hooks` — trust the hooks in tools that ask for it (Codex) and let its task commands run outside their sandbox
  - `--no-trust-hooks` — trust nothing, take away the rule for the task commands (without either flag: kept as it is)
  - `--force` — overwrite generated skills you have edited
  - `--no-interactive` — do not ask; use flags and defaults
- **`emt upgrade`** — after updating estimetry: set it up again in every project on this machine, each with its own choices
  - `--yes` — the user has already agreed (needed without a terminal)
- **`emt rebuild [task]`** — rebuild task snapshots, cards and calibration.json from the journals

### Tasks and estimates

- **`emt task new <title>`** — create a task in the current project
  - `--type <type>` — task type: feature, integration, bugfix, refactor, infra, migration, research
  - `--ticket <key>` — key of the ticket in an external tracker
- **`emt task list`** — list tasks of the current project
  - `--all` — list tasks of all projects
  - `--closed` — include closed tasks
- **`emt task show <task>`** — show a task
- **`emt similar`** — find closed tasks like a new one: their estimates, fact, extra work and lessons
  - `--type <type>` — task type of the new task
  - `--stack <labels>` — comma-separated technologies the task touches; defaults to the stack of the project
  - `--hours <hours>` — preliminary most likely hours of the new task, before calibration
  - `--limit <n>` — how many tasks to show (default: "5")
- **`emt calibrate`** — show your coefficients for a type and a stack, and the one an estimate may apply
  - `--type <type>` — task type of the task being estimated
  - `--stack <labels>` — comma-separated technologies the task touches; defaults to the stack of the project
  - `--revise` — for a revision of a task in progress: the coefficient of estimates made during work
- **`emt estimate save <file>`** — make an estimate file the plan of a task (allowed until work starts)
  - `--task <id>` — task id; defaults to the only new or estimated task of this project
- **`emt estimate revise [file]`** — revise the plan of a task in progress: the old estimate stays, the new one is compared with the counted fact
  - `--reason <text>` — why the plan changed: a short summary agreed with the user
  - `--category <category>` — new-requirement, missed-analysis, rework or environment
  - `--spent <policy>` — include: work so far counts; exclude: work in the lost window was thrown away
  - `--lost-from <time>` — with exclude: when the work started going the wrong way (ISO 8601 or "YYYY-MM-DD HH:MM")
  - `--covers <id>` — id of extra work that describes the same loss; repeat for several
  - `--at <time>` — when the new estimate starts to hold; defaults to now
  - `--task <id>` — task id; defaults to the only task in progress in this project
  - `--repair` — write the missing plan snapshot of the last revision

### Measuring

- **`emt start [task]`** — start work on a task; from now on its effort is recorded
  - `--at <time>` — backdate the start (ISO 8601 or "YYYY-MM-DD HH:MM"), for work begun earlier
- **`emt attach <task>`** — connect a task to the current project (for tasks that span several repositories)
  - `--session <id>` — also bind this session of the AI tool to the task (the agent runs it once you name the task of the session)
- **`emt manual <duration> <description>`** — record time the hooks did not see: your work outside agent sessions, or agent work with --agent
  - `--at <time>` — when the work ended (ISO 8601 or "YYYY-MM-DD HH:MM"); merges with measured time
  - `--agent` — agent time, e.g. work done before estimetry was installed
  - `--task <id>` — task id; defaults to the only task in progress in this project
  - `--part <id>` — id of the estimate part the time belongs to, e.g. manual-testing
- **`emt extra <description>`** — record work outside the estimated plan
  - `--category <category>` — one of: new-requirement, missed-analysis, rework, environment (required)
  - `--time <duration>` — your guess of what it cost; does not change the fact
  - `--lines <n>` — lines of code it took
  - `--change <name>` — change it belongs to
  - `--task <id>` — task id; defaults to the only task in progress in this project
- **`emt parallel on`** — switch parallel mode on; records how much of the budget is spent
  - `--reason <text>` — why the work goes parallel
  - `--agents <n>` — number of agents
  - `--parts <ids>` — comma-separated ids of the estimate parts done in parallel
  - `--task <id>` — task id; defaults to the only task in progress in this project
- **`emt parallel off`** — switch parallel mode off
  - `--task <id>` — task id; defaults to the only task in progress in this project
- **`emt status [task]`** — show the fact of a task so far: agents, you, uncertainty, and the estimate
  - `--json` — print JSON (durations in minutes)

### Closing

- **`emt close [task]`** — close a task after the user agreed; then run `emt retro`
  - `--at <time>` — when the work ended (ISO 8601 or "YYYY-MM-DD HH:MM"); defaults to now
  - `--abandoned` — the task was dropped: it is not used for calibration
  - `--yes` — the user has already agreed to close it (needed without a terminal)
- **`emt reopen <task>`** — open a task closed by mistake
- **`emt retro [task]`** — record why the fact differs from the estimate, and one lesson
  - `--reason <text>` — a reason, optionally "<part id>: <text>"; repeat for several (required)
  - `--lesson <text>` — one lesson for the next estimate (required)
- **`emt renegotiate <title>`** — the customer agreed to more work: close the task as it is and start a new one for the rest
  - `--task <id>` — the task being renegotiated; defaults to the only task in progress in this project
  - `--description <text>` — what changed; defaults to the title
  - `--category <category>` — category of the extra work, new-requirement by default
  - `--type <type>` — type of the new task; defaults to the type of the original
  - `--at <time>` — when the original work ended; defaults to now
  - `--yes` — the user has already agreed (needed without a terminal)

### General options

- `-v, --version` — output the version number
- `-h, --help` — display help for command
- `--json` — print JSON; most commands have it

<!-- commands:end -->
