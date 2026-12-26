import { execFile } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { BoardError } from './board.ts';

const run = promisify(execFile);

export async function resolveRepo(dir: string): Promise<{ path: string; name: string }> {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new BoardError(`フォルダが見つかりません: ${dir}`);
  let root = dir;
  try {
    const { stdout } = await run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel'], { cwd: dir });
    const [common = '', top = ''] = stdout.trim().split(/\r?\n/);
    root = path.basename(common) === '.git' ? path.dirname(common) : top;
  } catch { /* git の外 */ }
  const real = realpathSync.native(root);
  return { path: real, name: path.basename(real) || real };
}
