import { test as base, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addLayer, addRepo } from '../../src/server/board.ts';
import { startServer } from '../../src/server/http.ts';
import { Manager } from '../../src/server/manager.ts';
import type { HookInput } from '../../src/server/status.ts';
import type { TaskItem } from '../../src/shared/types.ts';

export { expect } from '@playwright/test';

export class AppDriver {
  home = mkdtempSync(path.join(tmpdir(), 'cctl-e-'));
  m = this.#manager();
  server!: Awaited<ReturnType<typeof startServer>>;
  page: Page;
  /** 普段のブラウザに渡したリンク */
  links: string[] = [];
  constructor(page: Page) { this.page = page; }

  #manager() { return new Manager({ home: this.home, url: '', claude: [process.execPath, path.resolve('test/fake-claude.mjs')] }); }
  async start() { this.server = await startServer({ manager: this.m, port: 0, webDir: path.resolve('dist/web'), openLink: u => { this.links.push(u); } }); }
  async stop() { await this.m.shutdown(); await this.server.close(); }
  async restart() { await this.stop(); this.m = this.#manager(); await this.start(); }
  /** fake-claude に SessionStart を送らせない。起動前に判断項目を置くテストで使う */
  quiet() { process.env.FAKE_QUIET = '1'; return this; }
  async show() { await this.page.goto(this.server.issueLogin()); }

  repo(name: string, dir = this.home): string {
    let id = '';
    this.m.update(b => { const r = addRepo(b, { path: dir, name }); id = r.id; return r.board; });
    return id;
  }
  layer(parent: string, name: string): string {
    let id = '';
    this.m.update(b => { const r = addLayer(b, parent, name); id = r.id; return r.board; });
    return id;
  }
  /** claude を起動せずにカードを置く */
  card(container: string, title: string, init: { purpose?: string; background?: string } = {}) {
    return this.m.place(container, { title, purpose: '目的の文', background: '背景の文', ...init });
  }
  hook(id: string, name: string, rest: Partial<HookInput> = {}) {
    return this.m.hook(id, { hook_event_name: name, session_id: this.m.board.sessions[id]!.claudeSessionId, ...rest }, new AbortController().signal);
  }
  tasks(id: string, tasks: TaskItem[]) {
    this.m.update(b => ({ ...b, sessions: { ...b.sessions, [id]: { ...b.sessions[id]!, tasks } } }));
  }
  ask(id: string, ...questions: object[]) {
    return this.hook(id, 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions } });
  }
  permit(id: string, command: string) {
    return this.hook(id, 'PermissionRequest', { tool_name: 'Bash', tool_input: { command } });
  }

  /** 画面案と同じ、2 repo × 4セッション */
  sample() {
    const shop = this.repo('shop-web'), admin = this.repo('admin-web', path.join(this.home, 'admin'));
    const pay = this.layer(shop, '決済'), card = this.layer(pay, 'カード払い'), search = this.layer(shop, '検索'), keep = this.layer(shop, '保守');
    const role = this.layer(admin, '権限管理'), report = this.layer(admin, '帳票');
    const ids = {
      secure: this.card(card, 'カード決済の3Dセキュア対応'), text: this.card(card, '決済エラー文言の見直し'),
      speed: this.card(search, '商品検索の速度改善'), deps: this.card(keep, '依存パッケージの更新'),
      viewer: this.card(role, '閲覧専用ロールの追加'), check: this.card(role, '権限チェックの共通化'),
      csv: this.card(report, '売上CSVの文字化け修正'), monthly: this.card(report, '月次レポートの自動送信'),
    };
    return { shop, admin, pay, card, search, keep, ids };
  }
}

export const test = base.extend<{ app: AppDriver }>({
  app: async ({ page }, use) => {
    const app = new AppDriver(page), errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await app.start();
    await use(app);
    delete process.env.FAKE_QUIET;
    await app.stop();
    if (errors.length) throw new Error(`画面でエラーが起きました: ${errors.join(' / ')}`);
  },
});
