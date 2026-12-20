const { test, expect } = require('@playwright/test');
const { signIn } = require('./fixtures');

test.beforeEach(async ({ context }) => {
  await signIn(context);
});

test('정확도 측정 화면은 준비되면 시작할 수 있다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/accuracy-check');
  await expect(page.getByRole('heading', { name: '판정 정확도 측정' })).toBeVisible();
  await expect(page.getByRole('button', { name: /측정 시작/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel('조건')).toHaveValue('밝은 방');
  await expect(page.getByRole('button', { name: '엑셀용 파일 받기' })).toBeDisabled();

  await page.getByRole('checkbox', { name: '집중' }).uncheck();
  await expect(page.getByRole('button', { name: '측정 시작 (약 2분 55초)' })).toBeVisible();
});

test('모아 둔 결과로 비율을 보여주고 측정표 칸 순서대로 내려받는다', async ({ page }) => {
  await page.addInitScript(() => {
    const row = (expected, actual, tick) => ({ person: 'A', condition: '밝은 방', expected, actual, tick });
    window.localStorage.setItem(
      'zoner:accuracy-rows',
      JSON.stringify([row('focused', 'focused', 1), row('focused', 'head_turned', 2), row('absent', 'absent', 1)])
    );
  });
  await page.goto('/accuracy-check');
  await expect(page.getByText('모은 결과 · 판정 3개')).toBeVisible();
  await expect(page.getByText('66.7%').first()).toBeVisible();
  await expect(page.locator('dd').nth(2)).toHaveText('50%');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '엑셀용 파일 받기' }).click(),
  ]);
  const text = (await (await download.createReadStream()).toArray()).join('');
  expect(text).toContain('번호,사람,조건,실제 자세,앱 판정,맞음,메모');
  expect(text).toContain('2,A,밝은 방,집중,고개 돌림,X,2번째 판정');

  await page.getByRole('button', { name: '결과 비우기' }).click();
  await expect(page.getByText('모은 결과 · 판정 0개')).toBeVisible();
});
