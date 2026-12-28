import type { Page } from '@playwright/test';
import { type AppDriver, expect, test } from './helpers.ts';

const q = (n: number, rest: object = {}) => ({
  question: `前提: 前提${n}\n判断: 判断${n}\n推奨の理由: 理由${n}`, header: `項目${n}`,
  options: [{ label: `案A${n}（推奨）`, description: `説明A${n}` }, { label: `案B${n}`, description: '' }], ...rest,
});
const open = async (app: AppDriver, page: Page, title = '検索の改善') => {
  await app.show();
  await page.getByRole('button', { name: new RegExp(title) }).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
};
const term = (page: Page) => page.getByTestId('terminal');
/** 端末に表示された文字 */
const screen = (page: Page) => term(page).locator('.xterm-rows');
const ready = (page: Page) => expect(screen(page)).toContainText('SessionStart');
const item = (page: Page, n: number) => page.getByTestId('question').nth(n);

test('最初の判断項目とその内部だけが開いている', async ({ app, page }) => {
  app.quiet();
  const id = app.card(app.repo('shop'), '検索の改善');
  void app.ask(id, q(1), q(2));
  await open(app, page);
  for (const t of ['前提1', '判断1', '案A1', '説明A1', '理由1']) await expect(item(page, 0).getByText(t, { exact: !['案A1', '理由1'].includes(t) }).last()).toBeVisible();
  await expect(item(page, 1).getByText('前提2', { exact: true })).toBeHidden();
  await item(page, 1).getByText('項目2', { exact: true }).click();
  await expect(item(page, 1).getByText('前提2', { exact: true })).toBeVisible();
  await item(page, 0).getByText('前提', { exact: true }).click();
  await expect(item(page, 0).getByText('前提1', { exact: true })).toBeHidden();
});

test('すべての項目に答えると送れる。自由記述と複数選択も使える', async ({ app, page }) => {
  app.quiet();
  const id = app.card(app.repo('shop'), '検索の改善'), result = app.ask(id, q(1), q(2, { multiSelect: true }));
  await open(app, page);
  const submit = page.getByRole('button', { name: '回答を送る' });
  await expect(submit).toBeDisabled();
  await item(page, 0).getByRole('radio', { name: /案A1/ }).check();
  await item(page, 0).getByLabel('自由記述').fill('30分ではなく1時間');
  await expect(item(page, 0).getByRole('radio', { name: /案A1/ })).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await item(page, 1).getByText('項目2', { exact: true }).click();
  await item(page, 1).getByRole('checkbox', { name: /案A2/ }).check();
  await item(page, 1).getByRole('checkbox', { name: /案B2/ }).check();
  await submit.click();
  expect(await result).toMatchObject({ hookSpecificOutput: { updatedInput: { answers: { [q(1).question]: '30分ではなく1時間', [q(2).question]: ['案A2（推奨）', '案B2'] } } } });
  await expect(page.getByTestId('question')).toHaveCount(0);
});

test('「ターミナルで答える」で判断項目が消え、端末にフォーカスが移る', async ({ app, page }) => {
  app.quiet();
  const id = app.card(app.repo('shop'), '検索の改善'), result = app.ask(id, q(1));
  await open(app, page);
  await page.getByRole('button', { name: 'ターミナルで答える' }).click();
  expect(await result).toBeNull();
  await expect(page.getByTestId('question')).toHaveCount(0);
  await expect(term(page).locator('textarea')).toBeFocused();
});

test('書きかけの回答は、ほかの画面から戻っても残る', async ({ app, page }) => {
  app.quiet();
  void app.ask(app.card(app.repo('shop'), '検索の改善'), q(1));
  await open(app, page);
  await page.getByLabel('自由記述').first().fill('別の案');
  await page.getByRole('button', { name: '全体に戻る' }).click();
  await page.getByRole('button', { name: /検索の改善/ }).first().click();
  await expect(page.getByLabel('自由記述').first()).toHaveValue('別の案');
});

