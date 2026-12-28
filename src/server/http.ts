import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, Command, ServerMsg } from '../shared/protocol.ts';
import type { Settings } from '../shared/types.ts';
import { addLayer, addRepo, BoardError, move, remove, rename, setCollapsed } from './board.ts';
import type { Manager } from './manager.ts';
import { resolveRepo } from './repo.ts';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message = '') { super(message); this.status = status; }
}

async function readJson(q: http.IncomingMessage): Promise<any> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of q) {
    size += c.length;
    if (size > 20e6) throw new HttpError(413, '入力が大きすぎます');
    parts.push(c);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new HttpError(400, 'JSON を読めません'); }
}

function mergeSettings(now: Settings, patch: Partial<Settings>): Settings {
  const s: Settings = { ...now, ...patch, keys: { ...now.keys, ...patch.keys } };
  const keys = Object.values(s.keys);
  if (typeof s.sound !== 'boolean') throw new BoardError('音の設定が正しくありません');
  if (!Number.isInteger(s.addLimit) || s.addLimit < 1 || s.addLimit > 100) throw new BoardError('追加の上限は1から100までの整数で指定してください');
  if (!Number.isInteger(s.zoom) || s.zoom < 50 || s.zoom > 300) throw new BoardError('拡大率は50から300までの整数で指定してください');
  if (keys.some(k => typeof k !== 'string' || !/^Mod\+(Shift\+)?[^+\s]+$/.test(k))) throw new BoardError('キーの割り当てが正しくありません');
  if (new Set(keys).size < keys.length) throw new BoardError('同じキーは2つの操作に割り当てられません');
  return { sound: s.sound, addLimit: s.addLimit, zoom: s.zoom, keys: { overview: s.keys.overview, nextStopped: s.keys.nextStopped, toggleFocus: s.keys.toggleFocus } };
}

function webUrl(text: string): string {
  const u = URL.canParse(text) ? new URL(text) : null;
  if (u?.protocol !== 'http:' && u?.protocol !== 'https:') throw new BoardError('開けるのは http と https のリンクだけです');
  return u.href;
}

async function execute(m: Manager, c: Command, openLink?: (url: string) => void): Promise<{ id?: string }> {
  switch (c.type) {
    case 'addRepo': {
      const dir = c.path.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/^~(?=$|[\\/])/, homedir());
      if (!path.isAbsolute(dir)) throw new BoardError('フォルダは / か ~ から始まるパスで入力してください');
      const repo = await resolveRepo(dir);
      let id = '';
      m.update(b => { const r = addRepo(b, repo); id = r.id; return r.board; });
      return { id };
    }
    case 'addLayer': {
      let id = '';
      m.update(b => { const r = addLayer(b, c.parentId, c.name); id = r.id; return r.board; });
      return { id };
    }
    case 'create': return { id: m.create(c.containerId, { title: c.title, purpose: c.purpose, background: c.background, prompt: c.prompt }) };
    case 'rename': m.update(b => rename(b, c.id, c.name)); return {};
    case 'move': m.update(b => move(b, c.id, c.to, c.index)); return {};
    case 'remove':
      if (m.board.sessions[c.id]) await m.close(c.id);
      else m.update(b => remove(b, c.id));
      return {};
    case 'collapse': m.update(b => setCollapsed(b, c.id, c.collapsed)); return {};
    case 'open': m.open(c.id); return {};
    case 'start': m.start(c.ids); return {};
    case 'link': openLink?.(webUrl(String(c.url))); return {};
    case 'overview': m.setOverview(c.id, c.purpose, c.background); return {};
    case 'answer': m.answer(c.id, c.decisionId, c.answer); return {};
    case 'settings': m.update(b => ({ ...b, settings: mergeSettings(b.settings, c.settings) })); return {};
    default: throw new BoardError('知らない命令です');
  }
}

async function agent(m: Manager, route: string, cardId: string, body: any, signal: AbortSignal): Promise<object | null> {
  // ここに足す処理は、どの agent からでも使える。ほかのセッションを動かすものは置かない。close は、呼び出し元が追加し、利用者が確認した完了だけを閉じる
  if (route === '/agent/hook') return m.hook(cardId, body, signal);
  if (route === '/agent/overview') { m.setOverview(cardId, String(body.purpose ?? ''), String(body.background ?? '')); return {}; }
  if (route === '/agent/remaining') { m.setRemaining(cardId, (body.left as unknown[]).map(String)); return {}; }
  if (route === '/agent/add') return { id: m.addFrom(cardId, body) };
  if (route === '/agent/list') return { sessions: m.listFrom(cardId) };
  if (route === '/agent/close') return { titles: await m.closeFrom(cardId, (body.ids as unknown[]).map(String)) };
  throw new HttpError(404);
}

export interface ServerOptions {
  manager: Manager;
  port: number;
  webDir: string;
  /** ログイン URL の期限 */
  loginMs?: number;
  onLogin?: () => void;
  openLink?: (url: string) => void;
}

