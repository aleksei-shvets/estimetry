import { UpgradeNotice } from '../../../src/application/hooks/upgrade-notice.js';
import { InMemoryInstallVersions } from '../../support/in-memory-files.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryCloseProposals } from '../../support/closing-fakes.js';
import type { ActivityDraft, CommitHookAdapter, HookKind, HookSource } from '../../../src/application/contracts/hook-adapter.js';
import { gitHooks } from '../../../src/integrations/tools/git/git-hooks.js';
import { CommitRecords, CommitTask } from '../../../src/application/hooks/commit-records.js';
import { RecentSessions } from '../../../src/application/hooks/recent-sessions.js';
import { BindSession } from '../../../src/application/task/bind-session.js';
import { Checkpoints } from '../../../src/application/hooks/checkpoints.js';
import { ActivityRecorder } from '../../../src/application/hooks/activity-recorder.js';
import { PendingProposal } from '../../../src/application/hooks/pending-proposal.js';
import { PromptContext } from '../../../src/application/hooks/prompt-context.js';
import { ReceiveHook } from '../../../src/application/hooks/receive-hook.js';
import { ReceiveSessionHook } from '../../../src/application/hooks/receive-session-hook.js';
import { SessionEndImport } from '../../../src/application/hooks/session-end-import.js';
import { SessionStartContext } from '../../../src/application/hooks/session-start-context.js';
import type { SessionImportRequest } from '../../../src/application/task/import-session-logs.js';
import { SessionTask } from '../../../src/application/hooks/session-task.js';
import { SessionId } from '../../../src/domain/measurement/session-id.js';
import { ProjectId } from '../../../src/domain/project/project-id.js';
import { Author } from '../../../src/domain/shared/author.js';
import { InvalidValue } from '../../../src/domain/shared/domain-error.js';
import { Timestamp } from '../../../src/domain/shared/timestamp.js';
import { Task } from '../../../src/domain/task/task.js';
import { TaskId } from '../../../src/domain/task/task-id.js';
import { DEFAULT_TASK_TYPES, TaskType } from '../../../src/domain/task/task-type.js';
import { FakeAuthorProvider, FixedClock, FixedMeasurementSettings, RecordingErrorReporter, SequentialIdGenerator } from '../../support/fakes.js';
import {
  FakeGit,
  FakeHookAdapter,
  FakeProjectLocator,
  FakeProjectPlans,
  InMemoryCheckpointState,
  InMemorySessionBindings,
  RepositoryTaskStatusReader,
  plainImport,
} from '../../support/hook-fakes.js';
import { ListRegistry } from '../../support/in-memory-files.js';
import { InMemoryEventJournal, InMemoryTaskRepository } from '../../support/in-memory-repositories.js';
import { CheckpointSnapshot } from '../../../src/application/hooks/checkpoint-snapshot.js';
import { EventMetaSource } from '../../../src/application/shared/event-meta-source.js';
import { SessionWindow } from '../../../src/application/task/session-window.js';

const API = '/work/api';
const day = (hhmm: string) => `2026-10-27T${hhmm}:00.000Z`;

let tasks: InMemoryTaskRepository;
let journal: InMemoryEventJournal;
let bindings: InMemorySessionBindings;
let state: InMemoryCheckpointState;
let clock: FixedClock;
let settings: FixedMeasurementSettings;
let errors: RecordingErrorReporter;
let git: FakeGit;
let receive: ReceiveHook;
/** Another AI tool that calls skills with `$`: the core texts differ only in the names of skills. */
class DollarHookAdapter extends FakeHookAdapter {
  override readonly id = 'dollar-tool';
  override readonly aliases: readonly string[] = [];
  override skillRef(id: string): string {
    return `$${id}`;
  }
}
/** Another source of commits: the receiver takes it with no change of its own. */
const hgHooks: CommitHookAdapter = { kind: 'commit', id: 'hg', aliases: [], hookEvents: ['commit'], commitOf: () => ({}) };
let bind: BindSession;
let n = 0;

/** The session is attached to the task, as `emt attach <task> --session <id>` does after the user answered. */
function attached(task = 'T-1', session = 's1'): void {
  bind.bind(SessionId.parse(session), TaskId.parse(task), { id: ProjectId.parse('api'), root: API }, clock.now());
}

