// 실행: deno test --allow-env --allow-net --allow-read supabase/functions/tests/
//
// 서버 함수를 통째로 돌린다. Supabase와 Groq 주소로 나가는 요청만 가짜로 바꾼다.
// 실제 Groq 답변의 품질은 여기서 확인하지 못한다.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';

Deno.env.set('SUPABASE_URL', 'https://test.supabase.co');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
Deno.env.set('GROQ_API_KEY', 'groq-test-key');
Deno.env.set('PURGE_SECRET', 'purge-test-secret');

const USER_ID = '00000000-0000-4000-8000-000000000001';
const CONVERSATION_ID = '00000000-0000-4000-8000-000000000002';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

type Row = { role: string; content: string };
type Handler = (req: Request) => Promise<Response>;

let history: Row[] = []; // 최신순
let groq: () => Response | Promise<Response>;
let groqCalls: { headers: Headers; body: any }[] = [];
let rpcCalls: string[] = [];
let inserted: Row[] = [];
let logs: string[] = [];
let videoFiles: string[] = [];
let canRemoveVideos = true;
let deletedUsers: string[] = [];
let trashRows: { id: string; video_path: string | null }[] = [];
let trashQueries: string[] = [];
let deletedSessionQueries: string[] = [];

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

globalThis.fetch = async (input: any, init?: any) => {
  const req = new Request(input, init);
  const { pathname } = new URL(req.url);
  if (req.url === GROQ_URL) {
    groqCalls.push({ headers: req.headers, body: await req.json() });
    return groq();
  }
  if (pathname === '/storage/v1/object/list/session-videos') {
    const { prefix, limit } = await req.json();
    return json(
      videoFiles
        .filter((path) => path.startsWith(`${prefix}/`))
        .slice(0, limit)
        .map((path) => ({ name: path.slice(prefix.length + 1), id: path }))
    );
  }
  if (pathname === '/storage/v1/object/session-videos' && req.method === 'DELETE') {
    if (!canRemoveVideos) return json({ message: 'storage down' }, 500);
    const { prefixes } = await req.json();
    videoFiles = videoFiles.filter((path) => !prefixes.includes(path));
    return json(prefixes.map((name: string) => ({ name })));
  }
  if (pathname.startsWith('/auth/v1/admin/users/')) {
    const id = pathname.split('/').pop()!;
    // supabase-js는 지우기 전에 같은 주소로 계정을 한 번 조회한다.
    if (req.method === 'DELETE') deletedUsers.push(id);
    return json({ id });
  }
  if (pathname === '/auth/v1/user' && req.headers.get('authorization') === 'Bearer bad-jwt') {
    return json({ message: 'invalid JWT' }, 401);
  }
  if (pathname === '/auth/v1/user') return json({ id: USER_ID, aud: 'authenticated' });
  if (pathname.startsWith('/rest/v1/rpc/')) {
    rpcCalls.push(pathname.split('/').pop()!);
    return json(1);
  }
  if (pathname === '/rest/v1/study_sessions') {
    const query = decodeURIComponent(new URL(req.url).search);
    if (req.method === 'DELETE') {
      deletedSessionQueries.push(query);
      return new Response(null, { status: 204 });
    }
    trashQueries.push(query);
    return json(trashRows);
  }
  if (pathname === '/rest/v1/conversations') {
    return req.method === 'GET'
      ? json([{ id: CONVERSATION_ID, user_id: USER_ID }])
      : new Response(null, { status: 204 });
  }
  if (pathname === '/rest/v1/chat_messages') {
    if (req.method === 'POST') {
      inserted.push(await req.json());
      return new Response(null, { status: 201 });
    }
    return json(history.slice(0, Number(new URL(req.url).searchParams.get('limit'))));
  }
  throw new Error(`예상하지 못한 요청: ${req.method} ${req.url}`);
};

const handlers: Handler[] = [];
(Deno as any).serve = (handler: Handler) => handlers.push(handler);
console.error = (...args: unknown[]) =>
  logs.push(args.map((a) => (typeof a === 'string' ? a : Deno.inspect(a))).join(' '));
await import('../ai-chat/index.ts');
await import('../report-insight/index.ts');
await import('../delete-account/index.ts');
await import('../purge-trash/index.ts');
const [chat, report, deleteAccount, purgeTrash] = handlers;

