const { test, expect } = require('@playwright/test');
const { signIn } = require('./fixtures');

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization, content-type, apikey, x-client-info' };

test.beforeEach(async ({ context }) => {
  await signIn(context);
});

async function fakeDelete(page) {
  const state = { calls: 0, status: 200 };
  await page.route('**/functions/v1/delete-account', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
    state.calls += 1;
    return route.fulfill({ status: state.status, headers: CORS, contentType: 'application/json', body: '{}' });
  });
  return state;
}

test('탈퇴는 한 번 더 묻고, 지운 뒤 로그아웃한다', async ({ page }) => {
  const server = await fakeDelete(page);
  await page.goto('/mypage');

  await page.getByRole('button', { name: '회원 탈퇴' }).click();
  await page.getByRole('button', { name: '취소' }).click();
  expect(server.calls).toBe(0);

  await page.getByRole('button', { name: '회원 탈퇴' }).click();
  await page.getByRole('button', { name: '모두 지우고 탈퇴' }).click();
  await expect(page).not.toHaveURL(/mypage/);
  expect(server.calls).toBe(1);
  const tokens = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.endsWith('-auth-token'))
  );
  expect(tokens).toEqual([]);
});

test('탈퇴에 실패하면 로그인을 유지하고 알려준다', async ({ page }) => {
  const server = await fakeDelete(page);
  server.status = 500;
  await page.goto('/mypage');
  await page.getByRole('button', { name: '회원 탈퇴' }).click();
  await page.getByRole('button', { name: '모두 지우고 탈퇴' }).click();
  await expect(page.getByText('탈퇴하지 못했습니다')).toBeVisible();
  await expect(page).toHaveURL(/mypage/);
});
