-- supabase/migrations/20261217090000_add_advice_to_study_sessions.sql
--
-- 리포트의 AI 조언을 저장한다. 예전에는 리포트를 열 때마다 새로 만들어서, 같은
-- 리포트를 20번 열면 하루 한도를 다 썼다. null이면 아직 만든 적이 없다는 뜻이다.

alter table study_sessions add column advice jsonb null;

-- 뷰는 컬럼을 고정 나열하므로 함께 갱신한다 (TS-012).
-- 새 컬럼은 반드시 기존 목록 "뒤에" 붙인다.
create or replace view active_study_sessions with (security_invoker = true) as
select
  id,
  user_id,
  started_at,
  ended_at,
  duration_seconds,
  focus_score,
  timeline,
  created_at,
  deleted_at,
  focus_breakdown,
  alerts,
  video_path,
  advice
from study_sessions
where deleted_at is null;
