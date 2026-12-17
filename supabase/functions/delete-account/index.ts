import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VIDEO_BUCKET = 'session-videos';
const LIST_LIMIT = 100;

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
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return jsonResponse({ error: '잘못된 요청입니다.' }, 405);

  try {
    const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    // service role이라 누구든 지울 수 있는 권한이다. 지울 대상은 요청 내용이 아니라
    // 반드시 토큰에서 확인한 본인이어야 한다.
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data, error: userError } = await supabase.auth.getUser(jwt);
    if (userError || !data?.user) return jsonResponse({ error: '인증이 필요합니다.' }, 401);
    const userId = data.user.id;

    // 영상을 먼저 지운다. 계정을 먼저 지우면 영상이 실패했을 때 얼굴 영상만 남고,
    // 본인은 로그인할 수 없어서 다시 지울 방법이 없다.
    const videos = supabase.storage.from(VIDEO_BUCKET);
    while (true) {
      const { data: files, error: listError } = await videos.list(userId, { limit: LIST_LIMIT });
      if (listError) throw listError;
      if (files.length === 0) break;

      const { data: removed, error: removeError } = await videos.remove(
        files.map((file) => `${userId}/${file.name}`)
      );
      if (removeError) throw removeError;
      if (removed.length === 0) throw new Error('영상이 지워지지 않음');
    }

    // 프로필, 기록, 대화, 사용량은 계정에 cascade로 묶여 있어 함께 지워진다.
    const { error: deleteError } = await supabase.auth.admin.deleteUser(userId);
    if (deleteError) throw deleteError;

    return jsonResponse({ ok: true }, 200);
  } catch (error) {
    console.error('탈퇴 처리 실패:', error);
    return jsonResponse({ error: '탈퇴를 처리하지 못했습니다.' }, 500);
  }
});
