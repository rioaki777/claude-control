import { useState } from 'react';
import type { KeyAction, Settings } from '../shared/types.ts';
import { send } from './api.ts';
import { Shell } from './Dialogs.tsx';
import { recordKey, showKey } from './keys.ts';

const NAMES: Record<KeyAction, string> = { overview: '全体に戻る', nextStopped: '次の停止中セッションへ移る', toggleFocus: '判断項目と端末の間を移る' };

export function SettingsPanel({ settings, isMac, onClose }: { settings: Settings; isMac: boolean; onClose(): void }) {
  const [keys, setKeys] = useState(settings.keys);
  return (
    <Shell title="設定" action="保存する" onClose={onClose} submit={f => send({ type: 'settings', settings: { addLimit: Number(f.get('limit')), zoom: Number(f.get('zoom')), keys } })}>
      <label>画面の拡大率（%）<input name="zoom" type="number" min={50} max={300} required defaultValue={settings.zoom} /></label>
      <p className="hint">拡大率は、次に画面を開いたときから使います。cctl start を実行したターミナルで Enter を押すと開き直せます。</p>
      <p className="hint">キーは、欄を選んで {isMac ? '⌘' : 'Ctrl+Alt'} と一緒に押すと変わります。</p>
      {(Object.keys(NAMES) as KeyAction[]).map(a => (
        <label key={a}>{NAMES[a]}
          <input readOnly value={showKey(keys[a], isMac)} onKeyDown={e => {
            const k = recordKey(e.nativeEvent, isMac);
            if (k) { e.preventDefault(); setKeys({ ...keys, [a]: k }); }
          }} />
        </label>
      ))}
      <label>1つのセッションから同時に追加できる数<input name="limit" type="number" min={1} max={100} required defaultValue={settings.addLimit} /></label>
    </Shell>
  );
}
