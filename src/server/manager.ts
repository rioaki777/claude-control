import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Answer, Board, Decision, Session } from '../shared/types.ts';
import { addSession, BoardError, ensureLayerPath, findContainer, remove } from './board.ts';
import { buildOutput, parseDecision } from './decisions.ts';
import { buildLaunch, OVERVIEW_REQUEST, remainingNote } from './launch.ts';
import { appRoot, cliMain } from './platform.ts';
import { applyDecisions, applyExit, applyHook, remaining, type Effect, type HookInput, type Sound } from './status.ts';
import { loadBoard, Saver } from './store.ts';
import { Terminal } from './terminal.ts';

/** resolve がないものは、回答を端末に任せて表示だけをする */
interface Pending { cardId: string; input: HookInput; resolve?: (out: object | null) => void }
interface NewSession { title: string; purpose?: string; background?: string; prompt?: string }

export class Manager extends EventEmitter<{ board: [Board]; sound: [string, Sound] }> {
  board: Board;
  /** hook の宛先。サーバーの起動後に決まる */
  url: string;
  #claude: [string, ...string[]];
  #saver: Saver;
  #terminals = new Map<string, Terminal>();
  #tokens = new Map<string, string>();
  #pending = new Map<string, Pending>();
  /** 起動してから SessionStart が届いたカード */
  #started = new Set<string>();
  #closing = false;

  constructor(o: { home: string; url: string; claude: [string, ...string[]] }) {
    super();
    this.board = loadBoard(o.home);
    this.url = o.url;
    this.#claude = o.claude;
    this.#saver = new Saver(o.home);
  }

  update(f: (b: Board) => Board): void {
    this.board = f(this.board);
    this.#saver.schedule(this.board);
    this.emit('board', this.board);
  }

