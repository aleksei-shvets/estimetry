import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { parse, stringify } from 'yaml';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { SessionBinding } from '../../src/application/ports/session-bindings.js';
import { plainOf } from '../support/hook-fakes.js';
import { describe, expect, it } from 'vitest';
import { Estimate } from '../../src/domain/estimate/estimate.js';
import { EstimatePart } from '../../src/domain/estimate/estimate-part.js';
import { EstimateRevision } from '../../src/domain/estimate/estimate-revision.js';
import { ThreePointEstimate } from '../../src/domain/estimate/three-point-estimate.js';
import { SessionId } from '../../src/domain/measurement/session-id.js';
import { Extra } from '../../src/domain/measurement/extra.js';
import { Project } from '../../src/domain/project/project.js';
import { ProjectId } from '../../src/domain/project/project-id.js';
import { Author } from '../../src/domain/shared/author.js';
import { Timestamp } from '../../src/domain/shared/timestamp.js';
import { Task } from '../../src/domain/task/task.js';
import { TaskId } from '../../src/domain/task/task-id.js';
import { DEFAULT_TASK_TYPES, TaskType } from '../../src/domain/task/task-type.js';
import { FsProjectLocator } from '../../src/infrastructure/fs/fs-project-locator.js';
import { StorageLayout } from '../../src/infrastructure/fs/storage-layout.js';
import { FsGitHead } from '../../src/infrastructure/git/fs-git-head.js';
import { GitSnapshotsCli, numstat } from '../../src/infrastructure/git/git-snapshots.js';
import { FileProjectRepository } from '../../src/infrastructure/persistence/file-project-repository.js';
import { FileTaskRepository } from '../../src/infrastructure/persistence/file-task-repository.js';
import { FileTaskStatusReader } from '../../src/infrastructure/persistence/file-task-status-reader.js';
import { JsonlEventJournal } from '../../src/infrastructure/persistence/jsonl-event-journal.js';
import { YamlCheckpointState, YamlSessionStore } from '../../src/infrastructure/persistence/yaml-session-store.js';
import { YamlConfigStore } from '../../src/infrastructure/persistence/yaml-config-store.js';
import { YamlProgressState } from '../../src/infrastructure/persistence/yaml-progress-state.js';
import { NodeProjectFiles } from '../../src/infrastructure/fs/node-project-files.js';
import { ROOT, spawnNode } from '../support/cli.js';
import { tempDir } from '../support/temp-dir.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
function repo(): string {
  const dir = tempDir('repo-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'user.name', 'Dev');
  return dir;
}
const s1 = SessionId.parse('s1');

describe('YamlSessionStore and YamlCheckpointState', () => {
  it('stores bindings and checkpoint state apart, finds the sessions of a project', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const store = new YamlSessionStore(layout);
    const state = new YamlCheckpointState(layout);
    expect(store.get(s1)).toBeUndefined();
    store.update(s1, () => ({ session: SessionId.parse('s1'), project: ProjectId.parse('api'), root: '/work/api', task: TaskId.parse('T-1'), since: Timestamp.parse('2026-10-27T09:00:00.000Z'), everBound: true }));
    state.write(s1, { lastAt: '2026-10-27T10:00:00.000Z', reminderPending: true, lastSeenAt: '2026-10-27T10:00:00.000Z' });
    expect(plainOf(store.get(s1) as SessionBinding)).toMatchObject({ task: 'T-1', everBound: true });
    expect(state.read(s1)).toEqual({ lastAt: '2026-10-27T10:00:00.000Z', reminderPending: true, lastSeenAt: '2026-10-27T10:00:00.000Z' });
    expect(store.ofProject(ProjectId.parse('api')).map((b) => b.session.value)).toEqual(['s1']);
    expect(store.ofProject(ProjectId.parse('web'))).toEqual([]);
    expect(store.update(s1, () => undefined)?.task?.toString()).toBe('T-1');
    writeFileSync(layout.sessionBinding('s1'), 'session: [');
    expect(store.get(s1)).toBeUndefined();
  });

  it('keeps the mark that the session saw no task in progress; a binding written before it reads without it', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const store = new YamlSessionStore(layout);
    store.update(s1, () => ({ session: s1, project: ProjectId.parse('api'), root: '/work/api', checkedAt: Timestamp.parse('2026-10-27T09:00:00.000Z'), sawNoTask: true }));
    expect(parse(readFileSync(layout.sessionBinding('s1'), 'utf8'))).toMatchObject({ sawNoTask: true });
    expect(store.get(s1)?.sawNoTask).toBe(true);
    writeFileSync(layout.sessionBinding('s1'), stringify({ schemaVersion: 1, session: 's1', project: 'api', root: '/work/api', checkedAt: '2026-10-27T09:00:00.000Z' }));
    expect(plainOf(store.get(s1) as SessionBinding)).toEqual({ session: 's1', project: 'api', root: '/work/api', checkedAt: '2026-10-27T09:00:00.000Z' });
  });

  it('keeps the watch of the plan of a session; a state written before it, or a broken watch, reads without it', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const state = new YamlCheckpointState(layout);
    const planWatch = { task: TaskId.parse('T-13'), ticks: { own: 3, fixes: 5 }, asked: ['fixes'], pending: ['fixes'] };
    state.write(s1, { lastAt: '2026-12-14T10:00:00.000Z', planWatch });
    expect(parse(readFileSync(layout.sessionCheckpoints('s1'), 'utf8'))).toMatchObject({ planWatch: { task: 'T-13', ticks: { own: 3, fixes: 5 } } });
    const read = state.read(s1);
    expect(read.planWatch?.task.toString()).toBe('T-13');
    expect(read.planWatch).toMatchObject({ ticks: { own: 3, fixes: 5 }, asked: ['fixes'], pending: ['fixes'] });
    writeFileSync(layout.sessionCheckpoints('s1'), stringify({ schemaVersion: 1, lastAt: '2026-12-14T10:00:00.000Z', reminderPending: true }));
    expect(state.read(s1)).toEqual({ lastAt: '2026-12-14T10:00:00.000Z', reminderPending: true });
    writeFileSync(layout.sessionCheckpoints('s1'), stringify({ schemaVersion: 1, planWatch: { task: 'T-13', ticks: { own: 'x' }, asked: [], pending: [] } }));
    expect(state.read(s1)).toEqual({});
  });

  it('a binding changed in another process is not undone by checkpoint writes from parallel hooks', async () => {
    const home = join(tempDir(), 'home');
    const layout = new StorageLayout(home);
    new YamlSessionStore(layout).update(s1, () => ({ session: SessionId.parse('s1'), project: ProjectId.parse('api'), root: '/w', task: TaskId.parse('T-1') }));
    const dist = (p: string) => JSON.stringify(pathToFileURL(join(ROOT, 'dist', p)).href);
    const script = `
      const { YamlSessionStore, YamlCheckpointState } = await import(${dist('infrastructure/persistence/yaml-session-store.js')});
      const { StorageLayout } = await import(${dist('infrastructure/fs/storage-layout.js')});
      const { SessionId } = await import(${dist('domain/measurement/session-id.js')});
      const { TaskId } = await import(${dist('domain/task/task-id.js')});
      const layout = new StorageLayout(${JSON.stringify(home)});
      const id = SessionId.parse('s1');
      if (process.argv[1] === '0') {
        new YamlSessionStore(layout).update(id, (b) => ({ ...b, task: TaskId.parse('T-2') }));
      } else {
        for (let i = 0; i < 20; i++) new YamlCheckpointState(layout).write(id, { lastSeenAt: new Date().toISOString() });
      }
    `;
    const codes = await Promise.all(Array.from({ length: 6 }, (_, n) => spawnNode(['--input-type=module', '-e', script, String(n)])));
    expect(codes).toEqual(Array(6).fill(0));
    expect(new YamlSessionStore(layout).get(s1)?.task?.toString()).toBe('T-2');
  });
});

