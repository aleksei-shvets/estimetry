import type { ActivityEvent } from '../../domain/measurement/activity-events.js';
import type { SessionId } from '../../domain/measurement/session-id.js';
import type { Timestamp } from '../../domain/shared/timestamp.js';
import type { HookTranslation } from '../contracts/hook-adapter.js';
import type { EventJournal } from '../ports/event-journal.js';
import type { SessionBindings } from '../ports/session-bindings.js';
import type { EventMetaSource } from '../shared/event-meta-source.js';
import { journalEntry, projectEntry } from '../shared/journal-entry.js';
import type { ChangeCompletions } from './change-completions.js';
import type { Checkpoints } from './checkpoints.js';
import type { PlanDoneCheck } from './plan-done-check.js';
import type { SessionTaskResult } from './session-task.js';
import type { ProjectId } from '../../domain/project/project-id.js';
import type { TaskId } from '../../domain/task/task-id.js';

/**
 * What every call of a session's hook leaves behind, whatever its kind: the
 * activity events in the journal of the task (or of the project when there is
 * none), the path of the session's log, the checkpoint with what its plan
 * shows (work outside the plan, a done plan) and a completed change.
 */
export class ActivityRecorder {
  constructor(
    private readonly journal: EventJournal,
    private readonly bindings: SessionBindings,
    private readonly checkpoints: Pick<Checkpoints, 'touch'>,
    private readonly completions: Pick<ChangeCompletions, 'check'>,
    private readonly meta: EventMetaSource,
    private readonly planDone: Pick<PlanDoneCheck, 'check'>,
  ) {}

  record(source: string, translation: HookTranslation, resolved: SessionTaskResult, now: Timestamp): void {
    const { session, kind } = translation;
    this.write(source, translation, now, resolved.project.id, resolved.task?.id);
    if (translation.transcript !== undefined && (kind === 'session-start' || kind === 'session-end')) {
      this.keepTranscript(session, translation.transcript);
    }
    const task = resolved.task;
    const touched = this.checkpoints.touch(
      session,
      kind,
      now,
      task === undefined
        ? undefined
        : {
            id: task.id,
            project: resolved.project,
            changes: task.changes ?? [],
            groups: task.groups ?? [],
            extraChanges: task.extraChanges ?? [],
          },
    );
    if (task !== undefined) {
      // A done plan first: an archive noticed in the same call replaces its proposal with its own.
      if (touched.plan !== undefined) {
        this.planDone.check(task, resolved.project.id, touched.plan, session, now);
      }
      this.completions.check(task, now, resolved.project.root, session);
    }
  }

  /** The path of the session's log, for imports outside the tool's environment. */
  private keepTranscript(session: SessionId, transcript: string): void {
    this.bindings.update(session, (current) =>
      current === undefined || current.transcript === transcript ? undefined : { ...current, transcript },
    );
  }

  private write(source: string, translation: HookTranslation, now: Timestamp, project: ProjectId, task: TaskId | undefined): void {
    for (const draft of translation.events) {
      const data = { ...draft.data, source, session: translation.session.value };
      const meta = { ...this.meta.at(now), project };
      if (task === undefined) {
        this.journal.appendUnassigned(project, projectEntry<ActivityEvent>(draft.type, data, meta));
      } else {
        this.journal.append(journalEntry<ActivityEvent>(draft.type, data, { ...meta, task }));
      }
    }
  }
}
