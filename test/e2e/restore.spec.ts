import { expect, test } from './helpers.ts';

test('再起動すると層、概要、残っている作業が戻り、claude は起動しない。開くと会話を再開する', async ({ app, page }) => {
  const layer = app.layer(app.repo('shop'), '検索'), talked = app.card(layer, '速度改善'), fresh = app.card(layer, '未着手');
  await app.hook(talked, 'UserPromptSubmit');
  app.tasks(talked, [{ id: '1', subject: '本番相当での計測', status: 'pending' }]);
  const claudeId = app.m.board.sessions[talked]!.claudeSessionId;
  await app.restart();
  await app.show();
  const card = page.getByTestId('card').filter({ hasText: '速度改善' });
  await expect(page.getByRole('button', { name: '検索', exact: true })).toBeVisible();
  await expect(card).toContainText('停止（開くと再開）');
  await expect(card).toContainText('残り1件');
  await card.getByRole('button', { name: '目的と背景' }).click();
  await expect(card).toContainText('目的の文');
  await expect(card).toContainText('本番相当での計測');
  expect([app.m.terminal(talked), app.m.terminal(fresh)]).toEqual([undefined, undefined]);

  const screen = page.getByTestId('terminal').locator('.xterm-rows');
  await card.getByRole('button', { name: /速度改善/ }).first().click();
  await expect(screen).toContainText(`FAKE --resume ${claudeId}`);
  await page.getByRole('button', { name: '全体に戻る' }).click();
  await page.getByRole('button', { name: /未着手/ }).first().click();
  await expect(screen).toContainText('FAKE --session-id');
});

test('画面を読み直しても、動いているセッションは続く', async ({ app, page }) => {
  const id = app.card(app.repo('shop'), '速度改善');
  await app.show();
  await page.getByRole('button', { name: /速度改善/ }).first().click();
  await expect(page.getByTestId('terminal').locator('.xterm-rows')).toContainText('SessionStart');
  const pid = app.m.terminal(id)!.pid;
  await page.reload();
  await page.getByRole('button', { name: /速度改善/ }).first().click();
  await expect(page.getByTestId('terminal').locator('.xterm-rows')).toContainText('SessionStart');
  expect(app.m.terminal(id)!.pid).toBe(pid);
});