describe('JsonlEventJournal for hooks', () => {
  it('keeps records apart from activity and rotates the journal of sessions without a task', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const journal = new JsonlEventJournal(layout, 300);
    const event = { schemaVersion: 1, id: 'e1', ts: '2026-10-27T10:00:00.000Z', type: 'tool.used', author: 'a', project: 'api', data: { source: 'x', session: 's1' } };
    for (let i = 0; i < 5; i++) {
      journal.appendUnassigned(ProjectId.parse('api'), { ...event, id: `e${i}` } as never);
    }
    expect(journal.readUnassigned(ProjectId.parse('api')).length).toBeLessThan(5);
    expect(readFileSync(layout.unassignedJournal('api').replace('.jsonl', '.1.jsonl'), 'utf8')).toContain('"e0"');
  });

  it('twenty parallel receivers lose no line', async () => {
    const home = join(tempDir(), 'home');
    const dist = (p: string) => JSON.stringify(pathToFileURL(join(ROOT, 'dist', p)).href);
    const script = `
      const { JsonlEventJournal } = await import(${dist('infrastructure/persistence/jsonl-event-journal.js')});
      const { StorageLayout } = await import(${dist('infrastructure/fs/storage-layout.js')});
      const journal = new JsonlEventJournal(new StorageLayout(${JSON.stringify(home)}));
      const w = process.argv[1];
      for (let i = 0; i < 25; i++) journal.append({ schemaVersion: 1, id: w + '-' + i, ts: new Date().toISOString(), type: 'tool.used', author: 'a', task: 'T-1', project: 'api', data: { source: 'x', session: 's' + w } });
    `;
    const codes = await Promise.all(Array.from({ length: 20 }, (_, w) => spawnNode(['--input-type=module', '-e', script, String(w)])));
    expect(codes).toEqual(Array(20).fill(0));
    expect(new JsonlEventJournal(new StorageLayout(home)).readActivity(TaskId.parse('T-1'))).toHaveLength(500);
  });
});

