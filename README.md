# 라스트 존 2.0

1인칭 3D 배틀로얄 총 게임 [라스트 존](https://github.com/gtkim8220/last-zone)을 더 가볍고 보기 좋게 다시 꾸민 판입니다.
게임 규칙과 내용은 그대로이고, 그리는 방식·서버·캐릭터가 바뀌었어요.

## 1.0 에서 달라진 점

| 항목 | 1.0 | 2.0 |
| --- | --- | --- |
| 3D 엔진 | three.js r128 (인터넷 CDN) | three.js r187, 함께 묶음 (인터넷 없어도 됨) |
| 내려받는 크기 | 게임 1.3MB + three.js | 게임 373KB + three.js 265KB (brotli 압축) |
| 한 프레임 시간 (테스트 PC, AI 대전) | 약 21ms | 약 14ms (보통), 움직이지 않는 물체 자동 고정 |
| 화질 | 한 가지 | 낮음 / 보통 / 높음 (높음: 블룸, 4x MSAA, 금속 반사) |
| 병사 모습 | 공·원기둥 조립 | Mixamo 3D 모델 + 걷기·뛰기·조준·쓰러짐 애니메이션 |
| 대전 시작 인원 | 7명 | 5명 |

시민·동물 등 다른 캐릭터와 화질 '낮음'에서는 원래 모양을 써요.

## 실행 (Docker)

```bash
docker compose up -d --build
```

브라우저에서 `http://<서버 주소>:8083` 으로 접속합니다. 5명이 "인간 대전"을 누르면 시작해요.

## 설정 (환경 변수)

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `8080` | 컨테이너 안에서 듣는 포트 |
| `MIN_PLAYERS` | `5` | 인간 대전을 시작하는 인원 (2~12) |
| `MAX_PLAYERS` | `30` (compose 는 12) | 동시에 접속할 수 있는 최대 인원 |

## 개발

```bash
npm install
npm run dev      # http://localhost:5193 (게임 화면, 인간 대전은 npm start 서버가 있어야 해요)
npm run build    # dist/ 만들기
npm start        # dist/ 를 내보내는 서버 + 대전 서버 (기본 8080)
```

- `index.html` — 화면 뼈대
- `public/game.js` — 게임 코드 (1.0 의 index.html 안 스크립트)
- `src/vendor.js` — three.js 를 묶고, r128 시절과 같은 밝기·색이 나오도록 맞추는 호환 처리
- `src/freeze.js` — 움직이지 않는 물체를 찾아 매 프레임 위치 계산을 건너뜀
- `src/quality.js` — 화질 설정과 후처리
- `src/characters.js` — 병사 3D 모델 연결
- `server.js` — 파일 내보내기(압축·캐시) + 인간 대전 연결

## 병사 모델 만들기 (Mixamo)

Mixamo 모델 파일은 단독 배포가 허용되지 않아 저장소에 올리지 않았어요. 모델이 없으면 원래 모양으로 동작합니다.

1. [Mixamo](https://www.mixamo.com) 에서 캐릭터를 **FBX Binary, T-pose** 로, 애니메이션 Idle · Walking · Running · Rifle Aiming Idle · Hit Reaction · Death 를 **FBX Binary, Without Skin, 30fps** 로 받아요 (걷기·뛰기는 In Place 체크).
2. 파일을 `assets-src/mixamo/` 에 넣어요. 캐릭터 파일 이름이 다르면 `tools/convert.js` 의 `CHARACTER` 를 바꿔요.
3. `npm run dev` 후 `http://localhost:5193/tools/convert.html` 을 열면 `public/models/soldier-raw.glb` 가 만들어져요.
4. `npm run model:optimize` 로 압축하면 `public/models/soldier.glb` (약 2MB) 가 돼요. 그다음 `docker compose up -d --build`.
