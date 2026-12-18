const { test, expect } = require('@playwright/test');
const { signIn, USER_ID } = require('./fixtures');

// 제일 중요한 흐름이다: 측정 → 종료 → 저장 → 리포트 → 리포트 다시 열기.
// 카메라와 서버는 가짜지만, 저장한 값을 그대로 다시 읽어 주므로 화면끼리
// 주고받는 값이 어긋나면 여기서 깨진다.

const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const ADVICE = '처음 1분 동안 화면에서 벗어나 있었습니다. 자리를 잡고 시작해 보세요.';

// 저장된 세션 한 줄을 기억하는 가짜 서버.
async function fakeServer(page) {
  const state = { row: null, requests: [], adviceCalls: 0, adviceStatus: 200 };
  const reply = (route, body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const wantsOne = (route) =>
    (route.request().headers().accept || '').includes('vnd.pgrst.object');

  await page.route('**/rest/v1/study_sessions*', (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      state.requests.push('기록 저장');
      state.row = { advice: null, video_path: null, ...request.postDataJSON() };
      return route.fulfill({ status: 201 });
    }
    if (request.method() === 'PATCH') {
      state.row = { ...state.row, ...request.postDataJSON() };
      return route.fulfill({ status: 204 });
    }
    return reply(route, []);
  });
  await page.route('**/rest/v1/active_study_sessions*', (route) =>
    reply(route, wantsOne(route) ? state.row : [state.row].filter(Boolean))
  );
  await page.route('**/storage/v1/object/**', (route) => {
    if (route.request().url().includes('/sign/')) {
      return reply(route, { signedURL: '/object/sign/session-videos/x.webm?token=t' });
    }
    state.requests.push('영상 업로드');
    return reply(route, { Key: 'session-videos/x.webm' });
  });
  await page.route('**/functions/v1/report-insight', (route) => {
    // 다른 주소로 JSON을 보내면 브라우저가 먼저 OPTIONS로 허락을 구한다.
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization, content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    state.adviceCalls += 1;
    return route.fulfill({
      status: state.adviceStatus,
      headers: cors,
      contentType: 'application/json',
      body: JSON.stringify(state.adviceStatus === 200 ? { advice: [ADVICE] } : { error: '실패' }),
    });
  });
  return state;
}

test.beforeEach(async ({ context }) => {
  await signIn(context);
});