const post = (body: unknown) =>
  new Request('https://fn.test', {
    method: 'POST',
    headers: { Authorization: 'Bearer user-jwt' },
    body: JSON.stringify(body),
  });
const askChat = () => chat(post({ content: '질문', conversationId: CONVERSATION_ID }));
const askReport = () => report(post({ session: { focusScore: 80 } }));

const sse = (...events: unknown[]) =>
  new Response(
    events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('')
  );
const delta = (content: string) => ({ choices: [{ delta: { content } }] });

function test(name: string, run: () => Promise<void>) {
  // supabase-js가 내부 타이머를 남겨서 자원 검사는 끈다.
  Deno.test({
    name,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      history = [{ role: 'user', content: '질문' }];
      groqCalls = [];
      rpcCalls = [];
      inserted = [];
      logs = [];
      videoFiles = [];
      canRemoveVideos = true;
      deletedUsers = [];
      trashRows = [];
      trashQueries = [];
      deletedSessionQueries = [];
      groq = () => sse(delta('답'), '[DONE]');
      await run();
    },
  });
}

test('채팅: Groq 답 조각을 기존 화면이 읽는 모양으로 바꿔 보내고 저장한다', async () => {
  groq = () =>
    sse(
      { choices: [{ delta: { role: 'assistant', content: '' } }] },
      { choices: [{ delta: { reasoning: '속으로 한 생각' } }] },
      delta('안'),
      delta('녕'),
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      '[DONE]'
    );
  const res = await askChat();
  assertEquals(res.status, 200);
  assertEquals(await res.text(), 'data: {"text":"안"}\n\ndata: {"text":"녕"}\n\ndata: [DONE]\n\n');
  assertEquals(inserted.at(-1)?.role, 'assistant');
  assertEquals(inserted.at(-1)?.content, '안녕');
  assertEquals(rpcCalls, ['consume_ai_quota']);
});

test('채팅: 키와 지시문을 Groq 형식에 맞게 보낸다', async () => {
  await (await askChat()).text();
  const { headers, body } = groqCalls[0];
  assertEquals(headers.get('authorization'), 'Bearer groq-test-key');
  assertEquals(body.model, 'openai/gpt-oss-120b');
  assertEquals(body.stream, true);
  assertEquals(body.include_reasoning, false);
  assertEquals(body.messages[0].role, 'system');
  assertEquals(body.messages[1], { role: 'user', content: '질문' });
});

test('채팅: 새 질문은 질문과 답을 한 번씩 저장한다', async () => {
  history = [
    { role: 'assistant', content: '이전 답' },
    { role: 'user', content: '질문' },
  ];
  await (await askChat()).text();
  assertEquals(inserted.map((m) => m.role), ['user', 'assistant']);
});

test('채팅: 답을 못 받은 질문을 다시 보내면 질문을 또 저장하지 않는다', async () => {
  history = [{ role: 'user', content: '질문' }];
  await (await askChat()).text();
  assertEquals(inserted.map((m) => m.role), ['assistant']);
  assertEquals(groqCalls[0].body.messages.filter((m: Row) => m.role === 'user').length, 1);
});

test('채팅: 답을 못 받은 뒤 다른 질문을 하면 새로 저장한다', async () => {
  history = [{ role: 'user', content: '다른 질문' }];
  await (await askChat()).text();
  assertEquals(inserted.map((m) => m.role), ['user', 'assistant']);
});

test('채팅: 긴 대화는 최근 것부터 글자 수 한도까지만 보낸다', async () => {
  history = [
    { role: 'user', content: '마지막 질문' },
    { role: 'assistant', content: 'a'.repeat(1500) },
    { role: 'user', content: 'b'.repeat(1500) },
    { role: 'assistant', content: 'c'.repeat(1500) },
    { role: 'user', content: 'd'.repeat(1500) },
  ];
  await (await askChat()).text();
  const sent = groqCalls[0].body.messages.slice(1) as Row[];
  assertEquals(sent.map((m) => m.content[0]), ['b', 'a', '마']);
});

test('채팅: 마지막 질문 하나가 4000자여도 그대로 보낸다', async () => {
  history = [
    { role: 'user', content: 'x'.repeat(4000) },
    { role: 'assistant', content: '이전 답' },
  ];
  await (await askChat()).text();
  const sent = groqCalls[0].body.messages.slice(1) as Row[];
  assertEquals(sent.length, 1);
  assertEquals(sent[0].content.length, 4000);
});

