// 휴지통에 넣고 30일이 지난 기록과 영상을 지운다. GitHub Actions가 하루에 한 번 부른다.
// 화면에서도 마이페이지나 휴지통을 열 때 같은 정리를 하지만, 그건 로그인한 사람의 것만 지운다.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PURGE_SECRET = Deno.env.get('PURGE_SECRET') ?? '';

// src/lib/trash.js의 PURGE_AFTER_DAYS와 같아야 한다. 화면이 "며칠 뒤 삭제"를 이 값으로 보여준다.
const PURGE_AFTER_DAYS = 30;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
// 한 번에 너무 많이 지우다 시간이 넘지 않게 나눈다. 남은 건 다음 날 지운다.
const BATCH_SIZE = 500;
const REMOVE_CHUNK = 100;
const VIDEO_BUCKET = 'session-videos';

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// 글자를 하나씩 비교하다 멈추면 걸린 시간으로 비밀값을 짐작할 수 있다.
function isSameSecret(given: string, expected: string) {
  if (expected.length === 0 || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: '잘못된 요청입니다.' }, 405);
  if (!isSameSecret(req.headers.get('x-purge-secret') ?? '', PURGE_SECRET)) {
    return jsonResponse({ error: '인증이 필요합니다.' }, 401);
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const cutoff = new Date(Date.now() - PURGE_AFTER_DAYS * ONE_DAY_MS).toISOString();

    const { data: expired, error: selectError } = await supabase
      .from('study_sessions')
      .select('id, video_path')
      .not('deleted_at', 'is', null)
      .lt('deleted_at', cutoff)
      .limit(BATCH_SIZE);
    if (selectError) throw selectError;

    // 영상을 못 지우면 기록도 남긴다. 기록이 먼저 없어지면 어떤 영상이 남았는지 알 수 없다.
    // 화면에서 정리할 때는 사용자가 기다리고 있어서 기록을 지우지만, 여기서는 내일 다시 하면 된다.
    const paths = expired.map((row) => row.video_path).filter(Boolean) as string[];
    for (let i = 0; i < paths.length; i += REMOVE_CHUNK) {
      const { error } = await supabase.storage
        .from(VIDEO_BUCKET)
        .remove(paths.slice(i, i + REMOVE_CHUNK));
      if (error) throw error;
    }

    // 그 사이에 되살린 기록은 지우지 않도록 조건을 다시 건다.
    const ids = expired.map((row) => row.id);
    if (ids.length > 0) {
      const { error: deleteError } = await supabase
        .from('study_sessions')
        .delete()
        .in('id', ids)
        .not('deleted_at', 'is', null)
        .lt('deleted_at', cutoff);
      if (deleteError) throw deleteError;
    }

    return jsonResponse({ sessions: ids.length, videos: paths.length }, 200);
  } catch (error) {
    console.error('휴지통 정리 실패:', error);
    return jsonResponse({ error: '정리하지 못했습니다.' }, 500);
  }
});
