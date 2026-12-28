import { expect, test } from './helpers.ts';

test('1180×780 で 2 repo × 4セッションが縦に収まる', async ({ app, page }) => {
  const { ids } = app.sample();
  void app.permit(ids.speed, 'ls');
  await app.show();
  await expect(page.getByTestId('card')).toHaveCount(8);
  const [scroll, client] = await page.getByTestId('overview').evaluate(e => [e.scrollHeight, e.clientHeight]);
  expect(scroll).toBeLessThanOrEqual(client!);
});

test('同じ層のカードは幅 1180 では横に、620 では縦に並び、横にはみ出さない', async ({ app, page }) => {
  app.sample();
  await app.show();
  const box = async (name: string) => (await page.getByTestId('card').filter({ hasText: name }).boundingBox())!;
  let a = await box('3Dセキュア'), b = await box('決済エラー文言');
  expect(b.y).toBe(a.y);
  expect(b.x).toBeGreaterThan(a.x);
  await page.setViewportSize({ width: 620, height: 780 });
  a = await box('3Dセキュア'); b = await box('決済エラー文言');
  expect(b.x).toBe(a.x);
  expect(b.y).toBeGreaterThan(a.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(620);
});

test('repo は縦に並び、同じ名前が2つあるときだけパスを添える', async ({ app, page }) => {
  app.repo('shop', '/w/one/shop'); app.repo('shop', '/w/two/shop'); app.repo('admin', '/w/admin');
  await app.show();
  await expect(page.getByTestId('repo')).toHaveCount(3);
  await expect(page.getByTestId('repo').nth(0)).toContainText('/w/one/shop');
  await expect(page.getByTestId('repo').nth(2)).not.toContainText('/w/admin');
  const ys = await page.getByTestId('repo').evaluateAll(e => e.map(x => x.getBoundingClientRect().y));
  expect(ys).toEqual([...ys].sort((a, b) => a - b));
  expect(new Set(ys).size).toBe(3);
});

test('目的と背景は初めは閉じていて、押すと開く', async ({ app, page }) => {
  app.card(app.repo('shop'), '検索');
  await app.show();
  await expect(page.getByText('目的の文')).toBeHidden();
  await page.getByRole('button', { name: '目的と背景' }).click();
  await expect(page.getByText('目的の文')).toBeVisible();
  await expect(page.getByText('背景の文')).toBeVisible();
});

test('層を閉じると中が隠れ、中で止まっていると見出しを強調する。開閉は残る', async ({ app, page }) => {
  const { pay, ids } = app.sample();
  await app.show();
  const head = page.getByRole('button', { name: /^決済( 停止中 \d+)?$/ });
  await head.click();
  await expect(page.getByText('決済エラー文言の見直し')).toBeHidden();
  await expect(head).not.toHaveClass(/attention/);
  void app.permit(ids.text, 'ls');
  await expect(head).toHaveClass(/attention/);
  await expect(head).toContainText('停止中 1');
  expect(app.m.board.repos[0]!.layers.find(l => l.id === pay)!.collapsed).toBe(true);
  await page.reload();
  await expect(page.getByText('決済エラー文言の見直し')).toBeHidden();
});

test('repo を登録し、層とセッションを追加できる', async ({ app, page }) => {
  await app.show();
  await expect(page.getByText('repo を登録すると')).toBeVisible();
  await page.getByRole('button', { name: 'repo を登録' }).click();
  await page.getByLabel('フォルダのパス').fill('nowhere');
  await page.getByRole('button', { name: '登録する' }).click();
  await expect(page.getByRole('alert')).toContainText('パスで入力してください');
  await page.getByLabel('フォルダのパス').fill(app.home);
  await page.getByRole('button', { name: '登録する' }).click();
  await expect(page.getByTestId('repo')).toHaveCount(1);

  await page.getByRole('button', { name: /に層を追加/ }).click();
  await page.getByLabel('層の名前').fill('検索');
  await page.getByRole('button', { name: '追加する' }).click();
  await page.getByRole('button', { name: '検索にセッションを追加' }).click();
  await page.getByLabel('タイトル').fill('速度改善');
  await page.getByLabel('目的').fill('1秒以内にする');
  await page.getByLabel('最初の指示').fill('始めて');
  await page.getByRole('button', { name: '追加する' }).click();
  await expect.poll(() => Object.values(app.m.board.sessions)[0]).toMatchObject({ title: '速度改善', purpose: '1秒以内にする', status: 'working' });
  expect(app.m.board.repos[0]!.layers[0]!.sessionIds).toHaveLength(1);
});

test('3段目の層には、層を追加するボタンを出さない', async ({ app, page }) => {
  app.layer(app.layer(app.layer(app.repo('shop'), 'あ'), 'い'), 'う');
  await app.show();
  await expect(page.getByRole('button', { name: 'いに層を追加' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'うに層を追加' })).toHaveCount(0);
});

test('名前の変更、移動、削除ができ、中身のある層の削除では理由を表示する', async ({ app, page }) => {
  const { ids, keep, pay } = app.sample();
  await app.show();
  await page.getByRole('button', { name: '依存パッケージの更新を編集' }).click();
  await page.getByLabel('名前').fill('依存の更新');
  await page.getByLabel('置き場所').selectOption({ label: 'shop-web / 決済' });
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByText('依存の更新')).toBeVisible();
  await expect.poll(() => app.m.board.repos[0]!.layers.find(l => l.id === pay)!.sessionIds).toEqual([ids.deps]);

  await page.getByRole('button', { name: '決済を編集' }).click();
  await page.getByRole('button', { name: '削除する' }).click();
  await expect(page.getByRole('alert')).toContainText('中身のある層は削除できません');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: '保守を編集' }).click();
  await page.getByRole('button', { name: '削除する' }).click();
  await expect.poll(() => app.m.board.repos[0]!.layers.some(l => l.id === keep)).toBe(false);

  await page.getByRole('button', { name: '依存の更新を編集' }).click();
  await page.getByRole('button', { name: 'セッションを閉じる' }).click();
  await expect(page.getByText('claude を終了し')).toBeVisible();
  expect(app.m.board.sessions[ids.deps]).toBeDefined();
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect.poll(() => app.m.board.sessions[ids.deps]).toBeUndefined();
});

