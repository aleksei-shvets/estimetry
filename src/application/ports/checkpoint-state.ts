import type { SessionId } from '../../domain/measurement/session-id.js';
import type { PlanTicks } from '../../domain/progress/outside-plan.js';
import type { TaskId } from '../../domain/task/task-id.js';

/**
 * What the checkpoints of a session saw of the plan of its task, for the
 * question about work outside it (session-binding spec, "Работа вне плана задачи").
 */
export interface PlanWatch {
  /** The task the plan was the plan of: another task starts the watch anew. */
  readonly task: TaskId;
  /** Ticked items of the active changes at the last checkpoint. */
  readonly ticks: PlanTicks;
  /** Changes outside the plan the session was asked about already: each is asked about once. */
  readonly asked: readonly string[];
  /** Changes outside the plan whose question waits for the next prompt or session start. */
  readonly pending: readonly string[];
}

/** Per-session state of checkpoints; written without a lock, so two checkpoints in a row are possible. */
export interface CheckpointStatus {
  readonly lastAt?: string;
  readonly reminderPending?: boolean;
  /** A configuration problem was reported for this session already. */
  readonly configReported?: boolean;
  /** Last hook call of the session, to find the active session of a commit. */
  readonly lastSeenAt?: string;
  /** Absent before the first checkpoint with a plan, and in states written before it was kept. */
  readonly planWatch?: PlanWatch;
}

/**
 * `sessions/<session>.checkpoint.yaml`. Every hook call of a session reads and
 * writes it; a checkpoint adds the plan it saw (one entry per active change),
 * so its size grows with the active changes of the working copy, not with time.
 */
export interface CheckpointState {
  read(session: SessionId): CheckpointStatus;
  write(session: SessionId, status: CheckpointStatus): void;
}