/** 操作できるのは、最後にログインしたブラウザだけにする */
export async function startServer(o: ServerOptions): Promise<{ url: string; issueLogin(): string; close(): Promise<void> }> {
  const m = o.manager, newSecret = () => randomBytes(24).toString('hex');
  let host = '', secret: string | null = null, ticket: { key: string; until: number } | null = null;
  const local = (q: http.IncomingMessage) => q.headers.host === host || q.headers.host === host.replace('127.0.0.1', 'localhost');
  const origin = (q: http.IncomingMessage) => q.headers.origin === undefined || q.headers.origin === `http://${q.headers.host}`;
  const signedIn = (q: http.IncomingMessage) => (q.headers.cookie ?? '').split(/;\s*/).some(c => secret !== null && c.startsWith('cctl=') && same(c.slice(5), secret));

  async function handle(q: http.IncomingMessage, r: http.ServerResponse): Promise<void> {
    if (!local(q) || !origin(q)) throw new HttpError(403);
    const u = new URL(q.url!, `http://${host}`), route = u.pathname;
    const json = (x: object | null) => { r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(x)); };

    if (route.startsWith('/agent/') && q.method === 'POST') {
      const card = () => m.cardByToken((q.headers.authorization ?? '').replace(/^Bearer /, ''));
      if (!card()) throw new HttpError(401);
      const body = await readJson(q), id = card(), gone = new AbortController();
      if (!id) throw new HttpError(401);
      r.on('close', () => gone.abort());
      return json(await agent(m, route, id, body, gone.signal));
    }
    if (route === '/login' && q.method === 'GET' && ticket && performance.now() < ticket.until && same(u.searchParams.get('t') ?? '', ticket.key)) {
      ticket = null;
      secret = newSecret();
      for (const c of wss.clients) c.close(4001);
      o.onLogin?.();
      r.writeHead(302, { location: '/', 'set-cookie': `cctl=${secret}; Path=/; HttpOnly; SameSite=Strict` }).end();
      return;
    }
    const check = () => { if (!signedIn(q)) throw new HttpError(401, 'この画面からは操作できません。cctl start を実行したターミナルで Enter を押し、開き直してください'); };
    check();
    if (route === '/api/command' && q.method === 'POST') {
      const command = await readJson(q);
      // 受け取っている間に、別の画面がログインしていることがある
      check();
      return json(await execute(m, command, o.openLink));
    }

    const file = path.join(o.webDir, path.normalize(decodeURIComponent(route === '/' ? '/index.html' : route)));
    if (!file.startsWith(o.webDir + path.sep)) throw new HttpError(404);
    const data = await readFile(file).catch(() => { throw new HttpError(404); });
    r.writeHead(200, {
      'content-type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8`,
      'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
    }).end(data);
  }

  const server = http.createServer((q, r) => {
    handle(q, r).catch(e => {
      const status = e instanceof HttpError ? e.status : e instanceof BoardError ? 400 : 500;
      if (status === 500) console.error(e);
      if (!r.headersSent) r.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      r.end(JSON.stringify({ error: status === 500 ? '処理に失敗しました' : e.message }));
    });
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (q, socket, head) => {
    // 受け取り手のない error は、アプリ全体を終わらせる
    socket.on('error', () => socket.destroy());
    const no = !local(q) || !q.headers.origin || !origin(q) ? '403 Forbidden' : !signedIn(q) ? '401 Unauthorized' : q.url !== '/ws' ? '404 Not Found' : '';
    if (no) return void socket.end(`HTTP/1.1 ${no}\r\nConnection: close\r\n\r\n`);
    wss.handleUpgrade(q, socket, head, ws => serve(ws));
  });

  function serve(ws: WebSocket): void {
    const send = (x: ServerMsg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(x)); };
    const attached = new Map<string, () => void>();
    const onBoard = (board: typeof m.board) => send({ type: 'board', board });
    const onSound = (id: string, sound: 'attention' | 'done') => send({ type: 'sound', id, sound });
    const detach = (id: string) => { attached.get(id)?.(); attached.delete(id); };
    m.on('board', onBoard).on('sound', onSound);
    onBoard(m.board);
    ws.on('message', raw => {
      if (ws.readyState !== ws.OPEN) return;
      let c: ClientMsg;
      try { c = JSON.parse(String(raw)); } catch { return; }
      if (c.type === 'detach') return detach(c.id);
      const t = m.terminal(c.id);
      if (!t) return;
      if (c.type === 'input') t.write(String(c.data));
      if (c.type === 'resize') t.resize(c.cols, c.rows);
      if (c.type === 'attach') {
        const { id } = c;
        detach(id);
        t.resize(c.cols, c.rows);
        attached.set(id, t.attach(data => send({ type: 'snapshot', id, data }), data => send({ type: 'output', id, data })));
      }
    });
    ws.on('close', () => { for (const id of [...attached.keys()]) detach(id); m.off('board', onBoard).off('sound', onSound); });
    ws.on('error', () => ws.terminate());
  }

  await new Promise<void>((ok, no) => server.once('error', no).listen(o.port, '127.0.0.1', ok));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  m.url = `http://${host}`;
  return {
    url: m.url,
    issueLogin() {
      ticket = { key: newSecret(), until: performance.now() + (o.loginMs ?? 60_000) };
      return `${m.url}/login?t=${ticket.key}`;
    },
    close: () => new Promise(ok => { for (const c of wss.clients) c.terminate(); server.close(() => ok()); server.closeAllConnections(); }),
  };
}
