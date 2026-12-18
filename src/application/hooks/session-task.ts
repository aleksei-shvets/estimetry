import type { SessionId } from '../../domain/measurement/session-id.js';
import type { Timestamp } from '../../domain/shared/timestamp.js';
import type { TaskId } from '../../domain/task/task-id.js';
import { isInProgress } from '../../domain/task/task-status.js';
import type { HookKind } from '../contracts/hook-adapter.js';
import type { LocatedProject } from '../ports/project-locator.js';
import type { SessionBinding, SessionBindings } from '../ports/session-bindings.js';
import type { TaskStatusReader, TaskSummary } from '../ports/task-status-reader.js';
import type { SessionWindow } from '../task/session-window.js';

/** "No task" is looked at again after this long, so a task started mid-turn is picked up soon. */
export const RECHECK_MS = 60_000;

export interface SessionTaskResult {
  readonly project: LocatedProject;
  readonly task?: TaskSummary;
  /** Tasks in progress when the session has none: the agent is asked whether the session serves one of them. */
  readonly candidates: readonly TaskSummary[];
}

/**
 * Which task a session serves (session-binding spec). A session binds by
 * itself only to a task started after it saw the project without tasks in
 * progress; otherwise the agent asks the user and runs `emt attach --session`.
 * A binding changes only under the lock of its file; binding writes the start
 * of the window into the task's journal and copies the session's events made
 * without a task since the task started.
 */
export class SessionTask {
  constructor(
    private readonly bindings: SessionBindings,
    private readonly tasks: TaskStatusReader,
    private readonly window: Pick<SessionWindow, 'open'>,
  ) {}

  resolve(session: SessionId, located: LocatedProject | undefined, kind: HookKind, now: Timestamp): SessionTaskResult | undefined {
    const current = this.bindings.get(session);
    const project = current ? { id: current.project, root: current.root } : located;
    if (project === undefined) {
      return undefined;
    }
    const bound = current?.task === undefined ? undefined : this.inProgress(current.task);
    if (bound) {
      return { project, task: bound, candidates: [] };
    }
    // A session unbound by closing its task stays without one until it starts again or is attached explicitly.
    if (current?.task === undefined && current?.closedTask !== undefined && kind !== 'session-start') {
      return { project, candidates: [] };
    }
    const fresh = current?.checkedAt !== undefined && now.toMillis() - current.checkedAt.toMillis() < RECHECK_MS;
    if (current?.task === undefined && fresh && kind !== 'session-start' && kind !== 'prompt') {
      return { project, candidates: [] };
    }

    let bindsNow: { binding: SessionBinding; task: TaskSummary } | undefined;
    let candidates: TaskSummary[] = [];
    const result = this.bindings.update(session, (latest) => {
      const meanwhile = latest?.task === undefined ? undefined : this.inProgress(latest.task);
      if (meanwhile) {
        return undefined; // another process bound the session while we looked
      }
      candidates = this.tasks.inProgress(project.id);
      const [only, ...others] = candidates;
      if (only && others.length === 0 && latest?.sawNoTask === true) {
        // The first window starts with the task, so work done before a backdated start counts too.
        const since = latest?.everBound || only.startedAt === undefined ? now : only.startedAt;
        const binding: SessionBinding = {
          session,
          project: project.id,
          root: project.root,
          task: only.id,
          since,
          everBound: true,
        };
        bindsNow = { binding, task: only };
        return binding;
      }
      return {
        session,
        project: project.id,
        root: project.root,
        checkedAt: now,
        ...(latest?.everBound ? { everBound: true } : {}),
        ...(candidates.length === 0 ? { sawNoTask: true } : {}),
      };
    });

    if (bindsNow) {
      // The first window starts with the task: the session's events since then come over from the project.
      this.window.open(session, { id: bindsNow.task.id, project: project.id }, bindsNow.binding.since ?? now, project.id);
      return { project, task: bindsNow.task, candidates: [] };
    }
    const task = result?.task === undefined ? undefined : this.inProgress(result.task);
    return task ? { project, task, candidates: [] } : { project, candidates };
  }

  private inProgress(task: TaskId): TaskSummary | undefined {
    const summary = this.tasks.summary(task);
    return summary !== undefined && isInProgress(summary.status) ? summary : undefined;
  }
}
