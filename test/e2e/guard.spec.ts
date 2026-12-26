import { expect, test } from './helpers.ts';

test('agent が追加したセッションは、指示の全文を見て開始するまで動かない', async ({ app, page }) => {
  const parent = app.card(app.repo('shop'), '親');
  const a = app.m.addFrom(parent, { title: '画面', purpose: 'p', prompt: '1行目\n2行目' }), b = app.m.addFrom(parent, { title: '計測', purpose: 'p', prompt: '測って' });
  const c = app.m.addFrom(parent, { title: '不要', purpose: 'p' });
  await app.show();
  const card = page.getByTestId('card').filter({ hasText: '画面' });
  await expect(card).toContainText('開始待ち');
  await expect(card).toHaveClass(/attention/);
  await card.getByRole('button', { name: /画面/ }).first().press('Enter');

  const box = page.getByRole('group', { name: '開始待ち' });
  await expect(box).toBeFocused();
  await expect(box.locator('pre')).toHaveText(['1行目\n2行目', '測って', '最初の指示はありません']);
  await expect(page.getByTestId('terminal')).toHaveCount(0);
  expect(app.m.terminal(a)).toBeUndefined();

  await box.getByRole('button', { name: '「不要」を破棄' }).click();
  await expect(box.locator('pre')).toHaveCount(2);
  expect(app.m.board.sessions[c]).toBeUndefined();
  await box.getByRole('button', { name: '2件すべて開始' }).click();
  await expect(page.getByTestId('terminal').locator('.xterm-rows')).toContainText('FAKE --session-id');
  expect(app.m.terminal(b)).toBeDefined();
});

test('長い指示や見えない文字があっても、読み終える所まで隠れない', async ({ app, page }) => {
  const parent = app.card(app.repo('shop'), '親');
  app.m.addFrom(parent, { title: '画面', prompt: `直して${'\n'.repeat(60)}隠した指示\u202e\u200b` });
  await app.show();
  await page.getByRole('button', { name: /画面/ }).first().click();
  const pre = page.getByRole('group', { name: '開始待ち' }).locator('pre');
  await expect(pre).toContainText('隠した指示⟨U+202E⟩⟨U+200B⟩');
  expect(await pre.evaluate(e => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: '「画面」を開始' })).not.toBeInViewport();
});

test('1件だけ開始できる', async ({ app, page }) => {
  const a = app.m.addFrom(app.card(app.repo('shop'), '親'), { title: '画面', prompt: 'x' });
  await app.show();
  await page.getByRole('button', { name: /画面/ }).first().click();
  await page.getByRole('button', { name: '「画面」を開始' }).click();
  await expect(page.getByTestId('terminal')).toBeVisible();
  expect(app.m.terminal(a)).toBeDefined();
});

test('別の画面でログインすると、前の画面は案内を出して操作できなくなる', async ({ app, page, browser }) => {
  app.card(app.repo('shop'), '親');
  await app.show();
  await expect(page.getByTestId('card')).toBeVisible();
  const other = await browser.newContext(), next = await other.newPage();
  await next.goto(app.server.issueLogin());
  await expect(next.getByTestId('card')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('新しい画面でログインした');
  await expect(page.getByTestId('card')).toHaveCount(0);
  await other.close();
});

test('端末のリンクは、この Chrome では開かない', async ({ app, page, context }) => {
  const id = app.card(app.repo('shop'), '親');
  await app.show();
  await page.getByRole('button', { name: /親/ }).first().click();
  const rows = page.getByTestId('terminal').locator('.xterm-rows');
  await expect(rows).toContainText('SessionStart');
  app.m.terminal(id)!.write('http://localhost:3000/x');
  const line = rows.locator('div').filter({ hasText: 'http://localhost:3000/x' }).last();
  await expect(line).toBeVisible();
  const r = (await line.boundingBox())!;
  await page.mouse.move(r.x + 60, r.y + r.height / 2);
  await page.waitForTimeout(200);
  await page.mouse.click(r.x + 60, r.y + r.height / 2);
  await expect.poll(() => app.links).toEqual(['http://localhost:3000/x']);
  expect(context.pages()).toHaveLength(1);
});