function startedTask(id: string, title: string, startedAt = day('09:00')): void {
  const meta = () => ({ id: `m-${++n}`, at: Timestamp.parse(day('09:59')), author: Author.of('dev@example.com') });
  const task = Task.create({ id: TaskId.parse(id), title, type: TaskType.of('feature', DEFAULT_TASK_TYPES), project: ProjectId.parse('api') }, meta());
  task.start(ProjectId.parse('api'), meta(), Timestamp.parse(startedAt));
  tasks.save(task);
}

const tool = (toolUseId: string): ActivityDraft => ({ type: 'tool.used', data: { toolUseId } });

interface CallOptions {
  session?: string;
  cwd?: string;
  transcript?: string;
  environment?: Record<string, string>;
}

function call(event: string, kind: HookKind, events: readonly ActivityDraft[] = [], options: CallOptions = {}) {
  return receive.execute({
    source: 'fake-tool',
    event,
    payload: JSON.stringify({ session: options.session ?? 's1', kind, events, ...(options.transcript === undefined ? {} : { transcript: options.transcript }) }),
    cwd: options.cwd ?? API,
    environment: (name) => options.environment?.[name],
  });
}

let checked: string[] = [];
let imports: SessionImportRequest[] = [];
let proposals: InMemoryCloseProposals;
let installs: InMemoryInstallVersions;

const types = (task: string) => journal.readActivity(TaskId.parse(task)).map((e) => e.type);

beforeEach(() => {
  checked = [];
  imports = [];
  proposals = new InMemoryCloseProposals();
  installs = new InMemoryInstallVersions();
  installs.record('/work/api', '0.2.0');
  const upgrade = new UpgradeNotice(installs, () => '0.2.0');
  tasks = new InMemoryTaskRepository();
  journal = new InMemoryEventJournal();
  bindings = new InMemorySessionBindings();
  state = new InMemoryCheckpointState();
  clock = new FixedClock(day('10:00'));
  settings = new FixedMeasurementSettings();
  errors = new RecordingErrorReporter();
  git = new FakeGit();
  const ids = new SequentialIdGenerator();
  const authors = new FakeAuthorProvider();
  const status = new RepositoryTaskStatusReader(tasks);
  const recent = new RecentSessions(state, settings);
  const checkpoints = new Checkpoints(
    state,
    journal,
    new CheckpointSnapshot(new FakeProjectPlans(), git, git),
    settings,
    errors,
    new EventMetaSource({ now: () => { throw new Error('the clock is not read here'); } }, ids, authors),
  );
  const proposal = new PendingProposal(proposals, recent, async () => ({ of: () => ({ done: 51, unfinished: ['release'] }) }));
  const sessions = new ReceiveSessionHook(
    new FakeProjectLocator(),
    new SessionTask(bindings, status, new SessionWindow(journal, new EventMetaSource(clock, ids, authors))),
    new ActivityRecorder(
      journal,
      bindings,
      checkpoints,
      { check: (task) => void checked.push(task.id.toString()) },
      new EventMetaSource(clock, ids, authors),
      { check: () => undefined },
    ),
    new SessionStartContext(async () => ({ fact: () => ({ minutes: 210, likelyHours: 58.5, planDone: 51 }) }), checkpoints, proposal, upgrade),
    new PromptContext(checkpoints, proposal),
    new SessionEndImport(bindings, status, async () => ({
      execute: (request: SessionImportRequest) => {
        imports.push(request);
        return [];
      },
    })),
  );
  const commits = new CommitRecords(new FakeProjectLocator(), git, new CommitTask(bindings, status, recent), journal, new EventMetaSource(clock, ids, authors));
  receive = new ReceiveHook(new ListRegistry<HookSource>([new FakeHookAdapter(), new DollarHookAdapter(), gitHooks, hgHooks]), clock, commits, sessions);
  bind = new BindSession(bindings, status, new SessionWindow(journal, new EventMetaSource(clock, ids, authors)));
});

