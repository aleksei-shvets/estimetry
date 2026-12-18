import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cliSandbox, type CliSandbox } from '../support/cli.js';
import { StorageLayout } from '../../src/infrastructure/fs/storage-layout.js';
import { YamlCheckpointState } from '../../src/infrastructure/persistence/yaml-session-store.js';
import { SessionId } from '../../src/domain/measurement/session-id.js';

let cli: CliSandbox;
let repo: string;

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: cli.env }).trim();
const emt = (...args: string[]) => cli.run(args, repo);

/** A hook call the way Claude Code makes it: stdin closed after the JSON payload. */
function hook(event: string, payload: Record<string, unknown> = {}, session = 's1') {
  const result = spawnSync(process.execPath, [join(cli.bin, 'estimetry'), 'hook', 'claude-code', event], {
    cwd: repo,
    env: cli.env,
    input: JSON.stringify({ session_id: session, cwd: repo, prompt_id: 'p-1', hook_event_name: event, ...payload }),
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  return result.stdout.trim() === '' ? undefined : (JSON.parse(result.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
}

const journalLines = (name: string) => {
  const file = join(cli.home, 'events', name);
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { type: string; data: Record<string, unknown> }) : [];
};
/** What the background git hook left behind, for the message of a failed expectation. */
const gitHookTrace = () => {
  const errors = join(cli.home, 'errors.log');
  const hookFile = join(repo, '.git', 'hooks', 'post-commit');
  return [
    `errors.log: ${existsSync(errors) ? readFileSync(errors, 'utf8') : '(none)'}`,
    `post-commit: ${existsSync(hookFile) ? readFileSync(hookFile, 'utf8') : '(none)'}`,
    `journal: ${journalLines('T-1.jsonl').map((e) => e.type).join(', ')}`,
  ].join('\n');
};
const RECORDS = new Set(['checkpoint.recorded', 'commit.recorded', 'plan.started']);
const activity = (task: string) => journalLines(`${task}.jsonl`).filter((e) => !e.type.startsWith('task.') && !RECORDS.has(e.type));

beforeEach(async () => {
  cli = cliSandbox();
  repo = cli.repo('api');
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.email', 'dev@example.com');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
  expect((await emt('init', '--no-interactive')).code).toBe(0);
});

describe('hooks write the journal of the session’s task', () => {
  it('a turn with a tool lands in the task started while the session watched, with context at the start and no prompt text', async () => {
    expect(hook('UserPromptSubmit', { prompt: 'hello' })).toBeUndefined();
    await emt('task', 'new', 'Payments');
    await emt('start');
    expect(hook('SessionStart', { source: 'startup' })).toMatch(/^estimetry: before you name an effort or a deadline for a task, run \/emt-estimate\.\nestimetry: task T-1 "Payments"/);
    expect(hook('UserPromptSubmit', { prompt: 'deploy with password hunter2' })).toBeUndefined();
    hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'tu-1', tool_input: { command: 'echo hunter2' } });
    hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'tu-1', duration_ms: 12, tool_response: { stdout: 'hunter2' } });
    hook('Stop');
    expect(activity('T-1').map((e) => e.type)).toEqual(['session.bound', 'session.started', 'turn.started', 'tool.started', 'tool.used', 'turn.ended']);
    expect(readFileSync(join(cli.home, 'events', 'T-1.jsonl'), 'utf8')).not.toContain('hunter2');
    expect(journalLines('T-1.jsonl').some((e) => e.type === 'checkpoint.recorded')).toBe(true);
    const status = JSON.parse((await emt('status', '--json')).stdout) as { agentTime: number };
    expect(status.agentTime).toBeGreaterThanOrEqual(0);
  });

  it('with two tasks the agent is asked to choose, and attach --session moves the session', async () => {
    await emt('task', 'new', 'Payments');
    await emt('start', 'T-1');
    await emt('task', 'new', 'Webhooks');
    await emt('start', 'T-2');
    const context = hook('SessionStart', { source: 'startup' });
    expect(context).toContain('emt attach <task> --session s1');
    expect(journalLines('unassigned/api.jsonl').map((e) => e.type)).toEqual(['session.started']);
    expect((await emt('attach', 'T-2', '--session', 's1')).code).toBe(0);
    hook('UserPromptSubmit', { prompt: 'go' });
    // The first task of the session: its start since T-2 started comes over from the journal without a task.
    expect(activity('T-2').map((e) => e.type)).toEqual(['session.bound', 'session.started', 'turn.started']);
    expect(activity('T-1')).toEqual([]);
    const refused = await emt('attach', 'T-9', '--session', 's1');
    expect(refused.code).toBe(1);
  });

  it('work done without a task counts after a backdated start', async () => {
    hook('UserPromptSubmit', { prompt: 'start' });
    hook('PostToolUse', { tool_name: 'Read', tool_use_id: 'tu-1', duration_ms: 3 });
    expect(journalLines('unassigned/api.jsonl')).toHaveLength(2);
    await emt('task', 'new', 'Late');
    await emt('start', '--at', new Date(Date.now() - 3_600_000).toISOString());
    // Within a minute of "no task" a background hook still writes without a task…
    hook('Stop');
    expect(activity('T-1')).toEqual([]);
    // …and the next prompt binds the session and copies everything since the start.
    hook('UserPromptSubmit', { prompt: 'next' }, 's1');
    expect(activity('T-1').map((e) => e.type)).toEqual(['session.bound', 'turn.started', 'tool.used', 'turn.ended', 'turn.started']);
  });

  it('a new session asks about the only task in progress, and attach --session counts it from its start', async () => {
    await emt('task', 'new', 'Payments');
    await emt('start');
    const context = hook('SessionStart', { source: 'startup' });
    expect(context?.split('\n')[1]).toBe(
      'estimetry: task T-1 "Payments" is in progress in this project, but this session is not counted for it. ' +
        'Ask the user whether this session works on it; if it does, run: emt attach T-1 --session s1',
    );
    hook('UserPromptSubmit', { prompt: 'go' });
    expect(activity('T-1')).toEqual([]);
    expect((await emt('attach', 'T-1', '--session', 's1')).code).toBe(0);
    expect(activity('T-1').map((e) => e.type)).toEqual(['session.bound', 'session.started', 'turn.started']);
  });

  it('a commit is recorded in the task by the background git hook', async () => {
    await emt('task', 'new', 'Payments');
    await emt('start');
    await emt('init', '--no-interactive', '--track-commits');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'work');
    const deadline = Date.now() + 10_000;
    while (!journalLines('T-1.jsonl').some((e) => e.type === 'commit.recorded') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(journalLines('T-1.jsonl').find((e) => e.type === 'commit.recorded')?.data, gitHookTrace()).toMatchObject({ sha: git(repo, 'rev-parse', 'HEAD') });
  });

  it('two commits in a row are both recorded, each by its own sha', async () => {
    await emt('task', 'new', 'Payments');
    await emt('start');
    await emt('init', '--no-interactive', '--track-commits');
    writeFileSync(join(repo, 'a.ts'), 'a\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'code');
    const first = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'archive');
    const second = git(repo, 'rev-parse', 'HEAD');
    const deadline = Date.now() + 10_000;
    const recorded = () => journalLines('T-1.jsonl').filter((e) => e.type === 'commit.recorded').map((e) => e.data['sha']);
    while (recorded().length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(recorded().sort(), gitHookTrace()).toEqual([first, second].sort());
  });

  it('init installs the background hooks asynchronous and keeps three synchronous', () => {
    const settings = JSON.parse(readFileSync(join(repo, '.claude', 'settings.local.json'), 'utf8')) as {
      hooks: Record<string, { hooks: { async?: boolean }[] }[]>;
    };
    const sync = Object.entries(settings.hooks).filter(([, groups]) => !groups[0]?.hooks[0]?.async).map(([event]) => event).sort();
    expect(sync).toEqual(['SessionEnd', 'SessionStart', 'UserPromptSubmit']);
  });

  it('stays silent in a directory that is not a project and logs a broken payload without its content', () => {
    const elsewhere = cli.repo('notes');
    const result = spawnSync(process.execPath, [join(cli.bin, 'estimetry'), 'hook', 'claude-code', 'Stop'], {
      cwd: elsewhere,
      env: { ...cli.env, CLAUDE_PROJECT_DIR: elsewhere },
      input: JSON.stringify({ session_id: 's9', cwd: elsewhere }),
      encoding: 'utf8',
    });
    expect({ code: result.status, out: result.stdout + result.stderr }).toEqual({ code: 0, out: '' });
    expect(existsSync(join(cli.home, 'errors.log'))).toBe(false);
    spawnSync(process.execPath, [join(cli.bin, 'estimetry'), 'hook', 'claude-code', 'Stop'], { cwd: repo, env: cli.env, input: 'token=hunter2', encoding: 'utf8' });
    const log = readFileSync(join(cli.home, 'errors.log'), 'utf8');
    expect(log).toContain('stdin is not JSON');
    expect(log).not.toContain('hunter2');
  });
});

