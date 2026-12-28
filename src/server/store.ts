import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Board } from '../shared/types.ts';
import { emptyBoard } from './board.ts';
import { isConversationId } from './status.ts';

export function loadBoard(dir: string): Board {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'board.json'), base = emptyBoard();
  if (!existsSync(file)) return base;
  try {
    const b = JSON.parse(readFileSync(file, 'utf8')) as Board;
    if (b.version !== 1 || !Array.isArray(b.repos) || typeof b.sessions !== 'object' || !b.sessions) throw new Error('形が違います');
    for (const s of Object.values(b.sessions)) Object.assign(s, { status: s.status === 'waiting' || s.status === 'done' ? s.status : 'stopped', decisions: [], hasConversation: s.hasConversation && isConversationId(s.claudeSessionId) });
    b.settings = { ...base.settings, ...b.settings, keys: { ...base.settings.keys, ...b.settings?.keys } };
    return b;
  } catch (e) {
    const kept = path.join(dir, `board.broken-${Date.now()}.json`);
    renameSync(file, kept);
    if (!process.env.VITEST) console.error(`保存ファイルを読めませんでした（${(e as Error).message}）。${kept} に残し、空の状態で始めます。`);
    return base;
  }
}

/** 続けて起きた変更をまとめて保存する */
export class Saver {
  #dir: string;
  #delay: number;
  #next: Board | null = null;
  #timer: NodeJS.Timeout | undefined;
  #writing: Promise<void> = Promise.resolve();

  constructor(dir: string, delayMs = 200) { this.#dir = dir; this.#delay = delayMs; }

  schedule(b: Board): void {
    this.#next = b;
    this.#timer ??= setTimeout(() => void this.flush().catch(e => console.error('保存に失敗しました:', e.message)), this.#delay);
  }

  flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const b = this.#next;
    this.#next = null;
    if (b) this.#writing = this.#writing.catch(() => {}).then(() => this.#write(b));
    return this.#writing;
  }

  async #write(b: Board): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    const file = path.join(this.#dir, 'board.json');
    // 判断項目は起動し直すと無効になる。コマンドや計画の内容を残さないよう、保存しない
    const sessions = Object.fromEntries(Object.entries(b.sessions).map(([id, s]) => [id, { ...s, decisions: [] }]));
    await writeFile(`${file}.tmp`, JSON.stringify({ ...b, sessions }));
    await rename(`${file}.tmp`, file);
  }
}