describe('which task a session serves', () => {
  it('checks the archive for completions on every call of a bound session, sync or async', async () => {
    await call('ToolDone', 'tool-done', [tool('t0')]);
    expect(checked).toEqual([]);
    startedTask('T-1', 'estimetry v1');
    clock.set(day('10:02'));
    await call('ToolDone', 'tool-done', [tool('t1')]);
    await call('Prompt', 'prompt', []);
    expect(checked).toEqual(['T-1', 'T-1']);
  });

  it('does not bind a new session to the only task in progress: its events wait without a task, the agent is asked', async () => {
    startedTask('T-13', 'regulations-out-of-catalog');
    const out = await call('Start', 'session-start', [{ type: 'session.started', data: {} }]);
    await call('ToolDone', 'tool-done', [tool('t1')]);
    expect(bindings.plain('s1')?.task).toBeUndefined();
    expect(types('T-13')).toEqual([]);
    expect(journal.readUnassigned(ProjectId.parse('api')).map((e) => e.type)).toEqual(['session.started', 'tool.used']);
    expect((JSON.parse(out ?? '{}').text as string).split('\n')[1]).toBe(
      'estimetry: task T-13 "regulations-out-of-catalog" is in progress in this project, but this session is not counted for it. ' +
        'Ask the user whether this session works on it; if it does, run: emt attach T-13 --session s1',
    );
    // The answer of the user: the events since the start of the task come over.
    clock.set(day('10:05'));
    attached('T-13');
    expect(types('T-13')).toEqual(['session.bound', 'session.started', 'tool.used']);
  });

  it('binds to a task started after the session saw the project without tasks, opening the window at the start of the task', async () => {
    await call('Prompt', 'prompt');
    expect(bindings.plain('s1')).toMatchObject({ sawNoTask: true });
    startedTask('T-1', 'estimetry v1');
    clock.set(day('10:01'));
    await call('ToolDone', 'tool-done', [tool('t1')]);
    const events = journal.readActivity(TaskId.parse('T-1'));
    expect(events.map((e) => [e.type, e.ts])).toEqual([
      ['session.bound', day('09:00')],
      ['tool.used', day('10:01')],
    ]);
    expect(events[1]?.data).toMatchObject({ source: 'fake-tool', session: 's1', toolUseId: 't1' });
    expect(bindings.plain('s1')).not.toHaveProperty('sawNoTask');
  });

  it('a session that saw tasks in progress loses the mark, so a task started later is not bound silently', async () => {
    await call('Prompt', 'prompt');
    startedTask('T-1', 'Payments');
    startedTask('T-2', 'Webhooks');
    await call('Prompt', 'prompt');
    expect(bindings.plain('s1')).not.toHaveProperty('sawNoTask');
    const webhooks = tasks.listAll().find((t) => t.id.toString() === 'T-2');
    webhooks?.close({ at: Timestamp.parse(day('10:30')), outcome: 'completed' }, { id: 'm-close', at: Timestamp.parse(day('10:30')), author: Author.of('dev@example.com') });
    if (webhooks) {
      tasks.save(webhooks);
    }
    await call('Prompt', 'prompt');
    expect(bindings.plain('s1')?.task).toBeUndefined();
  });

  it('writes events of a session without a task to the project, and copies them when a backdated task starts', async () => {
    await call('ToolDone', 'tool-done', [tool('t1')]);
    expect(journal.readUnassigned(ProjectId.parse('api'))).toHaveLength(1);
    startedTask('T-1', 'Late start', day('09:30'));
    clock.set(day('10:05'));
    await call('Prompt', 'prompt', [{ type: 'turn.started', data: { origin: 'user' } }]);
    expect(types('T-1')).toEqual(['session.bound', 'tool.used', 'turn.started']);
    // Copying is idempotent: a second binding attempt does not duplicate.
    expect(journal.readActivity(TaskId.parse('T-1')).filter((e) => e.type === 'tool.used')).toHaveLength(1);
  });

  it('keeps "no task" for a minute on background calls, but looks again on a prompt', async () => {
    await call('ToolDone', 'tool-done');
    startedTask('T-1', 'Started meanwhile');
    clock.set(day('10:00').replace(':00.000Z', ':30.000Z'));
    await call('ToolDone', 'tool-done', [tool('t2')]);
    expect(types('T-1')).toEqual([]);
    await call('Prompt', 'prompt', [{ type: 'turn.started', data: { origin: 'user' } }]);
    expect(types('T-1')).toContain('turn.started');
  });

  it('with two tasks asks the agent to choose and gives the command with the session id', async () => {
    startedTask('T-1', 'Payments');
    startedTask('T-2', 'Webhooks');
    const out = await call('Start', 'session-start', [{ type: 'session.started', data: {} }]);
    expect(JSON.parse(out ?? '{}').text).toBe(
      'estimetry: before you name an effort or a deadline for a task, run /emt-estimate.\n' +
        'estimetry: several tasks are in progress in this project: T-1 "Payments", T-2 "Webhooks". ' +
        'Ask the user which one this session serves, then run: emt attach <task> --session s1',
    );
    expect(journal.readUnassigned(ProjectId.parse('api')).map((e) => e.type)).toEqual(['session.started']);
  });

  it('the first task of a session chosen with attach counts its work since the task started, as an automatic binding does', async () => {
    startedTask('T-1', 'Payments', day('09:00'));
    startedTask('T-2', 'Webhooks', day('09:30'));
    clock.set(day('09:20'));
    await call('ToolDone', 'tool-done', [tool('before-start')]);
    clock.set(day('09:40'));
    await call('ToolDone', 'tool-done', [tool('after-start')]);
    await call('ToolDone', 'tool-done', [tool('other-session')], { session: 's2' });
    expect(types('T-2')).toEqual([]);
    clock.set(day('10:20'));
    bind.bind(SessionId.parse('s1'), TaskId.parse('T-2'), { id: ProjectId.parse('api'), root: API }, clock.now());
    const events = journal.readActivity(TaskId.parse('T-2'));
    expect(events.map((e) => [e.type, e.ts, e.data.session])).toEqual([
      ['session.bound', day('09:30'), 's1'],
      ['tool.used', day('09:40'), 's1'],
    ]);
    expect(bindings.plain('s1')).toMatchObject({ task: 'T-2', since: day('09:30'), everBound: true });
    bind.bind(SessionId.parse('s1'), TaskId.parse('T-2'), { id: ProjectId.parse('api'), root: API }, clock.now());
    expect(journal.readActivity(TaskId.parse('T-2'))).toHaveLength(2);
    expect(journal.readActivity(TaskId.parse('T-1'))).toEqual([]);
  });

  it('a session attached from another directory takes its events from the journal of its own project', async () => {
    startedTask('T-1', 'Payments', day('09:00'));
    startedTask('T-2', 'Webhooks', day('09:30'));
    clock.set(day('09:40'));
    await call('ToolDone', 'tool-done', [tool('in-api')]);
    clock.set(day('10:20'));
    bind.bind(SessionId.parse('s1'), TaskId.parse('T-2'), { id: ProjectId.parse('web'), root: '/work/web' }, clock.now());
    expect(types('T-2')).toEqual(['session.bound', 'tool.used']);
  });

  it('a switch with attach closes the window in the old task and opens one in the new task', async () => {
    startedTask('T-1', 'Payments');
    attached();
    await call('ToolDone', 'tool-done', [tool('t1')]);
    startedTask('T-2', 'Webhooks');
    clock.set(day('10:20'));
    bind.bind(SessionId.parse('s1'), TaskId.parse('T-2'), { id: ProjectId.parse('api'), root: API }, clock.now());
    await call('ToolDone', 'tool-done', [tool('t2')]);
    expect(types('T-1')).toEqual(['session.bound', 'tool.used', 'session.unbound']);
    expect(types('T-2')).toEqual(['session.bound', 'tool.used']);
    expect(journal.readActivity(TaskId.parse('T-2'))[0]?.ts).toBe(day('10:20'));
  });

  it('attach refuses a task that is not in progress and leaves the binding', async () => {
    startedTask('T-1', 'Payments');
    attached();
    await call('ToolDone', 'tool-done');
    expect(() => bind.bind(SessionId.parse('s1'), TaskId.parse('T-9'), { id: ProjectId.parse('api'), root: API }, clock.now())).toThrow(/T-9 is not in progress/);
    expect(bindings.plain('s1')?.task).toBe('T-1');
  });

  it('a bound session keeps writing to its task after the agent changed directory', async () => {
    startedTask('T-1', 'Payments');
    attached();
    await call('ToolDone', 'tool-done');
    await call('ToolDone', 'tool-done', [tool('t2')], { cwd: '/tmp/scratch' });
    expect(types('T-1').filter((t) => t === 'tool.used')).toHaveLength(1);
  });

  it('a session bound to a task no longer in progress is resolved again', async () => {
    startedTask('T-1', 'Payments');
    bindings.update(SessionId.parse('s1'), () => ({ session: SessionId.parse('s1'), project: ProjectId.parse('api'), root: API, task: TaskId.parse('T-9'), since: Timestamp.parse(day('08:00')), everBound: true }));
    await call('ToolDone', 'tool-done', [tool('t1')]);
    // One task in progress, never seen started: the session is not bound to it silently.
    expect(bindings.plain('s1')?.task).toBeUndefined();
    expect(types('T-1')).toEqual([]);
    attached();
    // The session served a task before, so the new window starts now, not at the start of T-1.
    expect(journal.readActivity(TaskId.parse('T-1'))[0]).toMatchObject({ type: 'session.bound', ts: day('10:00') });
  });

  it('takes the project from the variable its adapter names, and from no other tool', async () => {
    const sessions = () => journal.readUnassigned(ProjectId.parse('api')).map((e) => e.data.session);
    await call('ToolDone', 'tool-done', [tool('t1')], { cwd: '/elsewhere', environment: { FAKE_PROJECT_DIR: API } });
    expect(sessions()).toEqual(['s1']);
    await call('ToolDone', 'tool-done', [tool('t2')], { session: 's2', cwd: '/elsewhere', environment: { CLAUDE_PROJECT_DIR: API } });
    expect(sessions()).toEqual(['s1']);
    // An empty variable is no directory: the payload decides.
    await call('ToolDone', 'tool-done', [tool('t3')], { session: 's3', environment: { FAKE_PROJECT_DIR: '' } });
    expect(sessions()).toEqual(['s1', 's3']);
  });

  it('stays silent outside registered projects', async () => {
    startedTask('T-1', 'Payments');
    expect(await call('ToolDone', 'tool-done', [tool('t1')], { cwd: '/elsewhere' })).toBeUndefined();
    expect(types('T-1')).toEqual([]);
    expect(journal.unassigned.size).toBe(0);
  });
});