test('채팅: Groq가 거절하면 횟수를 돌려주고 이유를 로그에 남긴다', async () => {
  groq = () => json({ error: { message: 'Invalid API Key', type: 'invalid_request_error' } }, 401);
  const res = await askChat();
  assertEquals(res.status, 502);
  assertEquals(rpcCalls, ['consume_ai_quota', 'refund_ai_quota']);
  assertStringIncludes(logs.join('\n'), '401');
  assertStringIncludes(logs.join('\n'), 'Invalid API Key');
  assert(!logs.join('\n').includes('groq-test-key'));
});

test('채팅: 분당 한도에 걸리면 잠시 뒤에 다시 하라고 알린다', async () => {
  groq = () => json({ error: { message: 'rate limit' } }, 429, { 'retry-after': '20' });
  const res = await askChat();
  assertEquals(res.status, 503);
  assertStringIncludes((await res.json()).error, '잠시 뒤');
  assertEquals(rpcCalls, ['consume_ai_quota', 'refund_ai_quota']);
});

test('채팅: 하루 전체 한도가 차면 다른 문구로 알린다', async () => {
  groq = () => json({ error: { message: 'rate limit' } }, 429, { 'retry-after': '7200' });
  const res = await askChat();
  assertEquals(res.status, 503);
  assertStringIncludes((await res.json()).error, '다 찼어요');
});

test('채팅: 연결이 안 되거나 시간이 넘으면 횟수를 돌려준다', async () => {
  groq = () => Promise.reject(new DOMException('Signal timed out.', 'TimeoutError'));
  const res = await askChat();
  assertEquals(res.status, 502);
  assertEquals(rpcCalls, ['consume_ai_quota', 'refund_ai_quota']);
  assertStringIncludes(logs.join('\n'), 'TimeoutError');
});

test('채팅: 답하다 오류가 오면 정해 둔 문구로 알리고 저장하지 않는다', async () => {
  groq = () => sse(delta('반쯤'), { error: { message: 'internal detail' } });
  const text = await (await askChat()).text();
  assertStringIncludes(text, '"error"');
  assert(!text.includes('internal detail'));
  assert(!inserted.some((r) => r.role === 'assistant'));
});

test('채팅: 답하다 연결이 끊기면 오류로 알리고 저장하지 않는다', async () => {
  groq = () => {
    let sent = false;
    return new Response(
      new ReadableStream({
        pull(controller) {
          if (sent) return controller.error(new Error('연결 끊김'));
          sent = true;
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(delta('반쯤'))}\n\n`));
        },
      })
    );
  };
  const text = await (await askChat()).text();
  assertStringIncludes(text, '"error"');
  assert(!inserted.some((r) => r.role === 'assistant'));
});

test('채팅: 답이 비어 있으면 빈 말풍선 대신 오류로 알린다', async () => {
  groq = () => sse({ choices: [{ delta: {}, finish_reason: 'length' }] }, '[DONE]');
  assertStringIncludes(await (await askChat()).text(), '"error"');
});

test('채팅: 답을 받는 중에 사용자가 나가도 끝까지 받아서 저장한다', async () => {
  let finish = () => {};
  groq = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          const push = (text: string) =>
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(delta(text))}\n\n`));
          push('앞');
          finish = () => {
            push('뒤');
            controller.close();
          };
        },
      })
    );
  const reader = (await askChat()).body!.getReader();
  await reader.read();
  await reader.cancel();
  finish();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assertEquals(inserted.at(-1)?.content, '앞뒤');
});

test('채팅: 깨진 조각이 와도 답변 내용은 로그에 남기지 않는다', async () => {
  groq = () => new Response('data: 비밀이야기 {\n\n');
  assertStringIncludes(await (await askChat()).text(), '"error"');
  assert(!logs.join('\n').includes('비밀이야기'));
});

test('조언: Groq 답에서 조언 목록을 꺼낸다', async () => {
  groq = () => json({ choices: [{ message: { content: '["첫 조언.", "둘째 조언."]' } }] });
  const res = await askReport();
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { advice: ['첫 조언.', '둘째 조언.'] });
  assertEquals(groqCalls[0].body.stream, false);
  assertStringIncludes(groqCalls[0].body.messages[1].content, '종합 집중도: 80%');
});

