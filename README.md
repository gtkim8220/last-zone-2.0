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
| 대전 시작 인원 | 7명 | 2~8명 (2명이 모이면 15초 뒤 시작, 8명이면 바로) |

시민·동물 등 다른 캐릭터와 화질 '낮음'에서는 원래 모양을 써요.

## 실행 (Docker)

Docker Hub 의 공개 이미지로 바로 띄우기 (docker-compose.yml 만 서버에 복사):

```bash
docker compose pull && docker compose up -d
```

소스에서 직접 빌드하기:

```bash
docker compose up -d --build
```

사실적인 병사 모델은 이미지에 없어요. 서버의 `models/soldier.glb` 에 넣어 두면 쓰고, 없으면 원래 모양 병사로 나와요 (아래 "병사 모델 만들기").

브라우저에서 `http://<서버 주소>:8083` 으로 접속합니다. 2명 이상이 "인간 대전"을 누르면 15초 뒤 시작해요 (8명이 차거나 "바로 시작"을 누르면 바로).

## 설정 (환경 변수)

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `8080` | 컨테이너 안에서 듣는 포트 |
| `MIN_PLAYERS` | `2` | 인간 대전을 시작할 수 있는 최소 인원 (2~12) |
| `MATCH_MAX` | `8` | 한 판에 함께하는 최대 인원. 꽉 차면 바로 시작, 남는 사람은 다음 판 |
| `LOBBY_WAIT` | `15` | 최소 인원이 모인 뒤 더 들어올 사람을 기다리는 시간(초). 대기실의 '바로 시작'으로 건너뛸 수 있어요 |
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
4. `npm run model:optimize` 로 압축하면 `public/models/soldier.glb` (약 2MB) 가 돼요.
5. 서버에서 docker-compose.yml 옆 `models/` 폴더에 `soldier.glb` 를 넣고 `docker compose up -d` 하면 써요.
   공개 이미지(`gtkim8220/last-zone-2.0`)에는 모델이 들어 있지 않아요. `docker run` 으로 직접 띄울 때는 `-v "$PWD/models:/app/dist/models:ro"` 를 붙이세요.

## 효과음

- 총소리·폭발·발소리가 실제 방향에서 들려요 (헤드폰 추천). 거리에 따라 작아지고 먹먹해져요.
- 장소에 따라 울림이 바뀌어요: 야외(메아리), 실내(머리 위가 막힌 곳), 백룸(긴 울림), 달(거의 울림 없음).
- 가까운 적·아군 4명까지 발소리가 들려요. 동시에 나는 소리는 최대 140개로 제한해요.
- 메뉴 왼쪽 위에서 효과음·음악 음량을 따로 조절할 수 있어요 (브라우저에 저장).

### 녹음 소리 넣기 (선택)

녹음이 없으면 코드로 만든 소리를 써요. 녹음을 쓰려면 **CC0 등 재배포 가능한 라이선스**의 파일을 아래 폴더에 넣고 변환하세요 (ffmpeg 필요).

```
assets-src/sfx/
  gun_pistol/  gun_magnum/  gun_smg/  gun_rifle/  gun_shotgun/  gun_mg/  gun_sniper/
  boom/  boom_big/  step/        ← 폴더마다 wav·ogg·flac·mp3 1개 이상 (발소리는 4~8개 추천)
```

```bash
npm run sfx      # → public/sfx/*.mp3 + index.json (앞쪽 무음 제거, 음량 맞춤, 모노 96kbps)
```

'낮음' 화질에서는 녹음을 받지 않아요.

### 들어 있는 녹음 소리 출처 (모두 CC0)

| 소리 | 출처 |
|---|---|
| 총소리 (1911, Walther PPQ, S&W 642, Model 1894, PPSh, Carl Gustav M45, AK-47, AR-15, SKS, Mossberg, Nova, Model 12, Tikka, Mosin Nagant, 1917) | [The Free Firearm Sound Library](https://opengameart.org/content/the-free-firearm-sound-library), 가까운 거리 단발 녹음 |
| 폭발 (boom, boom_big은 같은 소리를 낮추고 울림 추가) | [Residue SFX](https://opengameart.org/content/residue-sfx) |
| 발소리 (콘크리트) | [Kenney Impact Sounds](https://kenney.nl/assets/impact-sounds) |
