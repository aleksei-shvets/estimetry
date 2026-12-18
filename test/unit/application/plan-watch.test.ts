import { beforeEach, describe, expect, it } from 'vitest';
import { ActivityRecorder } from '../../../src/application/hooks/activity-recorder.js';
import { CheckpointSnapshot } from '../../../src/application/hooks/checkpoint-snapshot.js';
import { Checkpoints } from '../../../src/application/hooks/checkpoints.js';
import { PendingProposal } from '../../../src/application/hooks/pending-proposal.js';
import { PlanDoneCheck } from '../../../src/application/hooks/plan-done-check.js';
import { ProgressLog } from '../../../src/application/hooks/progress-log.js';
import { PromptContext } from '../../../src/application/hooks/prompt-context.js';
import { ReceiveHook } from '../../../src/application/hooks/receive-hook.js';
import { ReceiveSessionHook } from '../../../src/application/hooks/receive-session-hook.js';
import { RecentSessions } from '../../../src/application/hooks/recent-sessions.js';
import { SessionEndImport } from '../../../src/application/hooks/session-end-import.js';
import { SessionStartContext } from '../../../src/application/hooks/session-start-context.js';
import { SessionTask } from '../../../src/application/hooks/session-task.js';
import { UpgradeNotice } from '../../../src/application/hooks/upgrade-notice.js';
import type { HookKind, HookSource } from '../../../src/application/contracts/hook-adapter.js';
import { CommitRecords, CommitTask } from '../../../src/application/hooks/commit-records.js';
import { EventMetaSource } from '../../../src/application/shared/event-meta-source.js';
import { BindSession } from '../../../src/application/task/bind-session.js';
import { SessionWindow } from '../../../src/application/task/session-window.js';
import { Estimate } from '../../../src/domain/estimate/estimate.js';
import { EstimatePart } from '../../../src/domain/estimate/estimate-part.js';
import { EstimateRevision } from '../../../src/domain/estimate/estimate-revision.js';
import { ThreePointEstimate } from '../../../src/domain/estimate/three-point-estimate.js';
import { Extra } from '../../../src/domain/measurement/extra.js';
import { SessionId } from '../../../src/domain/measurement/session-id.js';
import type { ChangeProgress } from '../../../src/domain/progress/progress-records.js';
import { ProjectId } from '../../../src/domain/project/project-id.js';
import { Author } from '../../../src/domain/shared/author.js';
import { Timestamp } from '../../../src/domain/shared/timestamp.js';
import { Task } from '../../../src/domain/task/task.js';
import { TaskId } from '../../../src/domain/task/task-id.js';
import { DEFAULT_TASK_TYPES, TaskType } from '../../../src/domain/task/task-type.js';
import { InMemoryCloseProposals } from '../../support/closing-fakes.js';
import { FakeAuthorProvider, FixedClock, FixedMeasurementSettings, RecordingErrorReporter, SequentialIdGenerator } from '../../support/fakes.js';
import {
  FakeGit,
  FakeHookAdapter,
  FakeProjectLocator,
  FakeProjectPlans,
  InMemoryCheckpointState,
  InMemoryProgressState,
  InMemorySessionBindings,
  RepositoryTaskStatusReader,
} from '../../support/hook-fakes.js';
import { InMemoryInstallVersions, ListRegistry } from '../../support/in-memory-files.js';
import { InMemoryEventJournal, InMemoryTaskRepository } from '../../support/in-memory-repositories.js';

const API = '/work/api';
const day = (hhmm: string) => `2026-12-14T${hhmm}:00.000Z`;
const OWN = 'regulations-out-of-catalog';
const QUESTION_TAIL =
  'which is not in the plan of task T-13. Ask the user: if it is part of T-13, record it with /emt-extra; ' +
  'if it is separate work, start a task for it (/emt-start) and run: emt attach <task> --session s1.';
const PLAN_DONE =
  'estimetry: the plan of task T-13 is 100% done: every change of its estimate has all its checkboxes ticked, though not all are archived. ' +
  'Ask the user whether the task is finished (/emt-close); close only after they agree. If work goes on beyond the plan, record it with /emt-extra.';