test('状態と残りの表示、止まったカードの強調', async ({ app, page }) => {
  const { ids } = app.sample(), t = (status: 'pending' | 'completed', id: string) => ({ id, subject: id, status });
  app.tasks(ids.secure, [t('pending', '1'), t('pending', '2'), t('completed', '3')]);
  void app.ask(ids.secure, { question: 'a', options: [] });
  void app.permit(ids.speed, 'ls');
  await app.hook(ids.text, 'UserPromptSubmit');
  app.tasks(ids.deps, [t('completed', '1')]);
  await app.hook(ids.deps, 'Stop');
  app.tasks(ids.viewer, [t('pending', '1')]);
  await app.hook(ids.viewer, 'Stop');
  await app.hook(ids.csv, 'StopFailure');
  await app.show();
  const card = (name: string) => page.getByTestId('card').filter({ hasText: name });
  for (const [name, status, left, on] of [
    ['3Dセキュア', '質問あり', '残り2件', true], ['速度改善', '許可待ち', '記録なし', true], ['エラー文言', '作業中', '記録なし', false],
    ['依存パッケージ', '完了', '残件なし', true], ['閲覧専用', '途中で停止', '残り1件', true], ['文字化け', 'エラー', '記録なし', true], ['共通化', '指示待ち', '記録なし', false],
  ] as const) {
    await expect(card(name)).toContainText(status);
    await expect(card(name)).toContainText(left);
    if (on) await expect(card(name)).toHaveClass(/attention/); else await expect(card(name)).not.toHaveClass(/attention/);
  }
  await expect(page.getByRole('banner')).toContainText('停止中 4');
  await expect(page.getByRole('banner')).toContainText('完了 1');
  await app.restart();
  await app.show();
  await expect(card('3Dセキュア')).toContainText('停止（開くと再開）');
});

test('アプリが止まると知らせる', async ({ app, page }) => {
  app.sample();
  await app.show();
  await expect(page.getByTestId('card')).toHaveCount(8);
  await app.server.close();
  await expect(page.getByRole('alert')).toContainText('アプリとの接続が切れました');
});
