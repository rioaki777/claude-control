// 使い捨ての試作。2つの端末で claude を動かし、音声入力と hooks を確かめる。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import pty from 'node-pty';
import { WebSocketServer } from 'ws';
import { settings } from './settings.mjs';

const dir = import.meta.dirname, port = 47320, token = crypto.randomUUID();
if (process.platform === 'darwin')
  for (const a of ['arm64', 'x64']) {
    const f = path.join(dir, `node_modules/node-pty/prebuilds/darwin-${a}/spawn-helper`);
    if (fs.existsSync(f)) fs.chmodSync(f, 0o755);
  }
const claude = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' }).split(/\r?\n/)[0];
const files = {
  '/': ['index.html', 'text/html'],
  '/xterm.js': ['node_modules/@xterm/xterm/lib/xterm.js', 'text/javascript'],
  '/xterm.css': ['node_modules/@xterm/xterm/css/xterm.css', 'text/css'],
  '/fit.js': ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'text/javascript'],
};
const ok = q => q.headers.host === `127.0.0.1:${port}` && new URL(q.url, 'http://x').searchParams.get('t') === token;
const server = http.createServer((q, r) => {
  const p = new URL(q.url, 'http://x').pathname, f = files[p];
  if (!f || (p === '/' && !ok(q))) return r.writeHead(403).end();
  r.writeHead(200, { 'content-type': `${f[1]}; charset=utf-8` }).end(fs.readFileSync(path.join(dir, f[0])));
});
new WebSocketServer({ server, verifyClient: ({ req }) => ok(req) && req.headers.origin === `http://127.0.0.1:${port}` }).on('connection', ws => {
  const env = { ...process.env, SPIKE_LOG: path.join(dir, 'hooks.log'), TERM: 'xterm-256color' };
  for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_|TERM_PROGRAM)/.test(k)) delete env[k];
  const t = pty.spawn(claude, ['--settings', JSON.stringify(settings)], { cwd: process.argv[2] ?? process.cwd(), env, cols: 80, rows: 40 });
  t.onData(d => ws.send(d));
  t.onExit(() => ws.close());
  ws.on('message', m => { const d = JSON.parse(m); d.size ? t.resize(...d.size) : t.write(d.input); });
  ws.on('close', () => t.kill());
});
server.listen(port, '127.0.0.1', () => console.log(`Chrome で開いてください: http://127.0.0.1:${port}/?t=${token}`));
