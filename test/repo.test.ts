import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { resolveRepo } from '../src/server/repo.ts';

let base: string, main: string;
beforeAll(() => {
  base = mkdtempSync(path.join(tmpdir(), 'cctl-repo-'));
  main = path.join(base, 'shop-web');
  mkdirSync(path.join(main, 'src'), { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: main, stdio: 'pipe' });
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x'); git('worktree', 'add', '-q', '../wt-search');
});

test('root のフォルダ名を repo 名にする', async () =>
  expect(await resolveRepo(main)).toEqual({ path: realpathSync.native(main), name: 'shop-web' }));
test('worktree と下のフォルダは元の repo にまとまる', async () => {
  const want = await resolveRepo(main);
  expect(await resolveRepo(path.join(base, 'wt-search'))).toEqual(want);
  expect(await resolveRepo(path.join(main, 'src'))).toEqual(want);
});
test('git の外ではフォルダ名を使う', async () => {
  const plain = path.join(base, 'plain'); mkdirSync(plain);
  expect(await resolveRepo(plain)).toEqual({ path: realpathSync.native(plain), name: 'plain' });
});
test('ないフォルダは理由を付けて拒否する', async () =>
  expect(resolveRepo(path.join(base, 'nothing'))).rejects.toThrow('フォルダが見つかりません'));
