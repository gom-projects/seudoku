# 스도쿠 (공유용)

서버 주소에서 바로 플레이하는 스도쿠 게임이다. 별명을 만들면 진행사항이 서버에 저장돼 다른 기기에서도 이어할 수 있고, 진행률 랭킹과 문제별 랭킹을 볼 수 있다. 로그인 없이도 이 기기 브라우저 저장만으로 플레이할 수 있다.

- 플레이 주소: https://mandu-seudoku.oowhoo.duckdns.org
- 저장소: https://github.com/gom-projects/seudoku

## 구성

- 진입점: `server.js` (Node.js, 외부 의존성 없음). `GET /`에서 게임 화면(`public/index.html`)을 서빙하고, `GET /health`는 JSON 상태 확인을 반환한다.
- 화면: `public/index.html` 단일 파일이며, 이 배포판이 화면의 유일한 원본이다(2026-12-31 통일). Muse 공간 '스도쿠 (공유용)'(slug `seudoku`)은 게임 구현을 따로 갖지 않고, 열면 이 배포판 주소로 바로 이동하는 껍데기다(공간 안에서 외부 화면을 불러오는 방식은 막히는 것이 확인돼 이동 방식으로 바꿨다). 화면을 고칠 때는 이 배포판만 고쳐 배포하면 공간과 공유 링크에서도 같은 화면이 보인다. 유일한 추가는 옛 배포판이 이 주소에 남긴 브라우저 기록(`seudoku-progress-*`)을 공유용 형식(`seudoku-share-v1`)으로 한 번 옮기는 보이지 않는 변환 스크립트다.
- `public/puzzles.js`는 옛 배포판 문제 데이터로, 화면에서는 쓰지 않는다. 옛 배포판 형식으로 저장된 서버 기록을 공유용 형식으로 바꿀 때 주어진 숫자를 가려내는 데만 서버가 읽으므로 지우지 않는다.
- 난이도: 초초급(6×6 보드, 숫자 1~6, 2×3 박스, 빈칸 16)·초급(빈칸 35)·중급(45)·고급(55). 초초급 20문제, 초급 50문제, 중급·고급 각 20문제로 전체 110문제다. 모든 문제는 유일해가 보장되도록 미리 생성해 검증한 데이터다.
- 규칙: 초초급·초급만 틀린 숫자를 표시하고 실수를 세며, 중급·고급은 틀려도 알려주지 않는다. 숫자 패드(초초급은 1~6)·키보드 입력, 지우기, 메모, 타이머, 문제 선택/다음 문제, 완료 판정이 있다. 되돌리기 기능은 없다. 고급 모드에는 가정 모드가 있어, 켜면 그 시점 판(숫자·후보 메모)을 저장해 두고 가정 중 숫자는 주황색으로 구분하며, 한 번에 되돌리거나 확정할 수 있다. 가정 중 숫자는 실수·완료 판정에 바로 반영되지 않고 확정할 때 반영되며, 가정 상태는 저장되지 않아 새로고침·이탈 시 가정 시작 시점 판으로 돌아간다.
- 별명: 비밀번호 없이 2~12자 한글·영문·숫자로 만든다. 이미 있는 별명은 만들 수 없고(409), 로그인하면 기기에 남은 이전 진행사항을 비우고 그 별명의 서버 진행사항만 불러온다. 로그아웃하면 기기 진행사항을 비우며 서버 기록은 그대로 남는다. 별명은 브라우저에 기억돼 재방문 시 자동 로그인한다.
- 랭킹: 진행률 랭킹과 문제별 랭킹이 있다. 로그인 상태 홈에는 전체 진행률 1~5등(1등은 왕관 표시)이 보이고, 랭킹 화면에서는 전체·초초급·초급·중급·고급 진행률 순위(완료 수 많은 순 → 실수 적은 순)를 볼 수 있다. 문제별 랭킹은 난이도 탭과 문제 번호(초초급 1~20, 초급 1~50, 중급·고급 1~20)를 고르면 그 문제를 완료한 별명이 실수 1번마다 3초, 힌트 1번마다 5초 벌점을 더한 시간(클리어 시간 + 실수×3초 + 힌트×5초) 빠른 순으로 보이며, 실수·힌트 횟수와 각각의 벌점·원래 시간도 함께 표시한다. 힌트 기록이 없는 옛 기록은 힌트 0회로 처리한다. 기존 진행사항에 문제별 완료 시간이 있으면 그대로 반영하고, 별명·진행사항 데이터는 보존한다.

## API

