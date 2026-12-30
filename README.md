# 스도쿠 (공유용)

서버 주소에서 바로 플레이하는 스도쿠 게임이다. 별명을 만들면 진행사항이 서버에 저장돼 다른 기기에서도 이어할 수 있고, 난이도별 랭킹을 볼 수 있다. 로그인 없이도 이 기기 브라우저 저장만으로 플레이할 수 있다.

- 플레이 주소: https://mandu-seudoku.oowhoo.duckdns.org
- 저장소: https://github.com/gom-projects/seudoku

## 구성

- 진입점: `server.js` (Node.js, 외부 의존성 없음). `GET /`에서 게임 화면(`public/index.html`)을 서빙하고, `GET /health`는 JSON 상태 확인을 반환한다.
- 화면: `public/index.html` 단일 파일이며, Muse 공간 '스도쿠 (공유용)'(slug `seudoku`) 현재 버전의 디자인·문구·인터페이스를 그대로 가져온 것이다. 화면을 고칠 때는 공유용이 기준본이며, 배포판만 따로 디자인하지 않는다. 유일한 추가는 옛 배포판이 이 주소에 남긴 브라우저 기록(`seudoku-progress-*`)을 공유용 형식(`seudoku-share-v1`)으로 한 번 옮기는 보이지 않는 변환 스크립트다.
- `public/puzzles.js`는 옛 배포판 문제 데이터로, 화면에서는 쓰지 않는다. 옛 배포판 형식으로 저장된 서버 기록을 공유용 형식으로 바꿀 때 주어진 숫자를 가려내는 데만 서버가 읽으므로 지우지 않는다.
- 난이도: 초급(빈칸 35)·중급(45)·고급(55), 각 20문제. 모든 문제는 유일해가 보장되도록 미리 생성해 검증한 데이터다.
- 규칙: 초급만 틀린 숫자를 표시하고 실수를 세며, 중급·고급은 틀려도 알려주지 않는다. 숫자 패드·키보드 입력, 지우기, 메모, 타이머, 문제 선택/다음 문제, 완료 판정이 있다.
- 별명: 비밀번호 없이 2~12자 한글·영문·숫자로 만든다. 이미 있는 별명은 만들 수 없고(409), 로그인하면 서버 진행사항을 불러온다. 별명은 브라우저에 기억돼 재방문 시 자동 로그인한다.
- 랭킹: 난이도별 탭, 완료 수 많은 순 → 최소시간 짧은 순 → 실수 적은 순. 최소시간은 완료 시에만 갱신된다.

## API

- `POST /api/register` `{nickname}` → 201 / 400(형식 오류) / 409(중복)
- `POST /api/login` `{nickname}` → 200 `{progress}` / 404
- `GET /api/progress?nickname=` → 200 `{progress}` / 404
- `PUT /api/progress` `{nickname, progress}` → 200 / 404. 서버는 공유용 형식(`games`의 `entries`/`elapsed`/`completed`, `completed` 객체 목록, `completedPuzzles`)과 옛 배포판 형식(`games`의 `board`/`elapsedTime`/`completedFlag`, `completed` 문자열 목록, `completedByDifficulty`)을 모두 받아 양쪽이 읽을 수 있는 형태로 맞춰 저장한다. 어느 화면에서 저장했든 같은 별명 기록으로 이어지며, 완료 수·최소시간·실수는 줄어들지 않게 기존 집계와 합친다. 서버 시작 시 기존 기록도 같은 형태로 맞추고 랭킹을 다시 집계하되, 기록을 초기화하지 않는다.
- `GET /api/ranking` → 전체 랭킹. `GET /api/ranking?difficulty=easy|medium|hard` → 난이도별 랭킹(완료 수·최소시간·실수가 해당 난이도 기준). 항목: `nickname`, `difficulty`, `completedCount`, `completedByDifficulty`, `clearTime`, `bestTimes`, `mistakes`, `mistakesByDifficulty`.

## 실행 방법

```bash
npm start
# 또는
node server.js
```

기본 포트는 3000이다. 브라우저에서 `http://localhost:3000`을 열면 게임 화면이 나온다.

## 빌드·테스트 방법

- 빌드 명령: 별도 빌드 없음. Docker 이미지는 `docker build -t mandu-seudoku .`로 만든다 (`server.js`, `package.json`, `public/` 포함).
- 테스트 명령: `npm test` (서버 JS와 옛 문제 데이터 문법 검사). 동작 확인은 임시 포트와 임시 데이터 파일로 서버를 띄워 `/`, `/health`, register/login/progress/ranking 흐름을 curl로 검증한다. 옛 배포판 형식과 공유용 형식 progress를 각각 넣어 랭킹·완료 수가 이어지는지도 확인한다.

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