test('同じ文の質問があると、表示だけにして端末での回答を促す', async ({ app, page }) => {
  app.quiet();
  void app.ask(app.card(app.repo('shop'), '検索の改善'), q(1), q(1));
  await open(app, page);
  await expect(page.getByRole('button', { name: '回答を送る' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ターミナルで答える' })).toBeVisible();
});

test('許可待ちは実行内容と3つのボタンを出す', async ({ app, page }) => {
  app.quiet();
  const id = app.card(app.repo('shop'), '検索の改善'), first = app.permit(id, 'npm test'), second = app.permit(id, 'rm -r tmp');
  await open(app, page);
  const box = page.getByTestId('permission');
  await expect(box).toHaveCount(2);
  await expect(box.first()).toContainText('Bash');
  await expect(box.first()).toContainText('npm test');
  await expect(box.first().getByRole('button')).toHaveText(['許可する', '許可しない', 'ターミナルで答える']);
  await box.first().getByRole('button', { name: '許可する' }).click();
  expect(await first).toMatchObject({ hookSpecificOutput: { decision: { behavior: 'allow' } } });
  await expect(box).toHaveCount(1);
  await box.getByRole('button', { name: '許可しない' }).click();
  expect(await second).toMatchObject({ hookSpecificOutput: { decision: { behavior: 'deny' } } });
});

test('計画の承認は計画の内容を表示する', async ({ app, page }) => {
  app.quiet();
  await app.hook(app.card(app.repo('shop'), '検索の改善'), 'PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: { plan: '# 計画\n1行足す' } });
  await open(app, page);
  await expect(page.getByTestId('plan')).toContainText('1行足す');
  await expect(page.getByTestId('plan').getByRole('button')).toHaveText(['ターミナルで答える']);
});

test('ほかに停止中の帯から移れ、全体にも戻れる', async ({ app, page }) => {
  app.quiet();
  const repo = app.repo('shop');
  app.card(repo, '検索の改善');
  void app.permit(app.card(repo, '決済の文言'), 'ls');
  await open(app, page);
  await page.getByRole('navigation', { name: 'ほかに停止中' }).getByRole('button', { name: /決済の文言/ }).click();
  await expect(page.getByRole('heading', { name: '決済の文言' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'ほかに停止中' })).toHaveCount(0);
  await page.getByRole('button', { name: '全体に戻る' }).click();
  await expect(page.getByTestId('card')).toHaveCount(2);
});

const area = async (page: Page, css: string) => (await page.locator(css).boundingBox())!;

test('左右のうち、フォーカスのある側が8割になる。端末の桁数は変えない', async ({ app, page }) => {
  app.quiet();
  const id = app.card(app.repo('shop'), '検索の改善');
  void app.ask(id, q(1), q(2), q(3), q(4));
  await open(app, page);
  const info = await area(page, '.info'), term1 = await area(page, '.term');
  expect(info.width).toBeCloseTo(1180 * 0.8, 0);
  expect(term1.x).toBeCloseTo(1180 * 0.8, 0);
  expect(info.y + info.height).toBeLessThanOrEqual(780);
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control+Alt'}+ArrowDown`);
  await expect.poll(async () => (await area(page, '.info')).width).toBeCloseTo(1180 * 0.2, 0);
  const term2 = await area(page, '.term');
  expect(term2.width).toBeCloseTo(1180 * 0.8, 0);
  expect(term2.width).toBe(term1.width);
  expect(term2.y).toBe((await area(page, '.title')).y);
  expect(term2.y + term2.height).toBeCloseTo(780, 0);
  // 見えている端をクリックしても切り替わる
  await page.getByText('決めてほしいこと').first().click();
  await expect.poll(async () => (await area(page, '.info')).width).toBeCloseTo(1180 * 0.8, 0);
  await page.mouse.click(1100, 500);
  await expect.poll(async () => (await area(page, '.info')).width).toBeCloseTo(1180 * 0.2, 0);
  expect(await page.locator('.detail').evaluate(e => e.scrollLeft)).toBe(0);
});

test('狭い側にある選択肢も、1回のクリックで選べる。答え終わると端末が広がる', async ({ app, page }) => {
  app.quiet();
  const id = app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  const result = app.ask(id, q(1));
  const radio = item(page, 0).getByRole('radio', { name: /案B1/ });
  await expect(radio).toBeVisible();
  expect((await area(page, '.info')).width).toBeCloseTo(1180 * 0.2, 0);
  await item(page, 0).getByText('案B1').click({ delay: 100 });
  await expect(radio).toBeChecked();
  await expect.poll(async () => (await area(page, '.info')).width).toBeCloseTo(1180 * 0.8, 0);
  await page.getByRole('button', { name: '回答を送る' }).click();
  await result;
  await expect.poll(async () => (await area(page, '.info')).width).toBeCloseTo(1180 * 0.2, 0);
});

test('幅が狭ければ上下に並べ、端末を200px以上見せる', async ({ app, page }) => {
  app.quiet();
  void app.ask(app.card(app.repo('shop'), '検索の改善'), q(1), q(2), q(3), q(4));
  await page.setViewportSize({ width: 700, height: 780 });
  await open(app, page);
  const term = await area(page, '.term'), info = await area(page, '.info');
  expect(term.width).toBe(700);
  expect(term.y).toBeGreaterThanOrEqual(info.y + info.height);
  expect(term.height).toBeGreaterThanOrEqual(200);
  expect(term.y + term.height).toBeCloseTo(780, 0);
});

test('日本語の変換を確定すると、端末に1回だけ届く', async ({ app, page }) => {
  app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  await ready(page);
  await term(page).click();
  const cdp = await page.context().newCDPSession(page);
  for (const text of ['け', 'けん', 'けんさ', '検査']) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await cdp.send('Input.insertText', { text: '検査' });
  await expect(screen(page)).toContainText('[in "検査"]');
  await page.waitForTimeout(200);
  expect((await screen(page).innerText()).match(/\[in/g)).toHaveLength(1);
});

test('Shift+Enter は改行として送り、Enter は送信になる', async ({ app, page }) => {
  app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  await ready(page);
  await term(page).click();
  await page.keyboard.press('Shift+Enter');
  await expect(screen(page)).toContainText('[in "\\u001b\\r"]');
  await page.keyboard.press('Enter');
  await expect(screen(page)).toContainText('[in "\\r"]');
  expect((await screen(page).innerText()).match(/\[in/g)).toHaveLength(2);
});

test('全体に戻って開き直しても端末の表示が残る', async ({ app, page }) => {
  app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  await ready(page);
  await term(page).click();
  await page.keyboard.type('o');
  await expect(screen(page)).toContainText('[in "o"]');
  await page.getByRole('button', { name: '全体に戻る' }).click();
  await page.getByRole('button', { name: /検索の改善/ }).first().click();
  await expect(screen(page)).toContainText('[in "o"]');
  expect((await screen(page).innerText()).match(/\[in "o"\]/g)).toHaveLength(1);
});

test('概要を書き直せる', async ({ app, page }) => {
  const id = app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  await expect(page.getByText('背景の文')).toBeVisible();
  await page.getByRole('button', { name: '書き直す' }).click();
  await page.getByLabel('目的').fill('新しい目的');
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByText('新しい目的')).toBeVisible();
  expect(app.m.board.sessions[id]).toMatchObject({ purpose: '新しい目的', background: '背景の文' });
});

test('開いている間に完了したら確認済みにする', async ({ app, page }) => {
  const id = app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  await ready(page);
  await app.hook(id, 'Stop');
  await expect.poll(() => app.m.board.sessions[id]!.seen).toBe(true);
});

test('claude が終了したら、再開のボタンで続けられる', async ({ app, page }) => {
  app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  await ready(page);
  await term(page).click();
  await page.keyboard.type('exit 1');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '再開する' }).click();
  await ready(page);
  await expect(page.getByRole('button', { name: '再開する' })).toHaveCount(0);
});

test('開いているセッションが閉じられたら全体に戻る', async ({ app, page }) => {
  const id = app.card(app.repo('shop'), '検索の改善');
  await open(app, page);
  await app.m.close(id);
  await expect(page.getByRole('button', { name: 'repo を登録' })).toBeVisible();
});

test('追加したセッションはそのまま開く', async ({ app, page }) => {
  app.repo('shop');
  await app.show();
  await page.getByRole('button', { name: 'shopにセッションを追加' }).click();
  await page.getByLabel('タイトル').fill('新しい作業');
  await page.getByRole('button', { name: '追加する' }).click();
  await expect(page.getByRole('heading', { name: '新しい作業' })).toBeVisible();
  await expect(term(page).locator('textarea')).toBeFocused();
});