let tasks: InMemoryTaskRepository;
let journal: InMemoryEventJournal;
let state: InMemoryCheckpointState;
let progress: InMemoryProgressState;
let proposals: InMemoryCloseProposals;
let plans: FakeProjectPlans;
let clock: FixedClock;
let receive: ReceiveHook;
let bind: BindSession;
let n = 0;
const meta = () => ({ id: `m-${++n}`, at: Timestamp.parse(day('08:00')), author: Author.of('dev@example.com') });

function part(group: string): EstimatePart {
  return EstimatePart.of({ id: group, name: group, group, hours: ThreePointEstimate.of({ optimistic: 1, likely: 2, pessimistic: 3 }) });
}

/** T-13 with the given groups in its estimate, started and attached to `s1`. */
function task(groups: readonly string[], extra?: string): Task {
  const t = Task.create({ id: TaskId.parse('T-13'), title: 'BHUB-851', type: TaskType.of('feature', DEFAULT_TASK_TYPES), project: ProjectId.parse('api') }, meta());
  if (groups.length > 0) {
    t.saveEstimate(Estimate.of({ parts: groups.map(part) }), undefined, meta());
  }
  t.start(ProjectId.parse('api'), meta(), Timestamp.parse(day('08:00')));
  if (extra !== undefined) {
    t.recordExtra(Extra.of({ category: 'rework', description: 'a fix on the way', change: extra }), meta());
  }
  tasks.save(t);
  bind.bind(SessionId.parse('s1'), t.id, { id: ProjectId.parse('api'), root: API }, clock.now());
  return t;
}

const change = (name: string, done: number, total: number, archived = false): ChangeProgress => ({ change: name, archived, done, total });

function call(event: string, kind: HookKind, session = 's1') {
  return receive.execute({ source: 'fake-tool', event, payload: JSON.stringify({ session, kind }), cwd: API });
}

/** A checkpoint of `s1` at `hhmm` with the plan the working copy shows then. */
async function checkpoint(hhmm: string, plan: readonly ChangeProgress[]): Promise<void> {
  plans.changes = plan;
  clock.set(day(hhmm));
  await call('ToolDone', 'tool-done');
}

async function prompt(session = 's1'): Promise<string | undefined> {
  const out = await call('Prompt', 'prompt', session);
  return out === undefined ? undefined : (JSON.parse(out).text as string);
}

beforeEach(() => {
  tasks = new InMemoryTaskRepository();
  journal = new InMemoryEventJournal();
  const bindings = new InMemorySessionBindings();
  state = new InMemoryCheckpointState();
  progress = new InMemoryProgressState();
  proposals = new InMemoryCloseProposals();
  plans = new FakeProjectPlans([]);
  clock = new FixedClock(day('09:00'));
  const settings = new FixedMeasurementSettings();
  const errors = new RecordingErrorReporter();
  const git = new FakeGit();
  const ids = new SequentialIdGenerator();
  const eventMeta = new EventMetaSource(clock, ids, new FakeAuthorProvider());
  const status = new RepositoryTaskStatusReader(tasks);
  const recent = new RecentSessions(state, settings);
  const checkpoints = new Checkpoints(state, journal, new CheckpointSnapshot(plans, git, git), settings, errors, eventMeta);
  const planDone = new PlanDoneCheck(new ProgressLog(progress, journal), proposals, errors);
  const proposal = new PendingProposal(proposals, recent, async () => ({ of: () => ({ done: 51, unfinished: [] }) }));
  const installs = new InMemoryInstallVersions();
  installs.record(API, '0.4.0');
  const sessions = new ReceiveSessionHook(
    new FakeProjectLocator(),
    new SessionTask(bindings, status, new SessionWindow(journal, eventMeta)),
    new ActivityRecorder(journal, bindings, checkpoints, { check: () => undefined }, eventMeta, planDone),
    new SessionStartContext(async () => ({ fact: () => undefined }), checkpoints, proposal, new UpgradeNotice(installs, () => '0.4.0')),
    new PromptContext(checkpoints, proposal),
    new SessionEndImport(bindings, status, async () => ({ execute: () => [] })),
  );
  const commits = new CommitRecords(new FakeProjectLocator(), git, new CommitTask(bindings, status, recent), journal, eventMeta);
  receive = new ReceiveHook(new ListRegistry<HookSource>([new FakeHookAdapter()]), clock, commits, sessions);
  bind = new BindSession(bindings, status, new SessionWindow(journal, eventMeta));
});

