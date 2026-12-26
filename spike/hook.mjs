// hook の入力を1行ずつ記録する。SPIKE_REPLY（JSON ファイル）にイベント名の応答があれば返す。
import fs from 'node:fs';
const h = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(process.env.SPIKE_LOG, JSON.stringify(h) + '\n');
const file = process.env.SPIKE_REPLY;
if (file && fs.existsSync(file)) {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'))[`${h.hook_event_name}:${h.tool_name ?? ''}`];
  if (r) {
    await new Promise(f => setTimeout(f, r.wait ?? 0)); if (r.wait) fs.appendFileSync(process.env.SPIKE_LOG, JSON.stringify({ hook_event_name: 'WAITED', tool_name: h.tool_name }) + '\n');
    if (r.output) console.log(JSON.stringify(r.output));
    if (r.pick) {
      const answers = Object.fromEntries(h.tool_input.questions.map((q, i) => [q.question, r.pick[i]]));
      console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: h.hook_event_name, permissionDecision: 'allow', updatedInput: { ...h.tool_input, answers } } }));
    }
  }
}
