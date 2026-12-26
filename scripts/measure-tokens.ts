// 同じ指示を、アプリの引数を付けた場合と付けない場合に3回ずつ実行し、トークンの使用量を比べる。
// 使い方: node scripts/measure-tokens.ts [モデル名]   （Claude の利用枠を使います）
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addRepo } from '../src/server/board.ts';
import { startServer } from '../src/server/http.ts';
import { buildLaunch } from '../src/server/launch.ts';
import { Manager } from '../src/server/manager.ts';
import { appRoot, cliMain, findClaude } from '../src/server/platform.ts';

const PROMPT = 'price.mjs に、税抜価格と税率から税込価格（円未満切り捨て）を返す関数 withTax を書き、node:test のテストを price.test.mjs に3件書いて実行し、通ることを確かめて。';
const RUNS = 3, model = process.argv[2] ?? 'sonnet';
const temp = (name: string) => mkdtempSync(path.join(tmpdir(), name));
const m = new Manager({ home: temp('cctl-measure-'), url: '', claude: [findClaude()] });
const server = await startServer({ manager: m, port: 0, webDir: '.' });

interface Usage { tokens: number; output: number; cost: number; turns: number }
function run(app: boolean): Promise<Usage> {
  const cwd = temp('cctl-task-');
  writeFileSync(path.join(cwd, 'README.md'), '# 架空の店\n');
  let args: string[] = [], env: NodeJS.ProcessEnv = process.env;
  if (app) {
    let repo = '';
    m.update(b => { const r = addRepo(b, { path: cwd, name: 'x' }); repo = r.id; return r.board; });
    const id = m.place(repo, { title: '計測' }), node = `"${process.execPath.replaceAll('\\', '/')}" "${cliMain.replaceAll('\\', '/')}" hook`;
    ({ args, env } = buildLaunch(m.board.sessions[id]!, { url: server.url, token: m.issueToken(id), hookCommand: node, main: cliMain, bin: path.join(appRoot, 'bin') }));
  } else env = buildLaunch({ hasConversation: false } as never, { url: '', token: '', hookCommand: '', main: '', bin: '' }).env;
  return new Promise((ok, no) => {
    const p = spawn(findClaude(), [...args, '-p', '--output-format', 'json', '--model', model, '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash(node *)', '--', PROMPT], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.on('close', () => {
      try {
        const r = JSON.parse(out), u = r.usage;
        ok({ tokens: u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens, output: u.output_tokens, cost: r.total_cost_usd, turns: r.num_turns });
      } catch { no(new Error(out.slice(0, 500))); }
    });
  });
}

const all = await Promise.all(Array.from({ length: RUNS * 2 }, (_, i) => run(i % 2 === 1)));
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const sum = (rows: Usage[]) => ({ tokens: median(rows.map(r => r.tokens)), output: median(rows.map(r => r.output)), cost: median(rows.map(r => r.cost)), turns: median(rows.map(r => r.turns)) });
const plain = sum(all.filter((_, i) => i % 2 === 0)), app = sum(all.filter((_, i) => i % 2 === 1));
console.table(all.map((r, i) => ({ 種類: i % 2 ? 'アプリ' : '通常', ...r })));
console.table({ 通常の中央値: plain, アプリの中央値: app });
for (const k of ['tokens', 'output', 'cost'] as const) console.log(`${k} の差: ${((app[k] / plain[k] - 1) * 100).toFixed(1)}%`);
await m.shutdown();
await server.close();