describe('checkpoints and context', () => {
  it('writes a checkpoint when the interval has passed, and reminds on the next prompt once', async () => {
    startedTask('T-1', 'Payments');
    attached();
    await call('ToolDone', 'tool-done');
    clock.set(day('10:10'));
    await call('ToolDone', 'tool-done');
    clock.set(day('10:21'));
    await call('Stop', 'turn-end');
    const records = journal.readRecords(TaskId.parse('T-1'));
    expect(records.map((r) => r.ts)).toEqual([day('10:00'), day('10:21')]);
    expect(records[0]?.data).toMatchObject({ plan: [{ change: 'a', done: 1, total: 4 }], head: 'abc123', workingTree: { fileCount: 1, untracked: 0 } });

    const reminder = await call('Prompt', 'prompt');
    expect(JSON.parse(reminder ?? '{}').text).toBe('estimetry: if the work has gone beyond the plan, record it with /emt-extra.');
    expect(await call('Prompt', 'prompt')).toBeUndefined();
  });

  it('writes no checkpoint on synchronous calls and runs no git there', async () => {
    startedTask('T-1', 'Payments');
    attached();
    await call('Prompt', 'prompt');
    await call('Start', 'session-start');
    expect(journal.readRecords(TaskId.parse('T-1'))).toEqual([]);
    expect(git.workingTreeCalls).toBe(0);
  });

  it('a snapshot part that fails stays empty, the checkpoint is still written', async () => {
    startedTask('T-1', 'Payments');
    attached();
    git.headSha = undefined;
    await call('ToolDone', 'tool-done');
    const [record] = journal.readRecords(TaskId.parse('T-1'));
    expect(record?.data).not.toHaveProperty('head');
    expect(record?.data).not.toHaveProperty('workingTree');
  });

  it('reports a broken interval once per session and uses the default', async () => {
    startedTask('T-1', 'Payments');
    attached();
    settings.checkpoint = { minutes: 20, problem: 'measurement.checkpointMinutes must be a whole number from 10 to 30' };
    await call('ToolDone', 'tool-done');
    clock.set(day('10:30'));
    await call('ToolDone', 'tool-done');
    expect(errors.reports).toHaveLength(1);
    expect(journal.readRecords(TaskId.parse('T-1'))).toHaveLength(2);
  });

  it('starts every session with the reminder of estimate mode; the limit shortens the list of tasks, never the command', async () => {
    for (let i = 1; i <= 30; i++) {
      startedTask(`T-${i}`, `A rather long title of task number ${i} to fill the context`);
    }
    const out = await call('Start', 'session-start', [{ type: 'session.started', data: {} }]);
    const text = JSON.parse(out ?? '{}').text as string;
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text.split('\n')[0]).toBe('estimetry: before you name an effort or a deadline for a task, run /emt-estimate.');
    expect(text.endsWith('then run: emt attach <task> --session s1')).toBe(true);
    expect(text).toMatch(/and \d+ more \(emt task list\)/);
  });

  it('starts a session with the task and its fact', async () => {
    startedTask('T-1', 'estimetry v1');
    attached();
    const out = await call('Start', 'session-start', [{ type: 'session.started', data: {} }]);
    expect(JSON.parse(out ?? '{}').text).toBe(
      'estimetry: before you name an effort or a deadline for a task, run /emt-estimate.\n' +
        'estimetry: task T-1 "estimetry v1" — 3h 30m of 58h 30m (6%), plan 51% done. If the work has gone beyond the plan, record it with /emt-extra.',
    );
  });

  it('names the skills as the tool calls them, and the text is the same for every tool otherwise', async () => {
    startedTask('T-1', 'estimetry v1');
    attached('T-1', 's1');
    attached('T-1', 's2');
    const start = async (source: string, session: string) =>
      JSON.parse(
        (await receive.execute({ source, event: 'Start', payload: JSON.stringify({ session, kind: 'session-start' }), cwd: API })) ?? '{}',
      ).text as string;
    const slash = await start('fake-tool', 's1');
    const dollar = await start('dollar-tool', 's2');
    expect(dollar).toContain('run $emt-estimate.');
    expect(dollar).toContain('record it with $emt-extra.');
    expect(dollar).not.toContain('{{');
    expect(dollar.replaceAll('$emt-', '/emt-')).toBe(slash);
  });

  it('says that nothing is counted when no task is in progress', async () => {
    const out = await call('Start', 'session-start');
    expect(JSON.parse(out ?? '{}').text).toMatch(/no task is in progress .* \/emt-start/);
  });

  it('after the reminder of estimate mode, asks to suggest `emt upgrade` when the copy was set up by an older version', async () => {
    startedTask('T-1', 'estimetry v1');
    installs.record('/work/api', '0.1.0');
    const lines = (JSON.parse((await call('Start', 'session-start')) ?? '{}').text as string).split('\n');
    expect(lines[1]).toBe(
      'estimetry: estimetry 0.2.0 is installed, but this project was set up by 0.1.0. Suggest that the user runs `emt upgrade`; do not run it yourself.',
    );
    expect(lines[2]).toMatch(/^estimetry: task T-1/);
  });

  it('says an older version when the install has no recorded version, and nothing when it is current', async () => {
    installs.saved.clear();
    expect(await call('Start', 'session-start')).toContain('was set up by an older version');
    installs.record('/work/api', '0.2.0');
    expect(await call('Start', 'session-start')).not.toContain('emt upgrade');
  });

  it('keeps the upgrade line when the list of tasks is cut to the limit', async () => {
    installs.record('/work/api', '0.1.0');
    for (let i = 1; i <= 40; i++) {
      startedTask(`T-${i}`, `A task with a rather long title number ${i}`);
    }
    const text = JSON.parse((await call('Start', 'session-start')) ?? '{}').text as string;
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text).toContain('`emt upgrade`');
    expect(text).toContain('more (emt task list)');
    expect(text).toMatch(/emt attach <task> --session s1$/);
  });
});

