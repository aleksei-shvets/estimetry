import { fileList, type CommitRecorded } from '../../domain/progress/progress-records.js';
import type { Timestamp } from '../../domain/shared/timestamp.js';
import type { CommitHookAdapter, CommitNotice } from '../contracts/hook-adapter.js';
import type { EventJournal } from '../ports/event-journal.js';
import type { GitSnapshots } from '../ports/git-snapshot.js';
import type { ProjectLocator } from '../ports/project-locator.js';
import type { SessionBindings } from '../ports/session-bindings.js';
import type { TaskStatusReader } from '../ports/task-status-reader.js';
import type { EventMetaSource } from '../shared/event-meta-source.js';
import { journalEntry, projectEntry } from '../shared/journal-entry.js';
import type { RecentSessions } from './recent-sessions.js';
import type { ProjectId } from '../../domain/project/project-id.js';
import type { TaskId } from '../../domain/task/task-id.js';

/**
 * The task of a commit (commit-tracking spec): the session of the project that
 * was active last, within the idle threshold, decides — its task in progress,
 * or no task when it has none. Without an active session, the only task in
 * progress of the project.
 */
export class CommitTask {
  constructor(
    private readonly bindings: Pick<SessionBindings, 'ofProject'>,
    private readonly tasks: Pick<TaskStatusReader, 'inProgress'>,
    private readonly recent: RecentSessions,
  ) {}

  of(project: ProjectId, now: Timestamp): TaskId | undefined {
    const latest = this.bindings
      .ofProject(project)
      .map((binding) => ({ binding, seen: this.recent.lastSeen(binding.session) }))
      .filter(({ seen }) => this.recent.isRecent(seen, now))
      .sort((a, b) => (b.seen ?? 0) - (a.seen ?? 0))[0];
    const inProgress = this.tasks.inProgress(project);
    if (latest !== undefined) {
      // A session without a task, unbound by closing or not attached yet, keeps its commit out of any task.
      const task = latest.binding.task;
      return task !== undefined && inProgress.some((known) => known.id.equals(task)) ? task : undefined;
    }
    return inProgress.length === 1 ? inProgress[0]?.id : undefined;
  }
}

/** Records the commit a hook names: into the journal of its task, or of its project when it has none. */
export class CommitRecords {
  constructor(
    private readonly locator: Pick<ProjectLocator, 'locate'>,
    private readonly git: Pick<GitSnapshots, 'commit'>,
    private readonly task: CommitTask,
    private readonly journal: Pick<EventJournal, 'appendRecord' | 'appendUnassigned'>,
    private readonly meta: EventMetaSource,
  ) {}

  /** `now` is the moment the hook started; nothing is written outside an estimetry project or without the commit. */
  record(source: CommitHookAdapter, notice: CommitNotice, cwd: string, now: Timestamp): void {
    const project = this.locator.locate(cwd);
    if (project === undefined) {
      return;
    }
    const commit = this.git.commit(project.root, notice.sha);
    if (commit === undefined) {
      return;
    }
    const task = this.task.of(project.id, now);
    const data: CommitRecorded['data'] = {
      source: source.id,
      sha: commit.sha,
      parents: commit.parents,
      ...(commit.patchId === undefined ? {} : { patchId: commit.patchId }),
      authoredAt: commit.authoredAt,
      committedAt: commit.committedAt,
      ...fileList(commit.files),
    };
    const meta = { ...this.meta.at(now), project: project.id };
    if (task === undefined) {
      this.journal.appendUnassigned(project.id, projectEntry<CommitRecorded>('commit.recorded', data, meta));
    } else {
      this.journal.appendRecord(journalEntry<CommitRecorded>('commit.recorded', data, { ...meta, task }));
    }
  }
}