describe('FileTaskStatusReader', () => {
  it('reads status from snapshots and lists the tasks in progress of a project', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const tasks = new FileTaskRepository(layout);
    const meta = (n: number) => ({ id: `m${n}`, at: Timestamp.parse('2026-10-27T10:00:00.000Z'), author: Author.of('a') });
    const api = ProjectId.parse('api');
    const t1 = Task.create({ id: tasks.nextId(), title: 'One', type: TaskType.of('feature', DEFAULT_TASK_TYPES), project: api }, meta(1));
    t1.start(api, meta(2));
    tasks.save(t1);
    const t2 = Task.create({ id: tasks.nextId(), title: 'Two', type: TaskType.of('feature', DEFAULT_TASK_TYPES), project: api }, meta(3));
    tasks.save(t2);
    const reader = new FileTaskStatusReader(layout);
    expect(reader.summary(TaskId.parse('T-1'))).toMatchObject({ title: 'One', status: 'in-progress', projects: [api], id: TaskId.parse('T-1') });
    expect(reader.inProgress(api).map((t) => t.id.toString())).toEqual(['T-1']);
    expect(reader.summary(TaskId.parse('T-9'))).toBeUndefined();
  });

  it('names the changes of the extra works of a task, each once, and none for a task without them', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const tasks = new FileTaskRepository(layout);
    const meta = (n: number) => ({ id: `m${n}`, at: Timestamp.parse('2026-10-27T10:00:00.000Z'), author: Author.of('a') });
    const api = ProjectId.parse('api');
    const task = Task.create({ id: tasks.nextId(), title: 'One', type: TaskType.of('feature', DEFAULT_TASK_TYPES), project: api }, meta(1));
    task.start(api, meta(2));
    tasks.save(task);
    const reader = new FileTaskStatusReader(layout);
    expect(reader.summary(task.id)).not.toHaveProperty('extraChanges');
    const again = tasks.find(task.id) as Task;
    again.recordExtra(Extra.of({ category: 'rework', description: 'a', change: 'hotfix' }), meta(3));
    again.recordExtra(Extra.of({ category: 'rework', description: 'b', change: 'hotfix' }), meta(4));
    again.recordExtra(Extra.of({ category: 'rework', description: 'c' }), meta(5));
    tasks.save(again);
    expect(reader.summary(task.id)?.extraChanges).toEqual(['hotfix']);
  });
});

