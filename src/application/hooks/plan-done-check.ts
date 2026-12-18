import type { SessionId } from '../../domain/measurement/session-id.js';
import { planCompletion } from '../../domain/progress/plan-completion.js';
import type { ChangeProgress } from '../../domain/progress/progress-records.js';
import type { ProjectId } from '../../domain/project/project-id.js';
import type { Timestamp } from '../../domain/shared/timestamp.js';
import type { CloseProposals } from '../ports/close-proposals.js';
import type { ErrorReporter } from '../ports/error-reporter.js';
import type { TaskSummary } from '../ports/task-status-reader.js';
import type { ProgressLog } from './progress-log.js';

/**
 * A proposal to close a task when a checkpoint shows its plan 100% done
 * without an archive (task-closing spec). It comes once per done plan: the
 * mark in the progress cache is dropped when a checkpoint shows the plan below 100%.
 * Reads the cache only after a checkpoint, writes it only when the mark changes.
 */
export class PlanDoneCheck {
  constructor(
    private readonly progress: Pick<ProgressLog, 'planDoneProposed' | 'markPlanDone'>,
    private readonly proposals: Pick<CloseProposals, 'put'>,
    private readonly errors: ErrorReporter,
  ) {}

  /** `plan` is the plan of the checkpoint just written in `project`; never throws, the next checkpoint looks again. */
  check(task: TaskSummary, project: ProjectId, plan: readonly ChangeProgress[], session: SessionId, now: Timestamp): void {
    try {
      const completion = planCompletion({
        groups: task.groups ?? [],
        plan,
        project: project.value,
        ...(task.exclusions === undefined ? {} : { exclusions: task.exclusions }),
      });
      if (completion === 'below' && this.progress.planDoneProposed(task.id)) {
        this.progress.markPlanDone(task.id, false);
      } else if (completion === 'ticked' && !this.progress.planDoneProposed(task.id)) {
        this.proposals.put(task.id, { kind: 'plan-done', completedAt: now, session });
        this.progress.markPlanDone(task.id, true);
      }
    } catch (error) {
      this.errors.report('plan done', error);
    }
  }
}