describe('the receiver itself', () => {
  it('refuses unknown sources, events and stdin that is not JSON without repeating it', async () => {
    await expect(receive.execute({ source: 'cursor', event: 'Stop', payload: '{}', cwd: API })).rejects.toThrow(/unknown hook source "cursor"/);
    await expect(receive.execute({ source: 'fake-tool', event: 'Teleport', payload: '{}', cwd: API })).rejects.toThrow(InvalidValue);
    await expect(receive.execute({ source: undefined, event: undefined, payload: '', cwd: API })).rejects.toThrow(/needs a source/);
    const secret = receive.execute({ source: 'fake-tool', event: 'Stop', payload: 'password=hunter2', cwd: API });
    await expect(secret).rejects.toThrow(/stdin is not JSON/);
    await secret.catch((error: Error) => expect(error.message).not.toContain('hunter2'));
  });
});

describe('commits', () => {
  const commit = () => receive.execute({ source: 'git', event: 'post-commit', payload: '', cwd: API });

  it('an unknown event of git is refused as any source refuses one', async () => {
    startedTask('T-1', 'Payments');
    await expect(receive.execute({ source: 'git', event: 'pre-commit', payload: '', cwd: API })).rejects.toThrow('unknown git hook event "pre-commit"');
    expect(journal.readRecords(TaskId.parse('T-1'))).toEqual([]);
  });

  it('another source of commits records with its own id', async () => {
    startedTask('T-1', 'Payments');
    await receive.execute({ source: 'hg', event: 'commit', payload: '', cwd: API });
    expect(journal.readRecords(TaskId.parse('T-1'))[0]).toMatchObject({ type: 'commit.recorded', data: { source: 'hg', sha: 'c0ffee' } });
  });

  it('the sha the hook passes is the commit read', async () => {
    startedTask('T-1', 'Payments');
    await receive.execute({ source: 'git', event: 'post-commit', payload: 'c0ffee1\n', cwd: API });
    await commit();
    expect(git.commitsAsked).toEqual(['c0ffee1', undefined]);
  });

  it('goes to the only task in progress when no session is active', async () => {
    startedTask('T-1', 'Payments');
    await commit();
    expect(journal.readRecords(TaskId.parse('T-1'))[0]).toMatchObject({
      type: 'commit.recorded',
      data: { sha: 'c0ffee', parents: ['abc123'], patchId: 'p1d', fileCount: 1, truncated: false },
    });
  });

  it('a commit of a session not attached to the only task in progress goes to no task', async () => {
    startedTask('T-1', 'Payments');
    await call('ToolDone', 'tool-done', [], { session: 's2' });
    clock.set(day('10:01'));
    await commit();
    expect(journal.readRecords(TaskId.parse('T-1'))).toEqual([]);
    expect(journal.unassigned.get('api')?.map((e) => e.type)).toContain('commit.recorded');
    // Past the idle threshold no session decides: the only task takes it.
    clock.set(day('11:00'));
    await commit();
    expect(journal.readRecords(TaskId.parse('T-1')).map((r) => r.type)).toEqual(['commit.recorded']);
  });

  it('with two tasks goes to the task of the session active last, else to the project', async () => {
    startedTask('T-1', 'Payments');
    startedTask('T-2', 'Webhooks');
    await commit();
    expect(journal.readUnassigned(ProjectId.parse('api'))).toHaveLength(0); // records are kept apart from activity
    expect(journal.unassigned.get('api')?.map((e) => e.type)).toEqual(['commit.recorded']);

    bind.bind(SessionId.parse('s7'), TaskId.parse('T-2'), { id: ProjectId.parse('api'), root: API }, clock.now());
    await call('ToolDone', 'tool-done', [], { session: 's7' });
    clock.set(day('10:05'));
    await commit();
    expect(journal.readRecords(TaskId.parse('T-2')).map((r) => r.type)).toContain('commit.recorded');
  });
});

