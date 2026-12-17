// ai-chat과 report-insight가 함께 쓰는 Groq 호출.
// 두 함수가 공급자를 직접 알지 않게 해서, 다시 바꿀 때 이 파일만 보면 되게 한다.

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL = 'openai/gpt-oss-120b';

// 분당 한도는 보통 1분 안에 풀린다. 그보다 오래 기다리라고 하면 하루 한도로 본다.
const SHORT_WAIT_SECONDS = 120;

export type GroqMessage = { role: string; content: string };

type GroqOptions = {
  messages: GroqMessage[];
  maxTokens: number;
  stream: boolean;
  // 응답이 시작될 때까지가 아니라 답을 다 받을 때까지의 시간이다.
  timeoutMs: number;
};

type GroqResult =
  | { response: Response }
  // busyMessage는 서비스 전체 한도에 걸렸을 때만 있다.
  | { response: null; busyMessage: string | null };

export async function callGroq(options: GroqOptions): Promise<GroqResult> {
  let response: Response;
  try {
    response = await fetch(GROQ_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${Deno.env.get('GROQ_API_KEY') ?? ''}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: options.messages,
        max_completion_tokens: options.maxTokens,
        // 이 모델은 답하기 전에 속으로 생각한다. 짧게 시키고, 그 내용은 받지 않는다.
        reasoning_effort: 'low',
        include_reasoning: false,
        stream: options.stream,
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    console.error('Groq 연결 실패:', error);
    return { response: null, busyMessage: null };
  }

  if (response.ok) return { response };

  // 이유를 남기지 않으면 키 문제인지 한도 문제인지 알 수 없다 (TS-004).
  const body = await response.json().catch(() => null);
  console.error(`Groq 거절 ${response.status}:`, body?.error?.message ?? '이유 없음');

  if (response.status !== 429) return { response: null, busyMessage: null };

  const waitSeconds = Number(response.headers.get('retry-after') ?? 0);
  return {
    response: null,
    busyMessage:
      waitSeconds > SHORT_WAIT_SECONDS
        ? '오늘 서비스에서 쓸 수 있는 AI 사용량이 다 찼어요. 나중에 다시 이용해주세요.'
        : '지금 AI 요청이 몰려 있어요. 잠시 뒤에 다시 시도해주세요.',
  };
}