describe('the changes of a task from its snapshot', () => {
  it('are those of the aggregate: the groups of every estimate since the start, also after a revision dropped one', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const tasks = new FileTaskRepository(layout);
    const meta = (n: number, at = '2026-10-27T10:00:00.000Z') => ({ id: `m${n}`, at: Timestamp.parse(at), author: Author.of('a') });
    const api = ProjectId.parse('api');
    const parts = (...groups: string[]) =>
      Estimate.of({
        parts: groups.map((group) => EstimatePart.of({ id: group, name: group, group, hours: ThreePointEstimate.of({ optimistic: 1, likely: 1, pessimistic: 1 }) })),
      });
    const task = Task.create({ id: tasks.nextId(), title: 'One', type: TaskType.of('feature', DEFAULT_TASK_TYPES), project: api }, meta(1));
    task.saveEstimate(parts('keep-a', 'drop-b'), undefined, meta(2));
    task.start(api, meta(3, '2026-10-27T09:00:00.000Z'));
    const revision = EstimateRevision.of({
      estimate: parts('keep-a'), reason: 'b dropped', category: 'missed-analysis', spent: 'exclude', at: Timestamp.parse('2026-10-27T09:50:00.000Z'), covers: [],
    });
    task.reviseEstimate(revision, meta(4));
    tasks.save(task);
    const summary = new FileTaskStatusReader(layout).summary(task.id);
    // The hook reads the snapshot, the CLI the aggregate: one value.
    expect(summary?.changes).toEqual(task.changes);
    expect(summary?.changes).toEqual(['keep-a', 'drop-b']);
    expect(summary?.groups).toEqual(['keep-a']);
  });

  it('of a snapshot before schema 4 are the groups of its current and first estimate, until the CLI rebuilds it', () => {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const tasks = new FileTaskRepository(layout);
    const meta = (n: number) => ({ id: `m${n}`, at: Timestamp.parse('2026-10-27T10:00:00.000Z'), author: Author.of('a') });
    const api = ProjectId.parse('api');
    const parts = (...groups: string[]) =>
      Estimate.of({
        parts: groups.map((group) => EstimatePart.of({ id: group, name: group, group, hours: ThreePointEstimate.of({ optimistic: 1, likely: 1, pessimistic: 1 }) })),
      });
    const revise = (task: Task, n: number, ...groups: string[]) =>
      task.reviseEstimate(
        EstimateRevision.of({ estimate: parts(...groups), reason: 'r', category: 'missed-analysis', spent: 'include', at: Timestamp.parse('2026-10-27T10:00:00.000Z'), covers: [] }),
        meta(n),
      );
    const task = Task.create({ id: tasks.nextId(), title: 'Old', type: TaskType.of('feature', DEFAULT_TASK_TYPES), project: api }, meta(1));
    task.saveEstimate(parts('a'), undefined, meta(2));
    task.start(api, meta(3));
    revise(task, 4, 'a', 'b');
    revise(task, 5, 'a', 'c');
    tasks.save(task);
    // The snapshot as a binary before schema 4 wrote it: no list of changes.
    const file = layout.taskSnapshot(task.id.toString());
    const { changes: _dropped, ...older } = parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    writeFileSync(file, stringify({ ...older, schemaVersion: 3 }));
    const reader = new FileTaskStatusReader(layout);
    expect(reader.summary(task.id)?.changes).toEqual(['a', 'c']);
    // The next CLI command rebuilds the snapshot from the journal: the intermediate revision is back.
    expect(tasks.find(task.id)?.changes).toEqual(['a', 'b', 'c']);
    expect(reader.summary(task.id)?.changes).toEqual(['a', 'b', 'c']);
  });
});

describe('FsProjectLocator', () => {
  function registry(paths: Record<string, string>) {
    const layout = new StorageLayout(join(tempDir(), 'home'));
    const projects = new FileProjectRepository(layout);
    for (const [id, path] of Object.entries(paths)) {
      projects.addIfAbsent(Project.register({ id: ProjectId.parse(id), name: id, path }, Author.of('a'), Timestamp.fromMillis(0)));
    }
    return new FsProjectLocator(layout);
  }

  it('finds the longest registered ancestor through symlinks and from a git worktree', () => {
    const main = repo();
    git(main, 'commit', '-q', '--allow-empty', '-m', 'x');
    mkdirSync(join(main, 'src', 'deep'), { recursive: true });
    const worktree = join(tempDir('wt-'), 'feature');
    git(main, 'worktree', 'add', '-q', worktree);
    const link = join(tempDir(), 'link');
    symlinkSync(main, link);
    const locator = registry({ app: main, nested: join(main, 'src') });
    expect(locator.locate(join(main, 'src', 'deep'))).toEqual({ id: ProjectId.parse('nested'), root: join(main, 'src') });
    expect(locator.locate(link)).toEqual({ id: ProjectId.parse('app'), root: main });
    expect(locator.locate(worktree)).toEqual({ id: ProjectId.parse('app'), root: main });
    expect(locator.locate(tempDir())).toBeUndefined();
    expect(locator.locate('/does/not/exist')).toBeUndefined();
  });
});

