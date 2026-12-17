import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGroq } from '../_shared/groq.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const MAX_MESSAGE_LENGTH = 4000;
const DAILY_MESSAGE_LIMIT = 30;
// Groq 무료 한도가 분당 8천 토큰이라 긴 대화를 전부 보내면 거절된다.
const MAX_CONTEXT_LENGTH = 4000;
// 답하기 전에 속으로 생각하는 양까지 들어갈 수 있게 잡은 값이다.
const MAX_TOKENS = 2048;
const CHAT_TIMEOUT_MS = 60_000;
// 화면이 글자를 그대로 보여줘서 마크다운 기호가 있으면 지저분하게 보인다.
const SYSTEM_PROMPT =
  '당신은 학습을 돕는 AI 보조 튜터입니다. 한국어로 간결하고 실용적으로 답하세요. ' +
  '표, 별표, 샵 같은 마크다운 기호와 LaTeX 수식은 쓰지 말고 일반 글로만 쓰세요.';

const MAX_TITLE_LENGTH = 20;
const DEFAULT_CONVERSATION_TITLE = '새 대화';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ⚠️ src/lib/conversations.js의 buildConversationTitle과 동일한 구현이다.
// Deno 런타임이라 그 파일을 import 할 수 없어 복제했다.
// src/lib/conversations.test.js가 이 동작의 계약을 고정한다. 한쪽을 고치면 다른 쪽도 고친다.
function buildConversationTitle(content: string): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) return DEFAULT_CONVERSATION_TITLE;
  if (normalized.length <= MAX_TITLE_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_TITLE_LENGTH)}…`;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}


Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const authHeader = req.headers.get('Authorization') || '';
    const jwt = authHeader.replace('Bearer ', '');

    // 이 클라이언트는 service role 키로 만들어진다 = RLS를 우회한다.
    // 따라서 대화 소유권은 아래에서 직접 확인해야 한다.
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const { data: userData, error: userError } = await supabase.auth.getUser(jwt);
    if (userError || !userData?.user) {
      return jsonResponse({ error: '인증이 필요합니다.' }, 401);
    }
    const userId = userData.user.id;

    let body: { content?: unknown; conversationId?: unknown };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: '잘못된 요청입니다.' }, 400);
    }

    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (content.length === 0 || content.length > MAX_MESSAGE_LENGTH) {
      return jsonResponse({ error: '메시지 길이가 올바르지 않습니다.' }, 400);
    }

    // conversationId가 없거나 형식이 틀리면 명확히 거절한다.
    // 조용히 기본 대화에 쓰지 않는다.
    const conversationId =
      typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
    if (!UUID_PATTERN.test(conversationId)) {
      return jsonResponse({ error: '대화를 찾을 수 없습니다.' }, 400);
    }

    const { data: conversation, error: conversationError } = await supabase
      .from('conversations')
      .select('id, user_id')
      .eq('id', conversationId)
      .maybeSingle();

    if (conversationError) {
      return jsonResponse({ error: '요청을 처리하지 못했습니다.' }, 500);
    }
    // 존재하지 않는 대화와 남의 대화를 같은 응답으로 돌려준다(대화 존재 여부를 흘리지 않는다).
    if (!conversation || conversation.user_id !== userId) {
      return jsonResponse({ error: '대화를 찾을 수 없습니다.' }, 404);
    }

    // 일일 제한은 사용자 단위를 유지한다. 대화 단위로 바꾸면 방을 새로 파서 우회할 수 있다.
    //
    // 예전에는 오늘 저장된 user 메시지 행을 세어 판단했다. 구멍이 둘 있었다.
    //   1) 세는 것과 넣는 것이 두 번의 왕복이라 동시 요청이 전부 같은 수를 본다.
    //      한도 20에 동시 50건을 넣어 재보니 50건이 전부 통과했다 (TS-023).
    //   2) chat_messages는 conversations에 cascade로 묶여 있다. 사용자가 자기 대화를
    //      지우면 오늘 센 행도 함께 사라져서 한도가 0으로 되돌아간다.
    // 사용량을 메시지와 분리된 테이블에 두고, 판단과 증가를 한 문장에서 끝낸다.
    const { data: used, error: quotaError } = await supabase.rpc('consume_ai_quota', {
      p_user_id: userId,
      p_kind: 'chat',
      p_limit: DAILY_MESSAGE_LIMIT,
    });

    if (quotaError) {
      return jsonResponse({ error: '요청을 처리하지 못했습니다.' }, 500);
    }

    // 한도에 걸리면 함수가 아무 행도 반환하지 않는다(null).
    if (used === null) {
      return jsonResponse(
        { error: '오늘 사용 가능한 메시지 횟수를 다 썼어요. 내일 다시 이용해주세요.' },
        429
      );
    }

    // 모델에 닿지 못한 실패는 사용자 책임이 아니므로 차감을 되돌린다.
    const refundQuota = async () => {
      const { error } = await supabase.rpc('refund_ai_quota', {
        p_user_id: userId,
        p_kind: 'chat',
      });
      if (error) console.error('사용량 환불 실패:', error);
    };

    // 제목 자동 생성 여부를 판단하려면 user 메시지를 넣기 "전"에 봐야 한다.
    const { data: lastMessages, error: lastMessageError } = await supabase
      .from('chat_messages')
      .select('role, content')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(1);

    if (lastMessageError) {
      await refundQuota();
      return jsonResponse({ error: '요청을 처리하지 못했습니다.' }, 500);
    }
    const lastMessage = lastMessages?.[0];
    const isFirstMessage = !lastMessage;

    // 답을 못 받고 "다시 시도"를 누른 경우다. 질문은 이미 저장돼 있으니 또 넣지 않는다.
    const isRetry = lastMessage?.role === 'user' && lastMessage.content === content;

    if (!isRetry) {
      const { error: insertUserError } = await supabase
        .from('chat_messages')
        .insert({ user_id: userId, role: 'user', content, conversation_id: conversationId });

      if (insertUserError) {
        await refundQuota();
        return jsonResponse({ error: '요청을 처리하지 못했습니다.' }, 500);
      }
    }

    // 대화 목록을 최근 활동순으로 정렬하려면 updated_at을 여기서 갱신해야 한다.
    // 쓰기 주체가 이 함수 하나뿐이라 DB 트리거를 두지 않는다.
    const conversationUpdate: { updated_at: string; title?: string } = {
      updated_at: new Date().toISOString(),
    };
    if (isFirstMessage) {
      conversationUpdate.title = buildConversationTitle(content);
    }

    const { error: conversationUpdateError } = await supabase
      .from('conversations')
      .update(conversationUpdate)
      .eq('id', conversationId);

    if (conversationUpdateError) {
      // 제목/정렬 갱신 실패는 답변을 막을 이유가 아니다. 메시지는 이미 저장됐다.
      console.error('Failed to update conversation:', conversationUpdateError);
    }

    // ★ 맥락을 이 대화로 좁힌다. user_id로 로드하면 화면에서만 방이 나뉘고
    //   AI는 여전히 전 과목을 섞어 읽는다. 소유권은 위에서 이미 확인했다.
    const { data: history, error: historyError } = await supabase
      .from('chat_messages')
      .select('role, content')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(20);

    if (historyError) {
      await refundQuota();
      return jsonResponse({ error: '요청을 처리하지 못했습니다.' }, 500);
    }

    // history는 최신순이다. 최근 메시지부터 담고, 한도를 넘으면 그 앞은 버린다.
    // 방금 보낸 질문은 길이와 상관없이 항상 들어간다.
    const messages: { role: string; content: string }[] = [];
    let contextLength = 0;
    for (const { role, content: text } of history ?? []) {
      contextLength += text.length;
      if (messages.length > 0 && contextLength > MAX_CONTEXT_LENGTH) break;
      messages.unshift({ role, content: text });
    }

    // 잘린 앞부분이 답변에서 시작하면 어떤 질문의 답인지 알 수 없으니 뺀다.
    while (messages.length > 0 && messages[0].role !== 'user') {
      messages.shift();
    }

    const result = await callGroq({
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
      maxTokens: MAX_TOKENS,
      stream: true,
      timeoutMs: CHAT_TIMEOUT_MS,
    });

    if (!result.response?.body) {
      // 스트림이 시작되지도 않았다. 받은 답이 없으니 칸도 돌려준다.
      // (스트림 도중 끊기는 경우는 환불하지 않는다 — 모델은 이미 돌았다.)
      await refundQuota();
      // 429는 화면이 "내 하루 한도를 다 씀"으로 읽고 입력창을 잠그므로 503을 쓴다.
      const busyMessage = result.response === null ? result.busyMessage : null;
      return busyMessage
        ? jsonResponse({ error: busyMessage }, 503)
        : jsonResponse({ error: 'AI 응답을 받지 못했습니다.' }, 502);
    }

    const reader = result.response.body.getReader();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let hasLeft = false;

    const stream = new ReadableStream({
      async start(controller) {
        // 사용자가 나가도 끝까지 받아서 저장한다. 횟수는 이미 썼고, 다시 들어오면 답이 보여야 한다.
        const send = (payload: string) => {
          if (!hasLeft) controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        };
        const close = () => {
          if (!hasLeft) controller.close();
        };
        let buffer = '';
        let fullText = '';

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              if (!line.startsWith('data:')) continue;
              const payload = line.slice(5).trim();
              if (payload === '[DONE]') continue;

              const event = JSON.parse(payload);
              if (event.error) throw new Error(event.error.message ?? '알 수 없는 오류');

              const text = event.choices?.[0]?.delta?.content;
              if (text) {
                fullText += text;
                send(JSON.stringify({ text }));
              }
            }
          }
          if (fullText.length === 0) throw new Error('답이 비어 있음');
        } catch (streamError) {
          // JSON 오류 문구에는 답변 일부가 섞여 있어서 이름만 남긴다.
          console.error(
            'Groq 답변 중단:',
            streamError instanceof SyntaxError ? streamError.name : streamError
          );
          send(JSON.stringify({ error: '답변이 중간에 끊겼어요. 다시 시도해주세요.' }));
          close();
          return;
        }

        const { error: insertAssistantError } = await supabase
          .from('chat_messages')
          .insert({
            user_id: userId,
            role: 'assistant',
            content: fullText,
            conversation_id: conversationId,
          });

        if (insertAssistantError) {
          console.error('Failed to save assistant message:', insertAssistantError);
        }

        send('[DONE]');
        close();
      },
      cancel() {
        hasLeft = true;
      },
    });

    return new Response(stream, {
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    });
  } catch (error) {
    console.error('Unexpected error in ai-chat handler:', error);
    return jsonResponse({ error: '요청을 처리하지 못했습니다.' }, 500);
  }
});