- `POST /api/register` `{nickname}` → 201 / 400(형식 오류) / 409(중복)
- `POST /api/login` `{nickname}` → 200 `{progress}` / 404
- `GET /api/progress?nickname=` → 200 `{progress}` / 404
- `PUT /api/progress` `{nickname, progress}` → 200 / 404. 서버는 공유용 형식(`games`의 `entries`/`elapsed`/`completed`, `completed` 객체 목록, `completedPuzzles`)과 옛 배포판 형식(`games`의 `board`/`elapsedTime`/`completedFlag`, `completed` 문자열 목록, `completedByDifficulty`)을 모두 받아 양쪽이 읽을 수 있는 형태로 맞춰 저장한다. 어느 화면에서 저장했든 같은 별명 기록으로 이어지며, `games` 전체가 담긴 현재 형식이면 랭킹 집계를 그 기록 기준으로 다시 계산한다(잘못 섞인 기록을 지울 수 있게). 서버 시작 시 기존 기록도 같은 형태로 맞추고 랭킹을 다시 집계하되, 기록을 초기화하지 않는다.
- `GET /api/ranking?scope=progress&difficulty=all|beginner|easy|medium|hard` → 진행률 랭킹(완료 수 많은 순 → 실수 적은 순). 항목: `nickname`, `difficulty`, `completedCount`, `total`(전체 110, 초초급 20·초급 50·중급 20·고급 20), `percent`, `mistakes`.
- `GET /api/ranking?difficulty=beginner|easy|medium|hard&puzzleNumber=`(초초급 1~20, 초급 1~50, 중급·고급 1~20) → 그 문제의 랭킹(실수 벌점 반영 시간 빠른 순). 항목: `nickname`, `difficulty`, `puzzleNumber`, `clearTime`, `elapsedSeconds`, `mistakes`, `hints`, `mistakePenaltySeconds`(실수×3), `hintPenaltySeconds`(힌트×5), `penaltySeconds`(벌점 합계), `adjustedTime`(클리어 시간+벌점 합계), `completedCount`.
- `GET /api/ranking?difficulty=beginner|easy|medium|hard` → 그 난이도 전체 문제의 문제별 랭킹 `puzzles:[{puzzleNumber, ranking:[...]}]`와 이전 화면 호환용 난이도별 집계 `ranking`을 함께 준다. `GET /api/ranking` → 전체 집계.

## 실행 방법

```bash
npm start
# 또는
node server.js
```

기본 포트는 3000이다. 브라우저에서 `http://localhost:3000`을 열면 게임 화면이 나온다.

## 빌드·테스트 방법

- 빌드 명령: 별도 빌드 없음. Docker 이미지는 `docker build -t mandu-seudoku .`로 만든다 (`server.js`, `package.json`, `public/` 포함).
- 테스트 명령: `npm test` (서버 JS와 옛 문제 데이터 문법 검사). 동작 확인은 임시 포트와 임시 데이터 파일로 서버를 띄워 `/`, `/health`, register/login/progress/ranking 흐름을 curl로 검증한다. 옛 배포판 형식과 공유용 형식 progress를 각각 넣어 문제별 랭킹·완료 수가 이어지는지도 확인한다.

```bash
PORT=3100 DATA_FILE=/tmp/seudoku-test.json node server.js
curl http://localhost:3100/health
curl http://localhost:3100/
```

## 환경 변수

- `PORT`: 서버 포트 (기본 3000)
- `DATA_FILE`: 사용자·진행사항 JSON 파일 경로 (기본 `/data/data.json`)

비밀값은 코드와 문서에 넣지 않는다. 배포용 개인키는 저장소에 포함하지 않으며 `.gitignore`로 제외한다.

## 배포 계약

- 배포 주소: `mandu-seudoku.oowhoo.duckdns.org` (서버 주소에서 바로 플레이)
- 빌드 산출물: Docker 이미지 (`Dockerfile` 기준, `public/` 정적 파일 포함)
- 실행 명령: `node server.js` (컨테이너 `CMD`)
- 환경 변수: `PORT`(기본 3000), `DATA_FILE`(기본 `/data/data.json`)
- 데이터 저장 위치: 서버의 `/data` 볼륨 아래 `data.json`에 별명·진행사항·랭킹 집계가 저장된다. 백업·이전 시 이 파일을 옮기면 된다. 로그인하지 않은 사용자의 진행사항은 각자 브라우저 `localStorage`에만 남는다.
- 주의: `/data` 볼륨이 유지되지 않으면 서버 진행사항이 사라진다. 정적 파일을 바꾸면 Docker 이미지를 다시 빌드해야 한다.