describe('FsGitHead and GitSnapshotsCli', () => {
  it('reads HEAD from loose and packed refs, detached and in a worktree, without git', () => {
    const dir = repo();
    const head = new FsGitHead();
    expect(head.head(dir)).toBeUndefined(); // no commit yet
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'a');
    const sha = git(dir, 'rev-parse', 'HEAD');
    expect(head.head(dir)).toBe(sha);
    git(dir, 'pack-refs', '--all');
    expect(head.head(dir)).toBe(sha);
    const worktree = join(tempDir('wt-'), 'w');
    git(dir, 'worktree', 'add', '-q', worktree);
    expect(head.head(worktree)).toBe(sha);
    git(dir, 'checkout', '-q', '--detach');
    expect(head.head(dir)).toBe(sha);
    expect(head.head(tempDir())).toBeUndefined();
  });

  it('reports changes of the working copy and the last commit with its patch id', () => {
    const dir = repo();
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'first');
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n');
    writeFileSync(join(dir, 'logo.bin'), Buffer.from([0, 1, 2, 0, 255]));
    git(dir, 'add', 'logo.bin');
    writeFileSync(join(dir, 'new.txt'), 'x\n');
    const snapshots = new GitSnapshotsCli();
    expect(snapshots.workingTree(dir)).toEqual({
      files: [
        { path: 'a.txt', added: 2, deleted: 0 },
        { path: 'logo.bin', added: null, deleted: null },
      ],
      untracked: 1,
    });
    git(dir, 'commit', '-q', '-am', 'second');
    const commit = snapshots.commit(dir);
    expect(commit).toMatchObject({ sha: git(dir, 'rev-parse', 'HEAD'), parents: [git(dir, 'rev-parse', 'HEAD~1')] });
    expect(commit?.patchId).toMatch(/^[0-9a-f]{40}$/);
    expect(commit?.files.map((f) => f.path).sort()).toEqual(['a.txt', 'logo.bin']);
    expect(snapshots.workingTree(tempDir())).toBeUndefined();
    expect(numstat('3\t1\tsrc/x.ts\n-\t-\timg.png\ngarbage')).toEqual([
      { path: 'src/x.ts', added: 3, deleted: 1 },
      { path: 'img.png', added: null, deleted: null },
    ]);
  });
});

describe('YamlConfigStore checkpoint interval', () => {
  it('defaults to 20, accepts 10–30 and reports anything else with the setting name', () => {
    const root = join(tempDir(), 'home');
    mkdirSync(root);
    const store = new YamlConfigStore(new StorageLayout(root), () => 'x');
    expect(store.checkpointInterval()).toEqual({ minutes: 20 });
    writeFileSync(join(root, 'config.yaml'), 'measurement:\n  checkpointMinutes: 15\n');
    expect(store.checkpointInterval()).toEqual({ minutes: 15 });
    writeFileSync(join(root, 'config.yaml'), 'measurement:\n  checkpointMinutes: 45\n');
    expect(store.checkpointInterval()).toMatchObject({ minutes: 20, problem: expect.stringContaining('measurement.checkpointMinutes') });
  });
});

describe('archive listing and the progress cache', () => {
  it('lists subdirectories without a stat, gives the ctime on request, and a missing directory is empty', () => {
    const dir = tempDir('list-');
    mkdirSync(join(dir, 'b'));
    mkdirSync(join(dir, 'a'));
    writeFileSync(join(dir, 'file.md'), '');
    const before = Date.now() - 1000;
    const files = new NodeProjectFiles();
    expect(files.list(dir)).toEqual(['a', 'b']);
    expect(files.changedAt(join(dir, 'a'))).toBeGreaterThanOrEqual(before);
    expect(files.changedAt(join(dir, 'missing'))).toBeUndefined();
    expect(files.list(join(dir, 'missing'))).toEqual([]);
  });

  it('keeps seen directories per task and treats a broken cache as missing', () => {
    const layout = new StorageLayout(tempDir('progress-'));
    const state = new YamlProgressState(layout);
    expect(state.read(TaskId.parse('T-1'))).toBeUndefined();
    state.write(TaskId.parse('T-1'), { directories: { api: ['2026-11-02-plan-progress'] } });
    expect(state.read(TaskId.parse('T-1'))).toEqual({ directories: { api: ['2026-11-02-plan-progress'] } });
    writeFileSync(layout.taskProgress('T-1'), 'directories: [oops');
    expect(state.read(TaskId.parse('T-1'))).toBeUndefined();
    writeFileSync(layout.taskProgress('T-1'), 'directories: { api: [1] }\n');
    expect(state.read(TaskId.parse('T-1'))).toBeUndefined();
    expect(() => TaskId.parse('../x')).toThrow(); // a path never reaches the store: it is no TaskId
  });

  it('keeps the mark of a proposal by a done plan; a cache written before it reads without it', () => {
    const layout = new StorageLayout(tempDir('progress-'));
    const state = new YamlProgressState(layout);
    state.write(TaskId.parse('T-1'), { directories: { api: [] }, planDoneProposed: true });
    expect(state.read(TaskId.parse('T-1'))).toEqual({ directories: { api: [] }, planDoneProposed: true });
    state.write(TaskId.parse('T-1'), { directories: { api: [] } });
    expect(readFileSync(layout.taskProgress('T-1'), 'utf8')).not.toContain('planDoneProposed');
    writeFileSync(layout.taskProgress('T-1'), 'schemaVersion: 1\ndirectories: { api: [a] }\n');
    expect(state.read(TaskId.parse('T-1'))).toEqual({ directories: { api: ['a'] } });
  });
});
