import type { TaskId } from '../../domain/task/task-id.js';
/** Archive directories of each project already looked at for a task: a cache the journal can rebuild. */
export interface ProgressSeen {
  readonly directories: Readonly<Record<string, readonly string[]>>;
  /**
   * The proposal to close the task by a done plan was made (task-closing spec);
   * dropped when a checkpoint shows the plan below 100%. Absent in caches written before it was kept.
   */
  readonly planDoneProposed?: boolean;
}

/**
 * The cache `progress/<task>.yaml`; written without a lock, a lost write only
 * repeats a check or a proposal by a done plan. Read on every call of a bound
 * session by the look at the archive, and after a checkpoint by the look at a done plan.
 */
export interface ProgressState {
  /** Undefined when there is no cache or it cannot be read. */
  read(task: TaskId): ProgressSeen | undefined;
  write(task: TaskId, seen: ProgressSeen): void;
}
