// src/lib/studySessions.js
import supabase from './supabaseClient';

const UNIQUE_VIOLATION = '23505';

/**
 * 학습 기록 한 줄을 저장한다. id는 측정을 시작할 때 화면이 정해 둔 것이다.
 * 저장은 됐는데 응답만 못 받고 다시 보내면 같은 id라 DB가 거절한다. 이미 저장된
 * 것이므로 성공으로 본다.
 */
export async function insertStudySession(row) {
  const { error } = await supabase.from('study_sessions').insert(row);
  return { error: error?.code === UNIQUE_VIOLATION ? null : error };
}
