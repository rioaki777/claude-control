import type { Page } from '@playwright/test';
import { expect, test } from './helpers.ts';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Alt';
const nav = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).dataset.nav);
const screen = (page: Page) => page.getByTestId('terminal').locator('.xterm-rows');

test('矢印で移り、Enter で開き、全体に戻ると開いていたカードにフォーカスがある', async ({ app, page }) => {
  const { shop, pay, card, ids } = app.sample();
  await app.show();
  await expect(page.getByTestId('card')).toHaveCount(8);
  for (const want of [shop, pay, card, ids.secure]) { await page.keyboard.press('ArrowDown'); expect(await nav(page)).toBe(want); }
  await page.keyboard.press('ArrowRight');
  expect(await nav(page)).toBe(ids.text);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '決済エラー文言の見直し' })).toBeVisible();
  await page.keyboard.press(`${mod}+ArrowUp`);
  await expect(page.getByTestId('card')).toHaveCount(8);
  await expect.poll(() => nav(page)).toBe(ids.text);
});

test('Space で目的と背景、層を開閉する', async ({ app, page }) => {
  const repo = app.repo('shop'), id = app.card(repo, '検索');
  await app.show();
  await page.locator(`[data-nav="${id}"]`).focus();
  await page.keyboard.press('Space');
  await expect(page.getByText('目的の文')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByText('目的の文')).toBeHidden();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('card')).toHaveCount(0);
  await expect.poll(() => nav(page)).toBe(repo);
});

test('入力欄とダイアログの中では、矢印と割り当てたキーで画面が動かない', async ({ app, page }) => {
  const repo = app.repo('shop');
  void app.permit(app.card(repo, '検索'), 'ls');
  await app.show();
  await page.getByRole('button', { name: 'shopに層を追加' }).click();
  await page.getByLabel('層の名前').fill('ab');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press(`${mod}+j`);
  await expect(page.getByLabel('層の名前')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('端末では Esc、矢印、Space が claude に届き、割り当てたキーは届かない', async ({ app, page }) => {
  app.card(app.repo('shop'), '検索');
  await app.show();
  await page.getByRole('button', { name: /検索/ }).first().click();
  await expect(screen(page)).toContainText('SessionStart');
  await page.getByTestId('terminal').click();
  for (const k of ['Escape', 'ArrowUp', 'Space']) await page.keyboard.press(k);
  await expect(screen(page)).toContainText('[in "\\u001b"]');
  await expect(screen(page)).toContainText('[in "\\u001b[A"]');
  await expect(screen(page)).toContainText('[in " "]');
  await page.keyboard.press(`${mod}+j`);
  await page.waitForTimeout(200);
  expect((await screen(page).innerText()).match(/\[in/g)).toHaveLength(3);
  await page.keyboard.press(`${mod}+ArrowUp`);
  await expect(page.getByTestId('card')).toHaveCount(1);
});

test('次の停止中へ移り、判断項目と端末の間でフォーカスを移せる', async ({ app, page }) => {
  app.quiet();
  const { ids } = app.sample();
  void app.permit(ids.secure, 'ls'); void app.permit(ids.speed, 'pwd');
  await app.show();
  await expect(page.getByTestId('card')).toHaveCount(8);
  await page.keyboard.press(`${mod}+j`);
  await expect(page.getByRole('heading', { name: 'カード決済' })).toBeVisible();
  await expect(page.getByRole('group', { name: '判断項目' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '許可する' })).toBeFocused();
  await page.keyboard.press(`${mod}+ArrowDown`);
  await expect(page.getByTestId('terminal').locator('textarea')).toBeFocused();
  await page.keyboard.press(`${mod}+ArrowDown`);
  await expect(page.getByRole('group', { name: '判断項目' })).toBeFocused();
  await page.keyboard.press(`${mod}+j`);
  await expect(page.getByRole('heading', { name: '商品検索' })).toBeVisible();
});

test('キーの割り当てと追加の上限を変えると残り、同じキーは拒否する', async ({ app, page }) => {
  app.card(app.repo('shop'), '検索');
  await app.show();
  await page.getByRole('button', { name: '設定' }).click();
  await page.getByLabel('全体に戻る').press(`${mod}+j`);
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByRole('alert')).toContainText('同じキーは2つの操作に割り当てられません');
  await page.getByLabel('全体に戻る').press(`${mod}+k`);
  await page.getByLabel('1つのセッションから同時に追加できる数').fill('5');
  await page.getByLabel('画面の拡大率').fill('130');
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  expect(app.m.board.settings).toMatchObject({ addLimit: 5, zoom: 130, keys: { overview: 'Mod+K' } });
  await page.getByRole('button', { name: /検索/ }).first().click();
  await expect(page.getByRole('heading', { name: '検索' })).toBeVisible();
  await page.keyboard.press(`${mod}+k`);
  await expect(page.getByTestId('card')).toHaveCount(1);
});

test('止まると2回、完了で1回鳴り、オフにすると鳴らない', async ({ app, page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { beeps: number };
    w.beeps = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...a) { w.beeps++; return start.apply(this, a); };
  });
  const beeps = () => page.evaluate(() => (window as unknown as { beeps: number }).beeps);
  const id = app.card(app.repo('shop'), '検索');
  await app.show();
  await expect(page.getByRole('button', { name: /^音/ })).toHaveText('音: クリックで有効になります');
  await page.getByRole('button', { name: /^音/ }).click();
  await expect(page.getByRole('button', { name: /^音/ })).toHaveText('音: オン');
  void app.permit(id, 'ls');
  await expect.poll(beeps).toBe(2);
  await app.hook(id, 'Stop');
  await expect.poll(beeps).toBe(3);
  await page.getByRole('button', { name: /^音/ }).click();
  await expect(page.getByRole('button', { name: /^音/ })).toHaveText('音: オフ');
  void app.permit(id, 'ls');
  await expect(page.getByTestId('card')).toContainText('許可待ち');
  await page.waitForTimeout(100);
  expect(await beeps()).toBe(3);
});

test('Enter を押し続けて開いても、許可や端末への入力にならない', async ({ app, page }) => {
  const repo = app.repo('shop'), id = app.card(repo, '検索'), plain = app.card(repo, '決済');
  let answered = false;
  app.quiet();
  void app.permit(id, 'rm -rf build').then(() => { answered = true; });
  await app.show();
  const hold = async (card: string) => {
    await page.locator(`[data-nav="${card}"]`).focus();
    await page.keyboard.down('Enter');
    await expect(page.getByTestId('terminal').locator('.xterm-rows')).toContainText('FAKE');
    for (let i = 0; i < 5; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(30); }
    await page.keyboard.up('Enter');
  };
  await hold(id);
  expect(answered).toBe(false);
  await expect(page.getByTestId('permission')).toHaveCount(1);
  await page.keyboard.press(`${mod}+ArrowUp`);
  await hold(plain);
  await expect(page.getByTestId('terminal').locator('.xterm-rows')).not.toContainText('[in');
});
