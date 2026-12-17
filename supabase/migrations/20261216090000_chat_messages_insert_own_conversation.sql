-- supabase/migrations/20261216090000_chat_messages_insert_own_conversation.sql
--
-- 기존 정책은 "user_id가 나인가"만 봤다. 그래서 남의 대화방 번호를 알면 그 방에
-- 내 이름으로 메시지를 넣을 수 있었다. 방 주인 화면에는 안 보이지만, ai-chat은
-- service role로 방 전체를 읽으므로 AI가 읽는 앞 대화에는 섞여 들어간다.
--
-- 앱은 메시지를 ai-chat 함수로만 저장한다(service role이라 이 정책과 무관).
-- 그래서 이 변경으로 화면 동작이 달라지는 곳은 없다.

alter policy "chat_messages_insert_own"
  on chat_messages
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from conversations c
      where c.id = chat_messages.conversation_id
        and c.user_id = auth.uid()
    )
  );