test('측정한 기록과 영상을 저장하고 리포트에서 본다', async ({ page }) => {
  test.setTimeout(120_000);
  const server = await fakeServer(page);

  await page.goto('/start-learning');
  const start = page.getByRole('button', { name: '시작', exact: true });
  await start.waitFor({ timeout: 60_000 });
  await start.click();
  // 판정은 5초마다 한 번이다. 가짜 카메라에는 얼굴이 없어서 비집중이 나온다.
  await expect(page.getByText('비집중 감지')).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: '종료', exact: true }).click();
  await page.getByRole('button', { name: '영상과 함께 저장' }).click();
  await page.waitForURL('**/read?session=*');
  expect(page.url()).toContain(server.row.id);

  // 영상은 실패하기 쉬우므로 기록을 먼저 저장해야 한다.
  expect(server.requests).toEqual(['기록 저장', '영상 업로드']);
  expect(server.row.user_id).toBe(USER_ID);
  expect(server.row.duration_seconds).toBeGreaterThanOrEqual(5);
  expect(server.row.focus_score).toBe(0);
  expect(server.row.focus_breakdown.absent).toBe(1);
  expect(server.row.timeline).toEqual([{ minute: 0, focus_ratio: 0 }]);
  expect(server.row.video_path).toContain(server.row.id);

  await expect(page.getByText('종합 집중도')).toBeVisible();
  await expect(page.getByText(ADVICE)).toBeVisible();

  // 저장을 마쳤으면 다시 묻지 않는다.
  await page.goto('/mypage');
  await expect(page.getByText('빠른 실행')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

const RECOVER_TITLE = '저장 안 된 기록이 있어요';

async function measureOneTick(page) {
  await page.goto('/start-learning');
  const start = page.getByRole('button', { name: '시작', exact: true });
  await start.waitFor({ timeout: 60_000 });
  await start.click();
  await expect(page.getByText('비집중 감지')).toBeVisible({ timeout: 20_000 });
}

test('측정 중에 탭이 꺼지면 다음에 들어왔을 때 묻고 저장한다', async ({ page, context }) => {
  test.setTimeout(120_000);
  await measureOneTick(page);

  // 다른 탭에서 아직 재고 있는 기록은 묻지 않는다.
  const next = await context.newPage();
  const server = await fakeServer(next);
  await next.goto('/mypage');
  await expect(next.getByText('빠른 실행')).toBeVisible();
  await expect(next.getByText(RECOVER_TITLE)).toHaveCount(0);

  // 확인 창 없이 바로 닫는다. 브라우저가 갑자기 꺼진 것과 같다.
  await page.close({ runBeforeUnload: false });
  await expect(next.getByText(RECOVER_TITLE)).toBeVisible();
  await next.keyboard.press('Escape');
  await expect(next.getByText(RECOVER_TITLE)).toBeVisible();

  await next.getByRole('button', { name: '저장하기' }).click();
  await next.waitForURL('**/read?session=*');
  expect(server.row.user_id).toBe(USER_ID);
  expect(server.row.duration_seconds).toBeGreaterThanOrEqual(5);
  expect(server.row.focus_breakdown.absent).toBe(1);
  await expect(next.getByText('종합 집중도')).toBeVisible();
  await expect(next.getByText(RECOVER_TITLE)).toHaveCount(0);
});

test('측정 중에 브라우저 뒤로가기로 나가도 다음 화면에서 묻고 저장한다', async ({ page }) => {
  test.setTimeout(120_000);
  const server = await fakeServer(page);
  await page.goto('/mypage');
  await expect(page.getByText('빠른 실행')).toBeVisible();
  await measureOneTick(page);

  await page.goBack();
  await expect(page).toHaveURL(/\/mypage/);
  await expect(page.getByText(RECOVER_TITLE)).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: '저장하기' }).click();
  await expect(page.getByText(RECOVER_TITLE)).toHaveCount(0);
  expect(server.requests).toEqual(['기록 저장']);
  expect(server.row.user_id).toBe(USER_ID);
});

test('저장 안 된 기록을 버리면 저장하지 않고 다시 묻지 않는다', async ({ page, context }) => {
  test.setTimeout(120_000);
  await measureOneTick(page);
  await page.close({ runBeforeUnload: false });

  const next = await context.newPage();
  const server = await fakeServer(next);
  await next.goto('/mypage');
  await next.getByRole('button', { name: '버리기' }).click();
  await expect(next.getByText(RECOVER_TITLE)).toHaveCount(0);

  await next.reload();
  await expect(next.getByText('빠른 실행')).toBeVisible();
  await expect(next.getByText(RECOVER_TITLE)).toHaveCount(0);
  expect(server.row).toBeNull();
});

const savedRow = {
  id: SESSION_ID,
  user_id: USER_ID,
  started_at: '2026-12-17T09:00:00Z',
  ended_at: '2026-12-17T09:02:00Z',
  duration_seconds: 120,
  focus_score: 50,
  timeline: [{ minute: 0, focus_ratio: 0 }, { minute: 1, focus_ratio: 1 }],
  focus_breakdown: { focused: 0.5, absent: 0.5 },
  alerts: [],
  video_path: null,
  advice: null,
};

test('같은 리포트를 다시 열면 저장해 둔 조언을 보여주고 AI를 또 부르지 않는다', async ({ page }) => {
  const server = await fakeServer(page);
  server.row = savedRow;

  await page.goto(`/read?session=${SESSION_ID}`);
  await expect(page.getByText(ADVICE)).toBeVisible();
  await expect.poll(() => server.row.advice).toEqual([ADVICE]);

  await page.reload();
  await expect(page.getByText(ADVICE)).toBeVisible();
  expect(server.adviceCalls).toBe(1);
});

test('조언을 못 받으면 저장하지 않고, 다음에 열 때 다시 시도한다', async ({ page }) => {
  const server = await fakeServer(page);
  server.row = savedRow;
  server.adviceStatus = 503;

  await page.goto(`/read?session=${SESSION_ID}`);
  await expect(page.getByText('종합 집중도')).toBeVisible();
  await expect.poll(() => server.adviceCalls).toBe(1);
  expect(server.row.advice).toBeNull();

  server.adviceStatus = 200;
  await page.reload();
  await expect(page.getByText(ADVICE)).toBeVisible();
});