test('조언: Groq가 거절하면 횟수를 돌려준다', async () => {
  groq = () => json({ error: { message: 'down' } }, 503);
  const res = await askReport();
  assertEquals(res.status, 502);
  assertEquals(rpcCalls, ['consume_ai_quota', 'refund_ai_quota']);
});

test('조언: 답이 비어 있으면 오류로 알린다', async () => {
  groq = () => json({ choices: [{ message: { content: '' } }] });
  assertEquals((await askReport()).status, 502);
});

test('탈퇴: 내 영상을 모두 지운 뒤 내 계정을 지운다', async () => {
  const others = '00000000-0000-4000-8000-000000000009/a.webm';
  videoFiles = [others, ...Array.from({ length: 150 }, (_, i) => `${USER_ID}/${i}.webm`)];
  const res = await deleteAccount(post({}));
  assertEquals(res.status, 200);
  assertEquals(videoFiles, [others]);
  assertEquals(deletedUsers, [USER_ID]);
});

test('탈퇴: 요청에 남의 번호를 넣어도 내 계정만 지운다', async () => {
  await deleteAccount(post({ userId: '00000000-0000-4000-8000-000000000009' }));
  assertEquals(deletedUsers, [USER_ID]);
});

test('탈퇴: 영상을 못 지우면 계정도 남겨서 다시 시도할 수 있게 한다', async () => {
  videoFiles = [`${USER_ID}/a.webm`];
  canRemoveVideos = false;
  const res = await deleteAccount(post({}));
  assertEquals(res.status, 500);
  assertEquals(deletedUsers, []);
});

test('탈퇴: 로그인 확인이 안 되면 아무것도 지우지 않는다', async () => {
  const res = await deleteAccount(
    new Request('https://fn.test', { method: 'POST', headers: { Authorization: 'Bearer bad-jwt' } })
  );
  assertEquals(res.status, 401);
  assertEquals(deletedUsers, []);
});

const purge = (secret?: string) =>
  purgeTrash(
    new Request('https://fn.test', {
      method: 'POST',
      headers: secret === undefined ? {} : { 'x-purge-secret': secret },
    })
  );

test('휴지통 정리: 30일 지난 기록만 찾아 영상과 기록을 지운다', async () => {
  videoFiles = [`${USER_ID}/a.webm`, `${USER_ID}/keep.webm`];
  trashRows = [
    { id: 's1', video_path: `${USER_ID}/a.webm` },
    { id: 's2', video_path: null },
  ];
  const before = Date.now();
  const res = await purge('purge-test-secret');
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { sessions: 2, videos: 1 });
  assertEquals(videoFiles, [`${USER_ID}/keep.webm`]);

  const cutoff = Date.parse(trashQueries[0].match(/deleted_at=lt\.([^&]+)/)![1]);
  const days = (before - cutoff) / 86_400_000;
  assert(days > 29.99 && days < 30.01, `기준이 ${days}일 전`);
  assertStringIncludes(trashQueries[0], 'deleted_at=not.is.null');
  assertStringIncludes(deletedSessionQueries[0], 'id=in.(s1,s2)');
  // 그 사이에 되살린 기록은 지우지 않게 조건을 다시 건다.
  assertStringIncludes(deletedSessionQueries[0], 'deleted_at=not.is.null');
});

test('휴지통 정리: 영상을 못 지우면 기록도 남긴다', async () => {
  videoFiles = [`${USER_ID}/a.webm`];
  trashRows = [{ id: 's1', video_path: `${USER_ID}/a.webm` }];
  canRemoveVideos = false;
  const res = await purge('purge-test-secret');
  assertEquals(res.status, 500);
  assertEquals(deletedSessionQueries, []);
});

test('휴지통 정리: 비밀값이 없거나 틀리면 아무것도 하지 않는다', async () => {
  trashRows = [{ id: 's1', video_path: null }];
  for (const secret of [undefined, '', 'wrong', 'purge-test-secreT']) {
    assertEquals((await purge(secret)).status, 401);
  }
  assertEquals(trashQueries, []);
  assertEquals(deletedSessionQueries, []);
});
