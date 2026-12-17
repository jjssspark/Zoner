# 5. DB와 권한

컬럼 하나하나와 시험 결과 76건은 [테이블정의서 엑셀](../../output/design/05_테이블정의서.xlsx)에 있다. SQL 설명은 [DATABASE.md](../DATABASE.md)에 있다.

## ERD

```mermaid
erDiagram
    USERS ||--o| PROFILES : "이름"
    USERS ||--o{ STUDY_SESSIONS : "공부 기록"
    USERS ||--o{ CONVERSATIONS : "대화방"
    USERS ||--o{ CHAT_MESSAGES : "메시지"
    USERS ||--o{ AI_USAGE : "하루 사용 횟수"
    CONVERSATIONS ||--o{ CHAT_MESSAGES : "방 안의 메시지"
    STUDY_SESSIONS {
        uuid id PK
        uuid user_id FK
        integer focus_score
        jsonb timeline
        jsonb alerts
        text video_path
        timestamptz deleted_at
    }
    CHAT_MESSAGES {
        uuid id PK
        uuid user_id FK
        uuid conversation_id FK
        text role
        text content
    }
```

## 남의 기록은 어떻게 막나

브라우저가 DB에 바로 요청하기 때문에 화면에서 숨기는 것만으로는 부족하다. 주소와 키를 알면 화면 없이도 요청할 수 있어서다.
그래서 DB에 규칙을 걸었다. RLS라는 기능이고, 행마다 "주인이 지금 로그인한 사람인가"를 DB가 확인한다. 규칙은 17개다.

## 시험하다가 찾은 구멍

시험용 Postgres에 사용자 두 명을 만들고 76가지를 해 봤다. 처음에는 75개만 막혔다.

남의 대화방 번호를 알면 그 방에 내 이름으로 메시지를 넣을 수 있었다. 규칙이 "메시지 주인이 나인가"만 보고 "그 방이 내 방인가"는 안 봤기 때문이다.
방 주인 화면에는 안 보인다. 그런데 AI는 방 전체를 읽고 답하기 때문에 남이 넣은 글이 답에 영향을 줄 수 있다.
방 번호는 추측하기 어려운 긴 값이라 실제로 당할 가능성은 낮다.

방 주인까지 확인하도록 규칙을 고쳤고, 76개가 모두 기대대로 나온다. 2026-12-17에 실제 DB에도 적용했다. 76개 시험은 시험용 DB에서 한 것이다.

## 저장 방식에서 고른 것

| 고른 것 | 이유 |
|---|---|
| 1분 단위 기록을 JSON 한 칸에 저장 | 항상 세션과 같이 읽는다. 따로 테이블을 만들면 1시간에 60줄씩 늘어난다 |
| 지우면 `deleted_at`만 채움 | 실수로 지워도 30일 안에는 되살릴 수 있다 |
| AI 사용 횟수를 따로 저장 | 메시지 수로 세면 대화방을 지웠을 때 횟수가 다시 0이 된다 (TS-023) |
| 영상은 DB가 아니라 저장소에 | 파일이 크다. DB에는 경로만 적는다 |

## 확인 질문

1. 화면에서 남의 기록을 안 보여주면 되는데 왜 DB에서도 막나?
2. 위에서 찾은 구멍은 왜 생겼나?
3. AI 사용 횟수를 왜 메시지 수로 세지 않나?

<details>
<summary>답</summary>

1. 브라우저가 DB에 직접 요청하는 구조라서 화면을 거치지 않고도 요청할 수 있다.
2. 메시지 주인만 확인하고 대화방 주인은 확인하지 않았다. 두 테이블이 이어져 있으면 양쪽을 다 봐야 한다.
3. 대화방을 지우면 메시지도 지워져서 횟수가 줄어든다. 동시에 여러 번 요청하면 한도를 넘는 문제도 있었다.

</details>