describe('a session moving a change outside the plan of its task', () => {
  it('is asked about a change of another task whose items got ticked, once', async () => {
    task([OWN]);
    await checkpoint('09:00', [change(OWN, 30, 33), change('onec-route-validation', 0, 9)]);
    expect(await prompt()).toBe('estimetry: if the work has gone beyond the plan, record it with /emt-extra.');
    await checkpoint('09:30', [change(OWN, 30, 33), change('onec-route-validation', 5, 9)]);
    expect(await prompt()).toBe(
      `estimetry: this session is moving change onec-route-validation, ${QUESTION_TAIL}\n` +
        'estimetry: if the work has gone beyond the plan, record it with /emt-extra.',
    );
    expect(await prompt()).toBeUndefined();
    await checkpoint('10:00', [change(OWN, 30, 33), change('onec-route-validation', 9, 9)]);
    expect(await prompt()).not.toContain('onec-route-validation');
  });

  it('is asked about a new change, several changes in one question', async () => {
    task([OWN]);
    await checkpoint('09:00', [change(OWN, 30, 33)]);
    await checkpoint('09:30', [change(OWN, 30, 33), change('constructor-template-editor-fixes', 0, 4), change('onec-route-validation', 1, 9)]);
    expect(await prompt()).toContain(`moving change constructor-template-editor-fixes, onec-route-validation, ${QUESTION_TAIL}`);
  });

  it('is asked nothing about its own changes, the change of an extra work, on the first checkpoint or without groups', async () => {
    task([OWN], 'hotfix');
    await checkpoint('09:00', [change(OWN, 1, 33), change('hotfix', 0, 2), change('fixes', 0, 3)]);
    await checkpoint('09:30', [change(OWN, 5, 33), change('hotfix', 2, 2), change('fixes', 0, 3)]);
    expect(await prompt()).not.toContain('moving change');
  });

  it('a task without groups is not checked', async () => {
    task([]);
    await checkpoint('09:00', [change('a', 1, 4)]);
    await checkpoint('09:30', [change('a', 3, 4), change('b', 1, 4)]);
    expect(await prompt()).not.toContain('moving change');
  });

  it('the question waits for the session start too, before the reminder', async () => {
    task([OWN]);
    await checkpoint('09:00', [change(OWN, 1, 33)]);
    await checkpoint('09:30', [change(OWN, 1, 33), change('fixes', 1, 3)]);
    const out = JSON.parse((await call('Start', 'session-start')) ?? '{}').text as string;
    expect(out).toContain('moving change fixes, which is not in the plan of task T-13');
    expect(await prompt()).toBeUndefined();
  });

  it('a long list of changes is shortened, never the commands', async () => {
    task([OWN]);
    await checkpoint('09:00', [change(OWN, 1, 33)]);
    const many = Array.from({ length: 60 }, (_, i) => change(`a-rather-long-change-name-number-${i}`, 1, 3));
    await checkpoint('09:30', [change(OWN, 1, 33), ...many]);
    const text = (await prompt()) ?? '';
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text).toMatch(/and \d+ more, which is not in the plan/);
    expect(text).toContain('emt attach <task> --session s1.');
  });
});

