// claude の代わりになるテスト用プログラム。
// 起動すると引数を表示し、受け取った入力を [in …] と表示する。1行の入力は次の命令として扱う。
//   hook <JSON>   設定にある hook を実行し、出力を [hook …] と表示する
//   exit <番号>   終了する
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const settings = JSON.parse(args[args.indexOf('--settings') + 1] ?? '{}');
const at = args.findIndex(a => a === '--session-id' || a === '--resume');
const session_id = args[at + 1], prompt = args.includes('--') ? args.at(-1) : undefined;
console.log(`FAKE ${args[at]} ${session_id}`);
if (session_id === 'missing') { console.log(`No conversation found with session ID: ${session_id}`); process.exit(1); }

async function hook(h) {
  const groups = (settings.hooks?.[h.hook_event_name] ?? []).filter(g => !g.matcher || new RegExp(`^(${g.matcher})$`).test(h.tool_name ?? ''));
  for (const { command } of groups.flatMap(g => g.hooks)) {
    const p = spawn(command, { shell: true, stdio: ['pipe', 'pipe', 'inherit'] });
    p.stdin.end(JSON.stringify({ session_id, ...h }));
    let out = '';
    for await (const c of p.stdout) out += c;
    console.log(`[hook ${h.hook_event_name} ${out.trim() || 'なし'}]`);
  }
}

process.stdin.setRawMode?.(true);
process.stdin.setEncoding('utf8');
let line = '';
process.stdin.on('data', d => {
  console.log(`[in ${JSON.stringify(d)}]`);
  for (const c of d) {
    if (c !== '\r') { line += c; continue; }
    const [, name, rest] = /^(\w*) ?(.*)$/s.exec(line) ?? [];
    line = '';
    if (name === 'hook') void hook(JSON.parse(rest));
    if (name === 'exit') process.exit(Number(rest));
  }
});
if (process.env.CCTL_URL && !process.env.FAKE_QUIET) {
  await hook({ hook_event_name: 'SessionStart', source: args[at] === '--resume' ? 'resume' : 'startup' });
  if (prompt) await hook({ hook_event_name: 'UserPromptSubmit', prompt });
}
