// src/components/session/UnsavedSessionPrompt.js
import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ConfirmDialog from '../ui/ConfirmDialog';
import { clearDraft, loadDraft, whenNotMeasuring } from '../../lib/sessionDraft';
import { insertStudySession } from '../../lib/studySessions';

const formatStart = (iso) =>
  new Date(iso).toLocaleString('ko-KR', {
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const formatDuration = (seconds) =>
  seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분`;

// 측정 중에 브라우저가 꺼졌던 기록이 있으면 저장할지 묻는다.
function UnsavedSessionPrompt({ userId }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [draft, setDraft] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    whenNotMeasuring(() => {
      if (!controller.signal.aborted) setDraft(loadDraft(userId));
    }, controller.signal);
    return () => controller.abort();
  }, [userId, pathname]);

  if (!draft) return null;

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setHasFailed(false);
    const { error } = await insertStudySession(draft);
    setIsSaving(false);
    if (error) {
      setHasFailed(true);
      return;
    }
    clearDraft(userId);
    setDraft(null);
    navigate(`/read?session=${draft.id}`);
  };

  const handleDiscard = () => {
    if (isSaving) return;
    clearDraft(userId);
    setDraft(null);
  };

  return (
    <ConfirmDialog
      title="저장 안 된 기록이 있어요"
      description={
        hasFailed
          ? '저장하지 못했습니다. 네트워크를 확인하고 다시 눌러주세요.'
          : `${formatStart(draft.started_at)}에 시작한 ${formatDuration(
              draft.duration_seconds
            )} 기록입니다. 저장할까요? 영상은 남아 있지 않습니다.`
      }
      // 처음 포커스는 취소 자리에 간다. 엔터를 잘못 눌러도 기록이 안 지워지게
      // 저장을 그 자리에 둔다.
      cancelLabel={isSaving ? '저장 중...' : '저장하기'}
      confirmLabel="버리기"
      onCancel={handleSave}
      onConfirm={handleDiscard}
      // Esc로는 닫지 않는다. 답하지 않고 새로 측정하면 이 기록을 덮어쓴다.
      onDismiss={() => {}}
    />
  );
}

export default UnsavedSessionPrompt;
