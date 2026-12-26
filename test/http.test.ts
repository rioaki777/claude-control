import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startServer } from '../src/server/http.ts';
import { Manager } from '../src/server/manager.ts';
import type { Command, ServerMsg } from '../src/shared/protocol.ts';

let m: Manager, server: Awaited<ReturnType<typeof startServer>>, home: string, cookie: string;
beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'cctl-h-'));
  const webDir = path.join(home, 'web');
  mkdirSync(webDir); writeFileSync(path.join(webDir, 'index.html'), '<title>画面</title>'); writeFileSync(path.join(home, 'secret.txt'), 'x');
  m = new Manager({ home, url: '', claude: [process.execPath, path.resolve('test/fake-claude.mjs')] });
  server = await startServer({ manager: m, port: 0, webDir });
  const r = await fetch(server.loginUrl, { redirect: 'manual' });
  cookie = r.headers.get('set-cookie')!.split(';')[0]!;
});
afterEach(async () => { await m.shutdown(); await server.close(); });

const get = (p: string, headers: Record<string, string> = { cookie }) => new Promise<{ status: number; body: string }>((ok, no) =>
  http.get(server.url + p, { headers }, r => { let body = ''; r.on('data', c => { body += c; }).on('end', () => ok({ status: r.statusCode!, body })); }).on('error', no));
const command = async (c: Command | object, headers: Record<string, string> = { cookie }) => {
  const r = await fetch(`${server.url}/api/command`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(c) });
  return { status: r.status, ...(await r.json().catch(() => ({})) as { id?: string; error?: string }) };
};
const connect = (headers: Record<string, string>) => new Promise<{ ws: WebSocket; got: ServerMsg[] } | number>(ok => {
  const got: ServerMsg[] = [], ws = new WebSocket(server.url.replace('http', 'ws') + '/ws', { headers });
  ws.on('message', d => got.push(JSON.parse(String(d))));
  ws.on('open', () => ok({ ws, got })).on('unexpected-response', (_, r) => ok(r.statusCode!)).on('error', () => {});
});
const until = (f: () => unknown) => vi.waitFor(() => { if (!f()) throw new Error('まだ'); }, { timeout: 8000, interval: 20 });

test('合言葉で入ると cookie が付き、画面を返す', async () => {
  const r = await fetch(server.loginUrl, { redirect: 'manual' });
  expect([r.status, r.headers.get('location')]).toEqual([302, '/']);
  expect(r.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/);
  expect(await get('/')).toMatchObject({ status: 200, body: '<title>画面</title>' });
});

test('cookie か合言葉がなければ 401', async () => {
  expect((await get('/', {})).status).toBe(401);
  expect((await get('/login?t=wrong', {})).status).toBe(401);
  expect((await command({ type: 'addRepo', path: home }, {})).status).toBe(401);
  expect(await connect({ origin: server.url })).toBe(401);
});

test('拒否する WebSocket の相手が途中で切っても、アプリは落ちない', async () => {
  const port = Number(new URL(server.url).port);
  await Promise.all(Array.from({ length: 10 }, () => new Promise<void>(ok => {
    const c = net.connect(port, '127.0.0.1', () => {
      c.write('GET /ws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
      c.on('data', () => c.resetAndDestroy());
    });
    c.on('error', () => {}).on('close', () => ok());
  })));
  await new Promise(r => setTimeout(r, 100));
  expect((await get('/')).status).toBe(200);
});

test('Host が違うと 403、Origin が違う WebSocket と命令も 403', async () => {
  expect((await get('/', { cookie, host: 'evil.example' })).status).toBe(403);
  expect(await connect({ cookie, origin: 'http://evil.example' })).toBe(403);
  expect((await command({ type: 'addRepo', path: home }, { cookie, origin: 'http://evil.example' })).status).toBe(403);
});

test('画面のフォルダの外は返さない', async () => {
  expect((await get('/..%2fsecret.txt')).status).toBe(404);
  expect((await get('/%2e%2e/secret.txt')).status).toBe(404);
});

test('命令で repo、層、セッションを作り、誤りは理由を返す', async () => {
  const repo = (await command({ type: 'addRepo', path: home })).id!;
  const layer = (await command({ type: 'addLayer', parentId: repo, name: '決済' })).id!;
  const s = (await command({ type: 'create', containerId: layer, title: '文言' })).id!;
  expect(m.board.repos[0]!.layers[0]!.sessionIds).toEqual([s]);
  expect(await command({ type: 'remove', id: layer })).toMatchObject({ status: 400, error: '中身のある層は削除できません' });
  expect(await command({ type: 'addRepo', path: path.join(home, 'none') })).toMatchObject({ status: 400, error: expect.stringContaining('フォルダが見つかりません') });
  expect(await command({ type: 'なにか' })).toMatchObject({ status: 400 });
  await command({ type: 'remove', id: s });
  expect(m.board.sessions).toEqual({});
});

test('パスの ~ はホームフォルダとして扱う', async () => {
  await command({ type: 'addRepo', path: '~' });
  expect(m.board.repos[0]!.path.toLowerCase()).toBe(homedir().toLowerCase());
});

test('設定は範囲を確かめて保存する', async () => {
  expect((await command({ type: 'settings', settings: { sound: false } })).status).toBe(200);
  expect(m.board.settings).toMatchObject({ sound: false, addLimit: 10 });
  expect(await command({ type: 'settings', settings: { addLimit: 0 } })).toMatchObject({ status: 400 });
});

test('カードの合言葉では命令を使えず、cookie では agent の経路を使えない', async () => {
  const repo = (await command({ type: 'addRepo', path: home })).id!;
  await command({ type: 'create', containerId: repo, title: 't' });
  const r = await fetch(`${server.url}/agent/overview`, { method: 'POST', headers: { cookie }, body: '{}' });
  expect(r.status).toBe(401);
  expect((await command({ type: 'addRepo', path: home }, { authorization: 'Bearer x' })).status).toBe(401);
});

test('接続すると盤面が届き、attach すると写しのあとに出力が届く', async () => {
  const c = await connect({ cookie, origin: server.url });
  if (typeof c === 'number') throw new Error(String(c));
  const repo = (await command({ type: 'addRepo', path: home })).id!, id = (await command({ type: 'create', containerId: repo, title: 't' })).id!;
  await until(() => c.got.some(x => x.type === 'board' && x.board.sessions[id]));
  const send = (x: object) => c.ws.send(JSON.stringify(x)), text = () => c.got.map(x => ('data' in x ? x.data : '')).join('');
  send({ type: 'attach', id, cols: 90, rows: 30 });
  await until(() => text().includes('SessionStart'));
  send({ type: 'input', id, data: 'hello\r' });
  await until(() => text().includes('"hello'));
  const types = c.got.filter(x => 'data' in x).map(x => x.type);
  expect(types[0]).toBe('snapshot');
  expect(types.filter(x => x === 'snapshot')).toHaveLength(1);
  send({ type: 'detach', id });
  c.ws.send('こわれた入力');
  send({ type: 'input', id: 'none', data: 'x' });
  expect((await get('/')).status).toBe(200);
  c.ws.close();
});