/** A hook call the way Codex makes it: its own payload, no CLAUDE_PROJECT_DIR of its own. */
function codexHook(event: string, payload: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [join(cli.bin, 'estimetry'), 'hook', 'codex', event], {
    cwd: repo,
    env: { ...cli.env, ...env },
    input: JSON.stringify({ session_id: 'cx-1', cwd: repo, transcript_path: null, model: 'gpt-x', hook_event_name: event, ...payload }),
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  return result.stdout;
}

describe('Codex hooks write the journal of the session’s task', () => {
  it('a turn with a tool, context in the format of Codex with its skills, nothing printed on Stop', async () => {
    codexHook('UserPromptSubmit', { turn_id: 't0', prompt: 'hello' });
    await emt('task', 'new', 'Payments');
    await emt('start');
    const start = JSON.parse(codexHook('SessionStart', { source: 'startup' })) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(start.hookSpecificOutput.hookEventName).toBe('SessionStart');
    expect(start.hookSpecificOutput.additionalContext).toMatch(/^estimetry: before you name an effort or a deadline for a task, run \$emt-estimate\.\n/);
    expect(start.hookSpecificOutput.additionalContext).toContain('record it with $emt-extra.');
    codexHook('UserPromptSubmit', { turn_id: 't1', prompt: 'deploy with password hunter2' });
    codexHook('PreToolUse', { turn_id: 't1', tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'echo hunter2' } });
    codexHook('PostToolUse', { turn_id: 't1', tool_name: 'Bash', tool_use_id: 'c1', tool_response: 'hunter2' });
    expect(codexHook('Stop', { turn_id: 't1', last_assistant_message: 'hunter2' })).toBe('');
    const events = activity('T-1');
    expect(events.map((e) => e.type)).toEqual(['session.bound', 'session.started', 'turn.started', 'tool.started', 'tool.used', 'turn.ended']);
    expect(events.slice(1).every((e) => e.data['source'] === 'codex')).toBe(true);
    expect(readFileSync(join(cli.home, 'events', 'T-1.jsonl'), 'utf8')).not.toContain('hunter2');
  });

  it('a session of Claude Code and one of Codex count in the same task', async () => {
    await emt('task', 'new', 'Payments');
    await emt('start');
    await emt('attach', 'T-1', '--session', 's1');
    await emt('attach', 'T-1', '--session', 'cx-1');
    hook('UserPromptSubmit', { prompt: 'go' });
    codexHook('UserPromptSubmit', { turn_id: 't1', prompt: 'go' });
    const sessions = new Set(activity('T-1').filter((e) => e.type === 'turn.started').map((e) => `${String(e.data['source'])} ${String(e.data['session'])}`));
    expect(sessions).toEqual(new Set(['claude-code s1', 'codex cx-1']));
  });

  it('Claude Code and Codex on one store: the same question about the only task, about work outside its plan, and a done plan', async () => {
    const changes = join(repo, 'openspec', 'changes');
    const tick = (change: string, text: string) => {
      mkdirSync(join(changes, change), { recursive: true });
      writeFileSync(join(changes, change, 'tasks.md'), text);
    };
    mkdirSync(join(changes, 'archive'), { recursive: true });
    tick('own', '- [x] a\n- [ ] b\n');
    tick('fixes', '- [ ] c\n- [ ] d\n');
    expect((await emt('init', '--no-interactive', '--flow', 'openspec')).code).toBe(0);
    await emt('task', 'new', 'Payments');
    writeFileSync(
      join(repo, 'plan.yaml'),
      'schemaVersion: 1\ntype: feature\nparts:\n  - { id: own, name: own, group: own, hours: { optimistic: 1, likely: 2, pessimistic: 3 } }\n',
    );
    expect((await emt('estimate', 'save', 'plan.yaml')).code).toBe(0);
    await emt('start');
    const codexContext = (event: string, payload: Record<string, unknown>) =>
      (JSON.parse(codexHook(event, payload) || '{"hookSpecificOutput":{"additionalContext":""}}') as { hookSpecificOutput: { additionalContext: string } })
        .hookSpecificOutput.additionalContext;
    const same = (claude: string | undefined, codex: string) =>
      expect(codex.replaceAll('$emt-', '/emt-').replaceAll('cx-1', 's1')).toBe(claude);

    // The only task in progress: both are asked, neither is bound.
    const claudeStart = hook('SessionStart', { source: 'startup' });
    same(claudeStart, codexContext('SessionStart', { source: 'startup' }));
    expect(claudeStart).toContain('emt attach T-1 --session s1');
    await emt('attach', 'T-1', '--session', 's1');
    await emt('attach', 'T-1', '--session', 'cx-1');

    // The first checkpoint of each remembers the plan; then items of another change get ticked.
    const state = new YamlCheckpointState(new StorageLayout(cli.home));
    const due = () =>
      ['s1', 'cx-1'].map((id) => SessionId.parse(id)).forEach((id) => state.write(id, { ...state.read(id), lastAt: '2026-01-01T00:00:00.000Z' }));
    hook('PostToolUse', { tool_name: 'Read', tool_use_id: 'r1', duration_ms: 3 });
    codexHook('PostToolUse', { turn_id: 't1', tool_name: 'Bash', tool_use_id: 'c1' });
    hook('UserPromptSubmit', { prompt: 'go' });
    codexContext('UserPromptSubmit', { turn_id: 't2', prompt: 'go' });
    tick('fixes', '- [x] c\n- [ ] d\n');
    due();
    hook('PostToolUse', { tool_name: 'Read', tool_use_id: 'r2', duration_ms: 3 });
    codexHook('PostToolUse', { turn_id: 't2', tool_name: 'Bash', tool_use_id: 'c2' });
    const question = hook('UserPromptSubmit', { prompt: 'go' });
    expect(question).toContain('estimetry: this session is moving change fixes, which is not in the plan of task T-1.');
    same(question, codexContext('UserPromptSubmit', { turn_id: 't3', prompt: 'go' }));
    expect(hook('UserPromptSubmit', { prompt: 'go' })).toBeUndefined();

    // The plan of the task is ticked in full without an archive: one of the sessions is offered to close it.
    tick('own', '- [x] a\n- [x] b\n');
    due();
    hook('PostToolUse', { tool_name: 'Read', tool_use_id: 'r3', duration_ms: 3 });
    expect(hook('UserPromptSubmit', { prompt: 'go' })).toContain('estimetry: the plan of task T-1 is 100% done');
  });

  it('takes the project from the cwd of the payload, not from the CLAUDE_PROJECT_DIR of a Claude Code terminal', async () => {
    await emt('task', 'new', 'Payments');
    await emt('start');
    await emt('attach', 'T-1', '--session', 'cx-1');
    codexHook('UserPromptSubmit', { turn_id: 't1' }, { CLAUDE_PROJECT_DIR: cli.repo('other') });
    expect(activity('T-1').map((e) => e.type)).toContain('turn.started');
  });

  it('stays silent outside estimetry projects, where the hooks of the user also run', () => {
    const elsewhere = cli.repo('not-registered');
    const result = spawnSync(process.execPath, [join(cli.bin, 'estimetry'), 'hook', 'codex', 'PostToolUse'], {
      cwd: elsewhere,
      env: cli.env,
      input: JSON.stringify({ session_id: 'cx-2', cwd: elsewhere, tool_name: 'Bash', hook_event_name: 'PostToolUse' }),
      encoding: 'utf8',
    });
    expect(result).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect(existsSync(join(cli.home, 'errors.log'))).toBe(false);
  });
});