describe('after closing and proposals', () => {
  const commit = () => receive.execute({ source: 'git', event: 'post-commit', payload: '', cwd: API });
  const closedSession = (session: string) =>
    bindings.update(SessionId.parse(session), () => ({ session: SessionId.parse(session), project: ProjectId.parse('api'), root: API, everBound: true, closedTask: TaskId.parse('T-1') }));

  it('a session unbound by closing stays without a task until it starts again, and its commit goes to no task', async () => {
    startedTask('T-3', 'Other');
    closedSession('s1');
    await call('Prompt', 'prompt', [], { session: 's1' });
    expect(bindings.plain('s1')?.task).toBeUndefined();
    expect(journal.readActivity(TaskId.parse('T-3'))).toEqual([]);

    clock.set(day('10:01'));
    await commit();
    expect(journal.readRecords(TaskId.parse('T-3'))).toEqual([]);
    expect(journal.unassigned.get('api')?.map((e) => e.type)).toContain('commit.recorded');

    // Its next start does not bind it to the other task either: the agent is asked.
    const out = await call('Start', 'session-start', [], { session: 's1' });
    expect(bindings.plain('s1')?.task).toBeUndefined();
    expect(out).toContain('task T-3 \\"Other\\" is in progress in this project, but this session is not counted for it');
  });

  it('delivers a pending proposal once, before the reminder, to the session that noticed the completion', async () => {
    startedTask('T-1', 'estimetry v1');
    attached();
    proposals.put(TaskId.parse('T-1'), { kind: 'change-completed', change: 'plan-progress', completedAt: Timestamp.parse(day('09:40')), session: SessionId.parse('s1') });
    const first = await call('Prompt', 'prompt', [], { session: 's1' });
    expect(first).toContain('change plan-progress of task T-1 was completed at 2026-10-27 09:40 UTC; the plan is 51% done, unfinished: release.');
    expect(first).toContain('(/emt-close)');
    expect(first).not.toContain('--yes');
    expect(await call('Prompt', 'prompt', [], { session: 's1' })).toBeUndefined();
  });

  it('with a reminder pending too, both come on the same prompt, the proposal first', async () => {
    startedTask('T-1', 'Payments');
    attached();
    await call('ToolDone', 'tool-done');
    clock.set(day('10:21'));
    await call('Stop', 'turn-end'); // a checkpoint, so the reminder waits for the next prompt
    proposals.put(TaskId.parse('T-1'), { kind: 'change-completed', change: 'a', completedAt: Timestamp.parse(day('10:20')), session: SessionId.parse('s1') });
    const text = JSON.parse((await call('Prompt', 'prompt')) ?? '{}').text as string;
    expect(text.indexOf('change a of task T-1')).toBeLessThan(text.indexOf('/emt-extra'));
    expect(text.indexOf('change a of task T-1')).toBeGreaterThanOrEqual(0);
    expect(await call('Prompt', 'prompt')).toBeUndefined();
  });

  it('another session gets the proposal only after the first one has been idle past the threshold', async () => {
    startedTask('T-1', 'estimetry v1');
    attached('T-1', 's1');
    attached('T-1', 's2');
    await call('ToolDone', 'tool-done', [tool('t1')], { session: 's1' });
    proposals.put(TaskId.parse('T-1'), { kind: 'change-completed', change: 'a', completedAt: Timestamp.parse(day('09:40')), session: SessionId.parse('s1') });
    expect(await call('Prompt', 'prompt', [], { session: 's2' })).toBeUndefined();
    clock.set(day('11:00'));
    expect(await call('Prompt', 'prompt', [], { session: 's2' })).toContain('change a of task T-1');
  });
});