describe('a proposal to close when the plan is done without an archive', () => {
  it('comes once when every change of the estimate is ticked in full', async () => {
    task([OWN]);
    await checkpoint('09:00', [change(OWN, 32, 33)]);
    expect(proposals.peek(TaskId.parse('T-13'))).toBeUndefined();
    await checkpoint('09:30', [change(OWN, 33, 33)]);
    expect(await prompt()).toBe(`${PLAN_DONE}\nestimetry: if the work has gone beyond the plan, record it with /emt-extra.`);
    await checkpoint('10:00', [change(OWN, 33, 33)]);
    expect(proposals.peek(TaskId.parse('T-13'))).toBeUndefined();
    expect(progress.read(TaskId.parse('T-13'))).toMatchObject({ planDoneProposed: true });
  });

  it('comes again after a revision took the plan below 100% and it was done again', async () => {
    task([OWN]);
    await checkpoint('09:00', [change(OWN, 33, 33)]);
    expect(await prompt()).toContain('is 100% done');
    const revised = tasks.listAll()[0] as Task;
    const at = Timestamp.parse(day('09:15'));
    revised.reviseEstimate(
      EstimateRevision.of({ estimate: Estimate.of({ parts: [part(OWN), part('b')] }), reason: 'a new requirement', category: 'new-requirement', spent: 'include', at }),
      { id: `m-${++n}`, at, author: Author.of('dev@example.com') },
    );
    tasks.save(revised);
    await checkpoint('09:30', [change(OWN, 33, 33), change('b', 1, 4)]);
    expect(progress.read(TaskId.parse('T-13'))?.planDoneProposed).toBeUndefined();
    expect(proposals.peek(TaskId.parse('T-13'))).toBeUndefined();
    await checkpoint('10:00', [change(OWN, 33, 33), change('b', 4, 4)]);
    expect(await prompt()).toContain('is 100% done');
  });

  it('does not come when every change is archived: the completion gives its own proposal', async () => {
    task([OWN]);
    await checkpoint('09:00', [change(OWN, 20, 33, true)]);
    expect(proposals.peek(TaskId.parse('T-13'))).toBeUndefined();
  });

  it('keeps the archive directories the cache knew', async () => {
    task([OWN]);
    progress.write(TaskId.parse('T-13'), { directories: { api: ['2026-12-01-x'] } });
    await checkpoint('09:00', [change(OWN, 33, 33)]);
    expect(progress.read(TaskId.parse('T-13'))).toEqual({ directories: { api: ['2026-12-01-x'] }, planDoneProposed: true });
  });
});

describe('PlanDoneCheck on its own', () => {
  const summary = { id: TaskId.parse('T-13'), title: 'BHUB-851', status: 'in-progress' as const, projects: [ProjectId.parse('api')], groups: [OWN] };
  const s1 = SessionId.parse('s1');
  const now = Timestamp.parse(day('09:00'));

  it('a lost cache is rebuilt from the journal before the mark is written, so no archive directory is hidden', () => {
    const errors = new RecordingErrorReporter();
    journal.appendRecord({
      schemaVersion: 1,
      id: 'b1',
      ts: day('08:00'),
      type: 'plan.baseline',
      author: 'dev@example.com',
      task: 'T-13',
      project: 'api',
      data: { source: 'estimetry', project: 'api', directories: ['2026-12-01-old'] },
    });
    new PlanDoneCheck(new ProgressLog(progress, journal), proposals, errors).check(summary, ProjectId.parse('api'), [change(OWN, 3, 3)], s1, now);
    expect(progress.read(summary.id)).toEqual({ directories: { api: ['2026-12-01-old'] }, planDoneProposed: true });
    expect(proposals.peek(summary.id)).toMatchObject({ kind: 'plan-done' });
  });

  it('a plan below 100% with no cache writes nothing; a failure is reported, never thrown', () => {
    const errors = new RecordingErrorReporter();
    const check = new PlanDoneCheck(new ProgressLog(progress, journal), proposals, errors);
    check.check(summary, ProjectId.parse('api'), [change(OWN, 1, 3)], s1, now);
    expect(progress.read(summary.id)).toBeUndefined();
    const broken = new PlanDoneCheck(
      { planDoneProposed: () => { throw new Error('disk'); }, markPlanDone: () => undefined },
      proposals,
      errors,
    );
    expect(() => broken.check(summary, ProjectId.parse('api'), [change(OWN, 3, 3)], s1, now)).not.toThrow();
    expect(errors.reports).toHaveLength(1);
  });
});
