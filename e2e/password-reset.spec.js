const { test, expect } = require('@playwright/test');
const { mockApi, session } = require('./fixtures');

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization, content-type, apikey, x-client-info, x-supabase-api-version', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': 'x-supabase-api-version' };

const reply = (route, status, body) =>
  route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 200, headers: CORS })
    : route.fulfill({ status, contentType: 'application/json', headers: { ...CORS, 'x-supabase-api-version': '2024-01-01' }, body: JSON.stringify(body) });

// 메일 링크를 누르면 Supabase가 주소 뒤에 로그인 값을 붙여서 보내준다.
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: session.user.id, exp: session.expires_at })}.sig`;
const RECOVERY_URL = `/reset-password#access_token=${token}&expires_at=${session.expires_at}&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery`;

test('로그인 화면에서 들어가 링크를 요청한다', async ({ page, context }) => {
  await mockApi(context, { signedIn: false });
  let request;
  await page.route('**/auth/v1/recover*', (route) => {
    if (route.request().method() === 'POST') request = route.request();
    return reply(route, 200, {});
  });
  await page.goto('/login');
  await page.getByRole('link', { name: '비밀번호를 잊으셨나요?' }).click();
  await page.getByLabel('이메일').fill('e2e@example.com');
  await page.getByRole('button', { name: '링크 보내기' }).click();

  await expect(page.getByText('가입된 이메일이면')).toBeVisible();
  expect(request.postDataJSON().email).toBe('e2e@example.com');
  expect(new URL(request.url()).searchParams.get('redirect_to')).toMatch(/\/reset-password$/);
});

test('메일을 못 보내면 보냈다고 하지 않는다', async ({ page, context }) => {
  await mockApi(context, { signedIn: false });
  await page.route('**/auth/v1/recover*', (route) =>
    reply(route, 429, { code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' })
  );
  await page.goto('/forgot-password');
  await page.getByLabel('이메일').fill('e2e@example.com');
  await page.getByRole('button', { name: '링크 보내기' }).click();
  await expect(page.getByRole('alert')).toContainText('한 시간 뒤');
  await expect(page.getByText('가입된 이메일이면')).toHaveCount(0);
});

test('메일 링크로 들어와 비밀번호를 바꾸고 다른 기기를 로그아웃한다', async ({ page, context }) => {
  await mockApi(context);
  const sent = [];
  await page.route('**/auth/v1/user*', (route) => {
    if (route.request().method() === 'PUT') sent.push(route.request().postDataJSON().password);
    return reply(route, 200, session.user);
  });
  await page.route('**/auth/v1/logout*', (route) => {
    if (route.request().method() === 'POST') sent.push(new URL(route.request().url()).searchParams.get('scope'));
    return reply(route, 200, {});
  });
  await page.goto(RECOVERY_URL);

  await page.getByLabel(/^새 비밀번호 \(/).fill('new-pass-1');
  await page.getByLabel('새 비밀번호 확인').fill('different');
  await page.getByRole('button', { name: '비밀번호 바꾸기' }).click();
  await expect(page.getByRole('alert')).toContainText('서로 다릅니다');
  expect(sent).toEqual([]);

  await page.getByLabel('새 비밀번호 확인').fill('new-pass-1');
  await page.getByRole('button', { name: '비밀번호 바꾸기' }).click();
  await expect(page.getByText('비밀번호를 바꿨습니다.')).toBeVisible();
  expect(sent).toEqual(['new-pass-1', 'others']);
});

test('만료된 링크면 다시 받게 안내한다', async ({ page, context }) => {
  await mockApi(context, { signedIn: false });
  await page.goto('/reset-password#error=access_denied&error_code=otp_expired&error_description=expired');
  await expect(page.getByRole('alert')).toContainText('만료');
  await page.getByRole('link', { name: '링크 다시 받기' }).click();
  await expect(page).toHaveURL(/forgot-password/);
});