describe('the log of a session', () => {
  it('keeps the path of the log, and imports it into the tasks in progress of the session at its end, within the budget of the tool', async () => {
    startedTask('T-1', 'estimetry v1');
    attached();
    await call('Start', 'session-start', [{ type: 'session.started', data: {} }], { transcript: '/logs/s1.jsonl' });
    expect(bindings.plain('s1')).toMatchObject({ task: 'T-1', tasks: ['T-1'], transcript: '/logs/s1.jsonl' });
    await call('ToolDone', 'tool-done', [tool('t1')]);
    expect(imports).toEqual([]);
    await call('End', 'session-end', [{ type: 'session.ended', data: {} }]);
    expect(imports.map(plainImport)).toEqual([
      { session: 's1', source: 'fake-tool', path: '/logs/s1.jsonl', tasks: [{ id: 'T-1', project: 'api' }], budgetMs: 1_234 },
    ]);
  });

  it('imports nothing into a task closed before its session ended', async () => {
    startedTask('T-1', 'estimetry v1');
    attached();
    await call('Start', 'session-start', [{ type: 'session.started', data: {} }], { transcript: '/logs/s1.jsonl' });
    const task = tasks.listAll().find((t) => t.id.toString() === 'T-1');
    task?.close({ at: Timestamp.parse(day('10:30')), outcome: 'completed' }, { id: 'm-close', at: Timestamp.parse(day('10:30')), author: Author.of('dev@example.com') });
    if (task) {
      tasks.save(task);
    }
    await call('End', 'session-end', [{ type: 'session.ended', data: {} }]);
    expect(imports).toEqual([]);
  });

  it('imports nothing for a session without a task in progress', async () => {
    await call('End', 'session-end', [{ type: 'session.ended', data: {} }], { session: 's9' });
    expect(imports).toEqual([]);
  });
});
