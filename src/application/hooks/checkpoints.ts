import type { SessionId } from '../../domain/measurement/session-id.js';
import { outsidePlan, planTicks } from '../../domain/progress/outside-plan.js';
import type { ChangeProgress, CheckpointRecorded } from '../../domain/progress/progress-records.js';
import { Timestamp } from '../../domain/shared/timestamp.js';
import type { HookKind } from '../contracts/hook-adapter.js';
import type { CheckpointState, CheckpointStatus, PlanWatch } from '../ports/checkpoint-state.js';
import type { ErrorReporter } from '../ports/error-reporter.js';
import type { EventJournal } from '../ports/event-journal.js';
import type { MeasurementSettings } from '../ports/measurement-settings.js';
import type { LocatedProject } from '../ports/project-locator.js';
import type { EventMetaSource } from '../shared/event-meta-source.js';
import { journalEntry } from '../shared/journal-entry.js';
import type { CheckpointSnapshot } from './checkpoint-snapshot.js';
import type { TaskId } from '../../domain/task/task-id.js';

/** Calls that run in the background, so a snapshot that runs git does not hold the agent up. */
const WRITES_CHECKPOINTS: ReadonlySet<HookKind> = new Set(['tool-done', 'turn-end']);

/** The task a checkpoint is written for: its project and copy as the session sees them, and its changes. */
export interface CheckpointTask {
  readonly id: TaskId;
  readonly project: LocatedProject;
  /** The changes of the task (`Task.changes`): they pick its working copy. */
  readonly changes?: readonly string[];
  /** Groups of its current estimate; without them work outside the plan is not looked for. */
  readonly groups?: readonly string[];
  /** Changes of its extra works: its own besides the groups. */
  readonly extraChanges?: readonly string[];
}

/** A call as checkpoints saw it: the state after it, and the plan of the checkpoint it wrote, if any. */
export interface CheckpointTouch {
  readonly status: CheckpointStatus;
  /** Present only when the call wrote a checkpoint and its plan could be read. */
  readonly plan?: readonly ChangeProgress[];
}

/**
 * Checkpoints of a session (checkpoints spec) and what they leave for the next
 * prompt: the reminder of extra work and the question about changes moved
 * outside the plan of the task (session-binding spec), compared with the plan
 * of the session's previous checkpoint without reading anything more.
 */
export class Checkpoints {
  constructor(
    private readonly state: CheckpointState,
    private readonly journal: Pick<EventJournal, 'appendRecord'>,
    private readonly snapshot: CheckpointSnapshot,
    private readonly settings: MeasurementSettings,
    private readonly errors: ErrorReporter,
    private readonly meta: EventMetaSource,
  ) {}

  /** Records the call; writes a checkpoint when it is due. */
  touch(
    session: SessionId,
    kind: HookKind,
    now: Timestamp,
    task?: CheckpointTask,
  ): CheckpointTouch {
    let status: CheckpointStatus = { ...this.state.read(session), lastSeenAt: now.toISOString() };
    let plan: readonly ChangeProgress[] | undefined;
    if (task !== undefined && WRITES_CHECKPOINTS.has(kind)) {
      const interval = this.settings.checkpointInterval();
      if (interval.problem !== undefined && !status.configReported) {
        this.errors.report('checkpoints', new Error(interval.problem));
        status = { ...status, configReported: true };
      }
      const last = status.lastAt === undefined ? undefined : Timestamp.parse(status.lastAt).toMillis();
      if (last === undefined || now.toMillis() - last >= interval.minutes * 60_000) {
        plan = this.write(session, now, task);
        const planWatch = plan === undefined ? status.planWatch : watched(status.planWatch, task, plan);
        status = { ...status, lastAt: now.toISOString(), reminderPending: true, ...(planWatch === undefined ? {} : { planWatch }) };
      }
    }
    this.state.write(session, status);
    return { status, ...(plan === undefined ? {} : { plan }) };
  }

  /** Changes outside the plan of `task` the agent is to ask about, handed out once; empty when none wait. */
  takeOutsideQuestion(session: SessionId, task: TaskId): readonly string[] {
    const status = this.state.read(session);
    const watch = status.planWatch;
    if (watch === undefined || watch.pending.length === 0 || !watch.task.equals(task)) {
      return [];
    }
    this.state.write(session, { ...status, planWatch: { ...watch, pending: [] } });
    return watch.pending;
  }

  /** The reminder is handed out once: on the next prompt or session start after a checkpoint. */
  takeReminder(session: SessionId): boolean {
    const status = this.state.read(session);
    if (!status.reminderPending) {
      return false;
    }
    this.state.write(session, { ...status, reminderPending: false });
    return true;
  }

  /** A part of the snapshot that fails stays empty; the checkpoint is still written. Returns its plan, if read. */
  private write(session: SessionId, now: Timestamp, task: CheckpointTask): readonly ChangeProgress[] | undefined {
    const content = this.snapshot.take({ project: task.project.id, root: task.project.root, changes: task.changes ?? [] });
    this.journal.appendRecord(
      journalEntry<CheckpointRecorded>(
        'checkpoint.recorded',
        { source: 'estimetry', session: session.value, ...content },
        { ...this.meta.at(now), project: task.project.id, task: task.id },
      ),
    );
    return content.plan;
  }
}

/**
 * The watch after a checkpoint with `plan`: changes newly moved outside the plan
 * wait for their question, each once. A watch of another task starts anew, as
 * the first checkpoint of a session does; a task without groups is not checked.
 */
function watched(previous: PlanWatch | undefined, task: CheckpointTask, plan: readonly ChangeProgress[]): PlanWatch {
  const same = previous?.task.equals(task.id) === true ? previous : undefined;
  const groups = task.groups ?? [];
  const asked = same?.asked ?? [];
  const moved = groups.length === 0 ? [] : outsidePlan(same?.ticks, plan, [...groups, ...(task.extraChanges ?? [])]);
  const fresh = moved.filter((change) => !asked.includes(change));
  return { task: task.id, ticks: planTicks(plan), asked: [...asked, ...fresh], pending: [...(same?.pending ?? []), ...fresh] };
}
