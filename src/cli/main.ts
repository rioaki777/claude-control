#!/usr/bin/env node
import http from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { STATUS } from '../shared/session.ts';
import type { Session } from '../shared/types.ts';

const USAGE = `使い方:
  cctl start [--port 番号] [--no-open]
      アプリを起動し、画面を開きます。

  次の5つは、アプリが起動したセッションの中で使います。
  cctl add --title 題 [--purpose 目的] [--background 背景] [--layer 親/子] [--prompt 最初の指示]
      セッションを開始待ちで追加します。利用者が画面で開始すると動きます。--layer を省くと、呼び出したセッションの隣に置きます。
  cctl overview --purpose 目的 [--background 背景・前提]
      このセッションの概要を登録します。
  cctl remaining 残り1 [残り2 …]
      残っている作業を登録します。なくなったら cctl remaining --none を実行します。
  cctl list
      このセッションが追加したセッションの ID、状態、題を表示します。
  cctl close ID1 [ID2 …]
      このセッションが追加したセッションを閉じます。完了し、利用者が画面で確認したものだけを閉じられます。`;

const { CCTL_URL: url, CCTL_TOKEN: token } = process.env;

/** fetch は応答を300秒で打ち切るため、回答を待つ hook には使えない */
function post(route: string, body: string): Promise<{ status: number; body: string }> {
  return new Promise((ok, no) => {
    const q = http.request(url + route, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, r => {
      let text = '';
      r.setEncoding('utf8').on('data', d => { text += d; }).on('end', () => ok({ status: r.statusCode ?? 0, body: text })).on('error', no);
    });
    q.on('error', no).end(body);
  });
}

async function call(route: string, body: object): Promise<any> {
  if (!url || !token) throw new Error('アプリが起動したセッションの中で実行してください');
  const r = await post(route, JSON.stringify(body)).catch(() => { throw new Error('アプリに接続できません'); });
  const x = JSON.parse(r.body || '{}');
  if (r.status !== 200) throw new Error(x?.error || `アプリが ${r.status} を返しました`);
  return x;
}

/** 失敗しても何も決めずに終わり、claude の普段の画面に任せる */
async function hook(): Promise<void> {
  if (!url || !token) return;
  let input = '';
  for await (const c of process.stdin.setEncoding('utf8')) input += c;
  try {
    const r = await post('/agent/hook', input);
    if (r.status === 200 && r.body !== 'null') process.stdout.write(r.body);
  } catch { /* アプリが動いていない */ }
}

async function start(args: string[]): Promise<void> {
  if (process.env.CLAUDECODE || token) throw new Error('Claude Code の中からは起動できません。ターミナルで実行してください');
  const { values } = parseArgs({ args, options: { port: { type: 'string', default: '47321' }, 'no-open': { type: 'boolean', default: false } } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port には0から65535までの番号を指定してください');
  const [{ Manager }, { startServer }, { appRoot, ChromeWindow, findClaude, openLink }] =
    await Promise.all([import('../server/manager.ts'), import('../server/http.ts'), import('../server/platform.ts')]);
  const fake = process.env.CCTL_CLAUDE;
  const home = process.env.CCTL_HOME || path.join(homedir(), '.claude-control');
  const manager = new Manager({ home, url: '', claude: fake ? JSON.parse(fake) : [findClaude()] });
  const onLogin = () => console.log(`${new Date().toLocaleTimeString('ja-JP')} 画面がログインしました。`);
  const server = await startServer({ manager, port, webDir: path.join(appRoot, 'dist/web'), onLogin, openLink }).catch(e => {
    throw e.code === 'EADDRINUSE' ? new Error(`すでに起動しているか、ポート ${port} が使われています`) : e;
  });
  let stopping = false;
  const chrome = values['no-open'] ? null : new ChromeWindow(home, server.url);
  const show = async () => {
    if (!chrome) return console.log(`画面（60秒以内に1回だけ使えます）: ${server.issueLogin()}`);
    await chrome.open(() => server.issueLogin(), manager.board.settings.zoom).catch((e: Error) => { if (!stopping) console.error(e.message); });
  };
  console.log(`起動しました。操作できるのは、最後にログインした画面だけです。
画面を開き直すときは、ここで Enter を押してください。
このターミナルを閉じるか Ctrl+C を押すと、すべてのセッションが止まります。`);
  await show();
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await Promise.all([manager.shutdown(), chrome?.close()]);
    await server.close();
    process.exit(0);
  };
  let opening = Promise.resolve();
  process.stdin.on('data', () => { opening = opening.then(() => (stopping ? undefined : show())); });
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => void stop());
}

async function main([name, ...args]: string[]): Promise<void> {
  const text = { type: 'string' } as const;
  if (name === 'hook') return hook();
  if (name === 'start') return start(args);
  if (name === 'add') {
    const { values: v } = parseArgs({ args, options: { title: text, purpose: text, background: text, layer: text, prompt: text } });
    if (!v.title?.trim()) throw new Error('--title を指定してください');
    await call('/agent/add', { ...v, layer: v.layer?.split('/').map(x => x.trim()).filter(Boolean) });
    console.log(`「${v.title}」を開始待ちに追加しました。利用者が画面で開始するまで動きません。`);
    return;
  }
  if (name === 'overview') {
    const { values: v } = parseArgs({ args, options: { purpose: text, background: text } });
    if (!v.purpose?.trim()) throw new Error('--purpose を指定してください');
    await call('/agent/overview', v);
    console.log('登録しました');
    return;
  }
  if (name === 'remaining') {
    const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: { none: { type: 'boolean', default: false } } });
    if (!v.none && !positionals.length) throw new Error('残っている作業を指定してください。なければ --none を付けてください');
    await call('/agent/remaining', { left: v.none ? [] : positionals });
    console.log('登録しました');
    return;
  }
  if (name === 'list') {
    parseArgs({ args });
    const { sessions } = await call('/agent/list', {}) as { sessions: Pick<Session, 'id' | 'title' | 'status' | 'seen'>[] };
    for (const s of sessions) console.log(`${s.id}  ${STATUS[s.status]}${s.status === 'done' && !s.seen ? '（利用者が未確認）' : ''}  ${s.title.replace(/\s+/g, ' ')}`);
    if (!sessions.length) console.log('このセッションが追加したセッションはありません');
    return;
  }
  if (name === 'close') {
    const { positionals } = parseArgs({ args, allowPositionals: true });
    const { titles } = await call('/agent/close', { ids: positionals }) as { titles: string[] };
    console.log(`${titles.map(t => `「${t}」`).join('、')}を閉じました`);
    return;
  }
  if (name === '--help' || name === '-h') return console.log(USAGE);
  throw new Error(USAGE);
}

main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