  terminal(id: string): Terminal | undefined { return this.#terminals.get(id); }
  /** カードごとの合言葉。hook と `cctl` がどのセッションから来たかを見分ける */
  issueToken(id: string): string {
    const token = randomUUID();
    this.#tokens.set(token, id);
    return token;
  }
  cardByToken(token: string): string | null { return this.#tokens.get(token) ?? null; }

  #session(id: string): Session {
    const s = this.board.sessions[id];
    if (!s) throw new BoardError('セッションが見つかりません');
    return s;
  }

  #put(s: Session): void { this.update(b => ({ ...b, sessions: { ...b.sessions, [s.id]: s } })); }

  /** 状態の変化を反映し、消えた判断項目の hook を終わらせる */
  #apply({ session, sound }: Effect): void {
    for (const [id, p] of this.#pending)
      if (p.cardId === session.id && !session.decisions.some(d => d.id === id)) { this.#pending.delete(id); p.resolve?.(null); }
    this.#put(session);
    if (sound) this.emit('sound', session.id, sound);
  }

  // --- 追加、起動、終了 ---

  /** 起動せずに置く */
  place(containerId: string, init: NewSession & { parentId?: string }, after?: string): string {
    const r = addSession(this.board, containerId, init, after);
    this.update(() => r.board);
    return r.id;
  }

  create(containerId: string, init: NewSession): string {
    const id = this.place(containerId, init);
    this.#launch(id, init.prompt);
    return id;
  }

  /** agent からの追加。利用者が開始するまで動かさない */
  addFrom(cardId: string, init: NewSession & { layer?: string[] }): string {
    if (this.#session(cardId).parentId) throw new BoardError('追加されたセッションからは追加できません');
    const children = this.#children(cardId), limit = this.board.settings.addLimit;
    if (children.filter(s => s.status !== 'done').length >= limit)
      throw new BoardError(`同時に追加できるのは${limit}件までです。完了したセッションを待つか、不要なものを閉じてください`);
    const { repoId, containerId } = findContainer(this.board, cardId);
    let to = containerId;
    if (init.layer?.length) {
      const r = ensureLayerPath(this.board, repoId, init.layer);
      this.update(() => r.board);
      to = r.id;
    }
    const near = children.filter(s => findContainer(this.board, s.id).containerId === to).at(-1)?.id ?? cardId;
    const id = this.place(to, { ...init, parentId: cardId }, near);
    this.#put({ ...this.#session(id), status: 'waiting', seen: false, prompt: init.prompt?.trim() ?? '' });
    this.emit('sound', id, 'attention');
    return id;
  }

  #children(cardId: string): Session[] { return Object.values(this.board.sessions).filter(s => s.parentId === cardId); }

  listFrom(cardId: string): Pick<Session, 'id' | 'title' | 'status' | 'seen'>[] {
    return this.#children(cardId).map(({ id, title, status, seen }) => ({ id, title, status, seen }));
  }

  /** agent からの片付け。自分が追加し、利用者が結果を確認したものだけを閉じる。1つでも外れていれば、どれも閉じない */
  async closeFrom(cardId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) throw new BoardError('閉じるセッションの ID を指定してください');
    const children = this.#children(cardId);
    const targets = [...new Set(ids)].map(id => {
      const s = children.find(x => x.id === id);
      if (!s) throw new BoardError(`「${id}」は、このセッションが追加したものではありません`);
      if (s.status !== 'done') throw new BoardError(`「${s.title}」は完了していません。1件も閉じていません`);
      if (!s.seen) throw new BoardError(`「${s.title}」は利用者がまだ確認していません。画面で開いて結果を確かめるよう伝えてください。1件も閉じていません`);
      return s;
    });
    await Promise.all(targets.map(s => this.close(s.id)));
    return targets.map(s => s.title);
  }

  start(ids: string[]): void {
    if (ids.some(id => this.#session(id).status !== 'waiting')) throw new BoardError('すでに開始したセッションが含まれています');
    for (const id of new Set(ids)) {
      const { prompt, ...s } = this.#session(id);
      this.#put({ ...s, seen: true });
      this.#launch(id, prompt);
    }
  }

  open(id: string): void {
    const s = this.#session(id);
    if (!s.seen) this.#put({ ...s, seen: true });
    if (s.status !== 'waiting' && !this.#terminals.has(id)) this.#launch(id);
  }

  #launch(id: string, prompt?: string): void {
    // 一度使った ID は、会話がなくても --session-id に渡せない
    if (!this.#session(id).hasConversation) this.#put({ ...this.#session(id), claudeSessionId: randomUUID() });
    const s = this.#session(id), token = this.issueToken(id);
    const repo = this.board.repos.find(r => r.id === findContainer(this.board, id).repoId)!;
    const unix = (f: string) => f.replaceAll('\\', '/');
    const { args, env } = buildLaunch(s, {
      url: this.url, token, prompt, main: unix(cliMain), bin: path.join(appRoot, 'bin'),
      hookCommand: `"${unix(process.execPath)}" "${unix(cliMain)}" hook`,
    });
    const [file, ...first] = this.#claude;
    const t = new Terminal({ file, args: [...first, ...args], cwd: repo.path, env, cols: 120, rows: 40 });
    this.#terminals.set(id, t);
    this.#started.delete(id);
    this.#put({ ...s, status: s.status === 'done' && s.hasConversation ? 'done' : 'idle' });
    void t.exited.then(() => {
      this.#tokens.delete(token);
      if (this.#terminals.get(id) === t) this.#terminals.delete(id);
      const now = this.board.sessions[id];
      if (!now || this.#closing) return;
      const lost = s.hasConversation && !this.#started.has(id) && t.text().includes('No conversation found');
      this.#apply(applyExit(lost ? { ...now, hasConversation: false, claudeSessionId: randomUUID() } : now));
    });
  }

  async close(id: string): Promise<void> {
    const s = this.#session(id), t = this.#terminals.get(id);
    this.#apply({ session: { ...s, decisions: [] }, sound: null });
    this.#terminals.delete(id);
    this.update(b => remove(b, id));
    await t?.kill();
  }

  async shutdown(): Promise<void> {
    this.#closing = true;
    for (const p of this.#pending.values()) p.resolve?.(null);
    this.#pending.clear();
    await Promise.all([...this.#terminals.values()].map(t => t.kill()));
    await this.#saver.flush();
  }

  // --- claude からの通知と、画面からの回答 ---

  setOverview(id: string, purpose: string, background: string): void {
    this.#put({ ...this.#session(id), purpose: purpose.trim(), background: background.trim() });
  }

  setRemaining(id: string, left: string[]): void {
    const tasks = left.map(x => x.trim()).filter(Boolean).map((subject, i) => ({ id: `r${i}`, subject, status: 'pending' as const }));
    this.#put({ ...this.#session(id), tasks });
  }

  async hook(cardId: string, h: HookInput, signal: AbortSignal): Promise<object | null> {
    const s = this.board.sessions[cardId];
    if (!s) return null;
    if (h.hook_event_name === 'SessionStart') this.#started.add(cardId);

    const d = parseDecision(randomUUID(), h);
    if (d) {
      const wait = d.kind !== 'plan';
      // 出し直された計画は、前の計画と置き換える
      const kept = s.decisions.filter(x => wait || x.kind !== 'plan' || this.#pending.get(x.id)?.input.agent_id !== h.agent_id);
      return new Promise(resolve => {
        this.#pending.set(d.id, { cardId, input: h, resolve: wait ? resolve : undefined });
        this.#apply(applyDecisions(s, [...kept, d]));
        if (!wait) return resolve(null);
        signal.addEventListener('abort', () => this.#drop(cardId, x => x.id === d.id && !x.released), { once: true });
      });
    }

    if (h.hook_event_name === 'PostToolUse' || h.hook_event_name === 'PostToolUseFailure') this.#dropAnswered(cardId, h);
    this.#apply(applyHook(this.#session(cardId), h));

    const now = this.#session(cardId);
    if (h.hook_event_name !== 'UserPromptSubmit' || h.agent_id) return null;
    const notes: string[] = [];
    if (!now.purpose && !now.overviewRequested) {
      this.#put({ ...now, overviewRequested: true });
      notes.push(OVERVIEW_REQUEST);
    }
    // Claude Code のタスク一覧から来た残りは、Claude 自身が更新する
    const left = remaining(now)?.filter(t => t.id.startsWith('r')).map(t => t.subject) ?? [];
    if (left.length) notes.push(remainingNote(left));
    return notes.length ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: notes.join('\n') } } : null;
  }

  /** 端末で回答された項目を消す */
  #dropAnswered(cardId: string, h: HookInput): void {
    const same = this.#session(cardId).decisions.filter(d => this.#pending.get(d.id)?.input.agent_id === h.agent_id);
    const exact = same.filter(d => { const p = this.#pending.get(d.id)!.input; return p.tool_name === h.tool_name && isDeepStrictEqual(p.tool_input, h.tool_input); });
    // 断られたことは通知されない。端末でしか答えられない項目は、同じ agent が別のツールに進んだら回答済みとみなす
    const gone = exact.length ? exact : same.filter(d => d.released || d.kind === 'plan');
    this.#drop(cardId, d => gone.includes(d));
  }

  #drop(cardId: string, which: (d: Decision) => boolean): void {
    const s = this.board.sessions[cardId], rest = s?.decisions.filter(d => !which(d));
    if (s && rest!.length < s.decisions.length) this.#apply(applyDecisions(s, rest!));
  }

  answer(cardId: string, decisionId: string, a: Answer): void {
    const s = this.#session(cardId), p = this.#pending.get(decisionId), d = s.decisions.find(x => x.id === decisionId);
    if (!p || !d || d.released) throw new BoardError('この項目はすでに回答済みです');
    if (a.kind !== 'terminal') {
      if (!p.resolve || a.kind !== d.kind) throw new BoardError('この項目はターミナルで答えてください');
      if (a.kind === 'question' && d.kind === 'question') {
        if (d.items.some(i => !i.answerable)) throw new BoardError('この項目はターミナルで答えてください');
        if (d.items.some(i => !a.answers[i.key]?.some(v => v.trim()))) throw new BoardError('すべての項目に答えてください');
      }
    }
    const { resolve } = p;
    p.resolve = undefined;
    this.#apply(applyDecisions(s, a.kind === 'terminal' ? s.decisions.map(x => (x === d ? { ...x, released: true } : x)) : s.decisions.filter(x => x !== d)));
    resolve?.(buildOutput(p.input, a));
  }
}
