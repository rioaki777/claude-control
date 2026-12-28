import { test } from './helpers.ts';

// README の画像を撮り直す。使い方: CCTL_IMAGES=1 npx playwright test images
test.skip(!process.env.CCTL_IMAGES, 'README の画像を撮るときだけ使う');
test('README の画像', async ({ app, page }) => {
  const { ids } = app.sample();
  await app.hook(ids.secure, 'UserPromptSubmit', { prompt: 'x' });
  for (const id of [ids.text, ids.check, ids.monthly]) await app.hook(id, 'UserPromptSubmit', { prompt: 'x' });
  app.m.setOverview(ids.secure, '不正利用を減らすため、カード決済に本人認証を加える', '決済会社の要件変更に対応する。既存の定期購入は止めない');
  app.m.setRemaining(ids.viewer, ['権限の移行', '画面の確認']);
  await app.hook(ids.viewer, 'Stop');
  await app.hook(ids.csv, 'Stop');
  process.env.FAKE_QUIET = '1';
  await app.show();
  await page.getByRole('button', { name: /3Dセキュア/ }).first().click();
  await page.waitForTimeout(500);
  const options = [{ label: '30分だけ残して再試行できるようにする（推奨）', description: '在庫は30分後に自動で戻る' }, { label: 'すぐ取り消して在庫を戻す', description: '' }];
  void app.ask(ids.secure,
    { header: '認証に失敗した注文の扱い', question: '前提: 認証に失敗しても、注文が「仮登録」で残る\n判断: 失敗した注文を残すか、取り消すか\n推奨の理由: 入力し直しによる離脱を防げるため', options },
    { header: '定期購入への適用時期', question: '既存の契約にも認証を求めますか？', options });
  void app.permit(ids.speed, 'npm run measure');
  await page.setViewportSize({ width: 1180, height: 980 });
  await page.getByText('決めてほしいこと').first().click();
  await page.getByText('決めてほしいこと').first().click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'docs/images/detail.png' });
  await page.setViewportSize({ width: 1180, height: 680 });
  await page.getByRole('button', { name: '全体に戻る' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'docs/images/overview.png' });
});
