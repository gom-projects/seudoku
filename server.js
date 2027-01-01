const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || '/data/data.json';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DIFFICULTY_COUNTS = { beginner: 20, easy: 50, medium: 20, hard: 20 };
const DIFFICULTIES = Object.keys(DIFFICULTY_COUNTS);
const TOTAL_PUZZLES = DIFFICULTIES.reduce((sum, d) => sum + DIFFICULTY_COUNTS[d], 0); // 110
const cellCount = (diff) => (diff === 'beginner' ? 36 : 81); // 초초급은 6×6, 나머지는 9×9
const MISTAKE_PENALTY_SECONDS = 3; // 문제별 랭킹: 실수 1번마다 3초 벌점
const HINT_PENALTY_SECONDS = 5; // 문제별 랭킹: 힌트 1번마다 5초 벌점

let db = { users: {} };
try {
  const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (parsed && typeof parsed === 'object' && parsed.users) db = parsed;
} catch (e) { /* 데이터 파일이 없으면 빈 상태로 시작 */ }

// 옛 배포판 문제 데이터. 화면은 공유용과 같은 단일 index.html을 쓰지만,
// 옛 배포판 형식(board/elapsedTime/completedFlag)으로 저장된 기록을
// 공유용 형식(entries/elapsed/completed)으로 바꿀 때 주어진 숫자를 가려내는 데만 쓴다.
let LEGACY_PUZZLES = null;
try {
  const raw = fs.readFileSync(path.join(PUBLIC_DIR, 'puzzles.js'), 'utf8');
  LEGACY_PUZZLES = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
} catch (e) { /* 없으면 board를 그대로 entries로 옮긴다 */ }

function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}

const validNickname = (n) => /^[가-힣a-zA-Z0-9]{2,12}$/.test(n || '');

function sendJson(res, code, obj) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJson(res, 404, { error: 'not found' });
  }
  fs.readFile(filePath, (err, content) => {
    if (err) return sendJson(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  });
}

// 완료 목록을 난이도별 완료 번호 목록으로 정규화한다.
// 공유용 형식(completed: [{difficulty, puzzleNumber, ...}], completedPuzzles: ["easy-1"])과
// 옛 배포판 형식(completed: ["easy-1"], completedByDifficulty: {easy: [1]})을 모두 읽는다.
// games 안에 완료로 표시된 문제도 완료로 센다.
function normalizeCompleted(progress) {
  const byDiff = Object.fromEntries(DIFFICULTIES.map((d) => [d, []]));
  const add = (diff, num) => {
    const n = Number(num);
    if (DIFFICULTIES.includes(diff) && Number.isInteger(n) && n >= 1 && n <= DIFFICULTY_COUNTS[diff] && !byDiff[diff].includes(n)) {
      byDiff[diff].push(n);
    }
  };
  const addItem = (item) => {
    if (typeof item === 'string') {
      const m = item.match(/^(beginner|easy|medium|hard)-(\d+)$/);
      if (m) add(m[1], m[2]);
    } else if (typeof item === 'number' && DIFFICULTIES.includes(progress.difficulty)) {
      add(progress.difficulty, item);
    } else if (item && typeof item === 'object') {
      add(item.difficulty, item.puzzleNumber !== undefined ? item.puzzleNumber : item.index);
    }
  };
  if (progress && typeof progress === 'object') {
    const cbd = progress.completedByDifficulty;
    if (cbd && typeof cbd === 'object') {
      for (const diff of DIFFICULTIES) {
        if (Array.isArray(cbd[diff])) cbd[diff].forEach((n) => add(diff, n));
      }
    }
    for (const list of [progress.completed, progress.completedList, progress.completedPuzzles]) {
      if (Array.isArray(list)) list.forEach(addItem);
    }
    if (progress.games && typeof progress.games === 'object') {
      for (const [key, g] of Object.entries(progress.games)) {
        if (g && (g.completed || g.completedFlag)) addItem(key);
      }
    }
  }
  for (const diff of DIFFICULTIES) byDiff[diff].sort((a, b) => a - b);
  return byDiff;
}

// 문제 하나의 진행을 양쪽 형식이 모두 읽을 수 있는 형태로 맞춘다.
// 공유용: entries/elapsed/completed, 옛 배포판: board/elapsedTime/completedFlag.
function canonicalGame(key, g) {
  if (!g || typeof g !== 'object') return g;
  const m = String(key).match(/^(beginner|easy|medium|hard)-(\d+)$/);
  const diff = m && m[1];
  const num = m && Number(m[2]);
  const cells = cellCount(diff);
  let entries = Array.isArray(g.entries) && g.entries.length === cells ? g.entries.map(Number) : null;
  const board = Array.isArray(g.board) && g.board.length === cells ? g.board.map(Number) : null;
  if (!entries && board) {
    const legacy = LEGACY_PUZZLES && LEGACY_PUZZLES[diff] && LEGACY_PUZZLES[diff][num - 1];
    const given = legacy && legacy.puzzle;
    entries = board.map((v, i) => (given && given[i] !== '0' ? 0 : v));
  }
  if (!entries) entries = new Array(cells).fill(0);
  const elapsed = Number(g.elapsed !== undefined ? g.elapsed : g.elapsedTime) || 0;
  const completed = !!(g.completed || g.completedFlag);
  return {
    ...g,
    entries,
    board: board || entries.slice(),
    hinted: Array.isArray(g.hinted) && g.hinted.length === cells ? g.hinted.map(Boolean) : new Array(cells).fill(false),
    notes: Array.isArray(g.notes) && g.notes.length === cells ? g.notes : Array.from({ length: cells }, () => []),
    mistakes: Number(g.mistakes) || 0,
    hints: Number(g.hints) || 0,
    elapsed,
    elapsedTime: elapsed,
    completed,
    completedFlag: completed,
    showErrors: g.showErrors !== false,
  };
}

// 진행사항 전체를 양쪽 형식이 모두 읽을 수 있는 형태로 맞춘다.
// 어느 화면에서 저장했든 같은 별명 기록으로 이어지게 하는 호환 처리다.
function canonicalProgress(progress) {
  if (!progress || typeof progress !== 'object') return progress;
  const games = {};
  if (progress.games && typeof progress.games === 'object') {
    for (const [key, g] of Object.entries(progress.games)) {
      if (/^(beginner|easy|medium|hard)-\d+$/.test(key)) games[key] = canonicalGame(key, g);
    }
  }
  const byDiff = normalizeCompleted({ ...progress, games });
  // 완료 목록에는 있는데 games가 없는 문제는 완료 상태로 채워 넣는다.
  for (const diff of DIFFICULTIES) {
    for (const num of byDiff[diff]) {
      const key = diff + '-' + num;
      if (!games[key]) {
        const fromList = Array.isArray(progress.completed)
          ? progress.completed.find((c) => c && typeof c === 'object' && c.difficulty === diff && Number(c.puzzleNumber) === num)
          : null;
        games[key] = canonicalGame(key, {
          entries: new Array(cellCount(diff)).fill(0),
          elapsed: (fromList && Number(fromList.elapsedSeconds)) || (progress.bestTimes && Number(progress.bestTimes[diff])) || 0,
          mistakes: (fromList && Number(fromList.mistakes)) || 0,
          hints: (fromList && Number(fromList.hints)) || 0,
          completed: true,
        });
      } else {
        games[key].completed = true;
        games[key].completedFlag = true;
      }
    }
  }
  const completed = [];
  const bestTimes = {};
  if (progress.bestTimes && typeof progress.bestTimes === 'object') {
    for (const diff of DIFFICULTIES) {
      const t = Number(progress.bestTimes[diff]);
      if (t > 0) bestTimes[diff] = t;
    }
  }
  const mistakesByDifficulty = Object.fromEntries(DIFFICULTIES.map((d) => [d, 0]));
  let derivedMistakes = false;
  for (const diff of DIFFICULTIES) {
    for (const num of byDiff[diff]) {
      const g = games[diff + '-' + num];
      completed.push({ difficulty: diff, puzzleNumber: num, elapsedSeconds: g.elapsed || 0, mistakes: g.mistakes || 0, hints: g.hints || 0 });
      if (g.elapsed > 0 && (!bestTimes[diff] || g.elapsed < bestTimes[diff])) bestTimes[diff] = g.elapsed;
      mistakesByDifficulty[diff] += g.mistakes || 0;
      derivedMistakes = true;
    }
  }
  if (!derivedMistakes && progress.mistakesByDifficulty && typeof progress.mistakesByDifficulty === 'object') {
    for (const diff of DIFFICULTIES) {
      const m = Number(progress.mistakesByDifficulty[diff]);
      if (m > 0) mistakesByDifficulty[diff] = m;
    }
  }
  const totalMistakes = DIFFICULTIES.reduce((sum, d) => sum + mistakesByDifficulty[d], 0)
    || Number(progress.totalMistakes) || Number(progress.mistakes) || 0;
  const difficulty = DIFFICULTIES.includes(progress.difficulty) ? progress.difficulty : 'easy';
  const puzzleNumber = Number.isInteger(progress.puzzleNumber) && progress.puzzleNumber >= 1
    && progress.puzzleNumber <= DIFFICULTY_COUNTS[difficulty]
    ? progress.puzzleNumber : 1;
  const current = games[difficulty + '-' + puzzleNumber];
  const elapsedSeconds = Number(progress.elapsedSeconds !== undefined ? progress.elapsedSeconds : progress.elapsedTime)
    || (current && current.elapsed) || 0;
  return {
    ...progress,
    v: 1,
    difficulty,
    puzzleNumber,
    board: Array.isArray(progress.board) && progress.board.length === cellCount(difficulty)
      ? progress.board.map(Number)
      : (current ? current.entries.slice() : new Array(cellCount(difficulty)).fill(0)),
    mistakes: totalMistakes,
    totalMistakes,
    mistakesByDifficulty,
    elapsedSeconds,
    elapsedTime: elapsedSeconds,
    completedFlag: !!(current && current.completed),
    completed,
    completedPuzzles: completed.map((c) => c.difficulty + '-' + c.puzzleNumber),
    completedByDifficulty: byDiff,
    bestTimes,
    clearTime: bestTimes[difficulty] || 0,
    games,
    last: progress.last && DIFFICULTIES.includes(progress.last.difficulty)
      && Number.isInteger(progress.last.index)
      && progress.last.index >= 1 && progress.last.index <= DIFFICULTY_COUNTS[progress.last.difficulty]
      ? progress.last
      : { difficulty, index: puzzleNumber },
  };
}

// 완료한 문제별 클리어 시간을 뽑는다. 문제별 랭킹의 원본이다.
// games에 완료로 표시되고 경과시간이 있는 문제와, completed 목록에
// 문제별 elapsedSeconds가 적힌 문제를 쓴다.
// 완료 목록에만 있어 games가 빈 칸으로 채워진 자리표시 기록은
// 난이도 최소시간이 복사됐을 수 있어 문제별 시간으로 세지 않는다.
function puzzleRecords(progress, trustCompletedList) {
  const records = {};
  if (!progress || typeof progress !== 'object') return records;
  const canonical = canonicalProgress(progress);
  const add = (diff, num, elapsed, mistakes, hints) => {
    const n = Number(num);
    const t = Number(elapsed) || 0;
    if (!DIFFICULTIES.includes(diff) || !Number.isInteger(n) || n < 1 || n > DIFFICULTY_COUNTS[diff] || t <= 0) return;
    const key = diff + '-' + n;
    if (!records[key] || t < records[key].elapsedSeconds) {
      records[key] = {
        difficulty: diff,
        puzzleNumber: n,
        elapsedSeconds: t,
        clearTime: t,
        mistakes: Number(mistakes) || 0,
        hints: Number(hints) || 0,
      };
    }
  };
  for (const c of canonical.completed) {
    const g = canonical.games[c.difficulty + '-' + c.puzzleNumber];
    const hasEntries = g && Array.isArray(g.entries) && g.entries.some((v) => Number(v) !== 0);
    const hasBoard = g && Array.isArray(g.board) && g.board.some((v) => Number(v) !== 0);
    if (hasEntries || hasBoard) add(c.difficulty, c.puzzleNumber, c.elapsedSeconds, c.mistakes, c.hints);
  }
  // 원본 completed 목록에 문제별 시간이 직접 적힌 경우도 반영한다.
  if (Array.isArray(progress.completed)) {
    for (const c of progress.completed) {
      if (c && typeof c === 'object' && Number(c.elapsedSeconds) > 0) {
        const g = canonical.games[c.difficulty + '-' + Number(c.puzzleNumber)];
        const placeholder = g && Array.isArray(g.entries) && g.entries.every((v) => Number(v) === 0)
          && Array.isArray(g.board) && g.board.every((v) => Number(v) === 0);
        // 방금 제출된 원본의 completed 목록 시간은 문제별 시간이 맞다.
        // 저장돼 있던 기록을 다시 읽을 때는 자리표시 기록을 거른다.
        if (trustCompletedList || !placeholder) add(c.difficulty, c.puzzleNumber, c.elapsedSeconds, c.mistakes, c.hints);
      }
    }
  }
  return records;
}

// 진행사항을 저장하면서 랭킹 집계를 갱신한다.
// games 전체가 담긴 현재 형식이면 그 기록을 기준으로 다시 계산한다(잘못 섞인 기록을 지울 수 있게).
// 옛 형식이면 완료 수·최소시간·실수가 줄어들지 않게 기존 집계와 합친다.
function updateRanking(user, progress, trustCompletedList) {
  if (!progress || typeof progress !== 'object') return;
  const canonical = canonicalProgress(progress);
  const fullFormat = !!(progress.games && typeof progress.games === 'object');
  const prev = fullFormat ? {} : (user.ranking || {});

  // 문제별 클리어 시간. 전체 형식이 담긴 기록이면 그 기록 기준으로 다시 계산하고,
  // 옛 형식이면 기존 문제별 기록과 합쳐 문제마다 가장 빠른 시간을 남긴다.
  const puzzleTimes = fullFormat ? {} : { ...(prev.puzzleTimes || user.puzzleTimes || {}) };
  const adjustedOf = (r) => r.elapsedSeconds
    + (Number(r.mistakes) || 0) * MISTAKE_PENALTY_SECONDS
    + (Number(r.hints) || 0) * HINT_PENALTY_SECONDS;
  for (const [key, record] of Object.entries(puzzleRecords(progress, trustCompletedList))) {
    if (!puzzleTimes[key] || adjustedOf(record) < adjustedOf(puzzleTimes[key])) {
      puzzleTimes[key] = record;
    }
  }
  user.puzzleTimes = puzzleTimes;
  const counts = {};
  let total = 0;
  for (const diff of DIFFICULTIES) {
    const fromProgress = canonical.completedByDifficulty[diff].length;
    const fromPrev = prev.completedByDifficulty ? Number(prev.completedByDifficulty[diff]) || 0 : 0;
    counts[diff] = Math.max(fromProgress, fromPrev);
    total += counts[diff];
  }
  if (total === 0 && Number.isInteger(progress.completedCount)) total = progress.completedCount;
  if (total === 0 && Number.isInteger(prev.completedCount)) total = prev.completedCount;

  user.bestTimes = fullFormat ? {} : (user.bestTimes || {});
  for (const source of [prev.bestTimes, canonical.bestTimes]) {
    if (source && typeof source === 'object') {
      for (const diff of DIFFICULTIES) {
        const t = Number(source[diff]);
        if (t > 0 && (!user.bestTimes[diff] || t < user.bestTimes[diff])) user.bestTimes[diff] = t;
      }
    }
  }
  const diff = DIFFICULTIES.includes(canonical.difficulty) ? canonical.difficulty : '';
  if (diff && canonical.completedFlag && canonical.elapsedSeconds > 0) {
    if (!user.bestTimes[diff] || canonical.elapsedSeconds < user.bestTimes[diff]) {
      user.bestTimes[diff] = canonical.elapsedSeconds;
    }
  }

  const mistakesByDifficulty = Object.fromEntries(DIFFICULTIES.map((d) => [d, 0]));
  for (const d of DIFFICULTIES) {
    mistakesByDifficulty[d] = Math.max(
      Number(canonical.mistakesByDifficulty[d]) || 0,
      prev.mistakesByDifficulty ? Number(prev.mistakesByDifficulty[d]) || 0 : 0,
    );
  }
  const totalMistakes = Math.max(
    DIFFICULTIES.reduce((sum, d) => sum + mistakesByDifficulty[d], 0),
    Number(canonical.totalMistakes) || 0,
    Number(prev.mistakes) || 0,
  );

  const bestValues = DIFFICULTIES.map((d) => user.bestTimes[d]).filter((t) => t > 0);
  user.ranking = {
    nickname: user.nickname,
    difficulty: diff || prev.difficulty || '',
    completedCount: total,
    completedByDifficulty: counts,
    clearTime: (diff && user.bestTimes[diff]) || (bestValues.length ? Math.min(...bestValues) : 0),
    bestTimes: user.bestTimes,
    puzzleTimes,
    mistakes: totalMistakes,
    mistakesByDifficulty,
    updatedAt: Date.now(),
  };
}

// 문제 하나의 랭킹. 그 문제를 완료한 별명만 클리어 시간 빠른 순으로 보여준다.
// 저장된 집계(puzzleTimes)가 없어도 진행사항에 문제별 시간이 있으면 반영한다.
function puzzleRankingList(difficulty, puzzleNumber) {
  const key = difficulty + '-' + puzzleNumber;
  const list = [];
  for (const user of Object.values(db.users)) {
    if (!user || !user.nickname) continue;
    let record = (user.ranking && user.ranking.puzzleTimes && user.ranking.puzzleTimes[key])
      || (user.puzzleTimes && user.puzzleTimes[key]) || null;
    if (!record && user.progress) record = puzzleRecords(user.progress)[key] || null;
    if (!record || !(record.elapsedSeconds > 0)) continue;
    const counts = user.ranking && user.ranking.completedByDifficulty;
    const mistakes = Number(record.mistakes) || 0;
    const hints = Number(record.hints) || 0;
    const mistakePenaltySeconds = mistakes * MISTAKE_PENALTY_SECONDS;
    const hintPenaltySeconds = hints * HINT_PENALTY_SECONDS;
    const penaltySeconds = mistakePenaltySeconds + hintPenaltySeconds;
    list.push({
      nickname: user.nickname,
      difficulty,
      puzzleNumber,
      clearTime: record.elapsedSeconds,
      elapsedSeconds: record.elapsedSeconds,
      mistakes,
      hints,
      mistakePenaltySeconds,
      hintPenaltySeconds,
      penaltySeconds,
      adjustedTime: record.elapsedSeconds + penaltySeconds,
      completedCount: counts ? (Number(counts[difficulty]) || 0) : null,
    });
  }
  list.sort((a, b) =>
    a.adjustedTime - b.adjustedTime
    || a.mistakes - b.mistakes
    || a.clearTime - b.clearTime
    || String(a.nickname).localeCompare(String(b.nickname)));
  return list;
}

// 진행률 랭킹. difficulty가 'all'이면 전체 110문제, 난이도면 그 난이도 문제 수 기준이다.
// 정렬: 완료 수 많은 순 → 실수 적은 순 → 별명 순.
function progressRankingList(difficulty) {
  const isAll = difficulty === 'all';
  const total = isAll ? TOTAL_PUZZLES : DIFFICULTY_COUNTS[difficulty];
  const list = [];
  for (const user of Object.values(db.users)) {
    if (!user || !user.nickname || !user.ranking) continue;
    const r = user.ranking;
    const counts = r.completedByDifficulty || {};
    const completedCount = isAll
      ? (DIFFICULTIES.reduce((sum, d) => sum + (Number(counts[d]) || 0), 0) || Number(r.completedCount) || 0)
      : (Number(counts[difficulty]) || 0);
    if (completedCount <= 0) continue;
    const mistakes = isAll
      ? (Number(r.mistakes) || 0)
      : (r.mistakesByDifficulty ? Number(r.mistakesByDifficulty[difficulty]) || 0 : 0);
    list.push({
      nickname: user.nickname,
      difficulty,
      completedCount,
      total,
      percent: Math.round((completedCount / total) * 1000) / 10,
      mistakes,
    });
  }
  list.sort((a, b) =>
    b.completedCount - a.completedCount
    || a.mistakes - b.mistakes
    || String(a.nickname).localeCompare(String(b.nickname)));
  return list;
}

function rankingList(difficulty) {
  const entries = Object.values(db.users).map((u) => u.ranking).filter(Boolean);
  let list;
  if (DIFFICULTIES.includes(difficulty)) {
    list = entries
      .filter((e) => (e.completedByDifficulty && e.completedByDifficulty[difficulty] > 0)
        || (!e.completedByDifficulty && e.difficulty === difficulty && e.completedCount > 0))
      .map((e) => ({
        ...e,
        difficulty,
        completedCount: e.completedByDifficulty ? e.completedByDifficulty[difficulty] : e.completedCount,
        clearTime: (e.bestTimes && e.bestTimes[difficulty]) || 0,
        mistakes: e.mistakesByDifficulty ? (e.mistakesByDifficulty[difficulty] || 0) : e.mistakes,
      }));
  } else {
    list = entries.slice();
  }
  list.sort((a, b) =>
    b.completedCount - a.completedCount
    || (a.clearTime > 0 ? a.clearTime : Infinity) - (b.clearTime > 0 ? b.clearTime : Infinity)
    || a.mistakes - b.mistakes
    || String(a.nickname).localeCompare(String(b.nickname)));
  return list;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  const url = new URL(req.url, 'http://x');
  const pathname = url.pathname;

  if (pathname === '/health') {
    return sendJson(res, 200, { ok: true, service: 'mandu-seudoku' });
  }

  if (req.method === 'POST' && pathname === '/api/register') {
    const { nickname } = await readBody(req);
    if (!validNickname(nickname)) return sendJson(res, 400, { error: '별명은 2~12자 한글·영문·숫자만 가능해요' });
    if (db.users[nickname]) return sendJson(res, 409, { error: '이미 있는 별명이에요. 로그인해 주세요' });
    db.users[nickname] = { nickname, progress: null, ranking: null, bestTimes: {}, puzzleTimes: {}, createdAt: Date.now() };
    save();
    return sendJson(res, 201, { ok: true, nickname });
  }

  if (req.method === 'POST' && pathname === '/api/login') {
    const { nickname } = await readBody(req);
    if (!db.users[nickname]) return sendJson(res, 404, { error: '없는 별명이에요. 먼저 별명을 만들어 주세요' });
    return sendJson(res, 200, { ok: true, nickname, progress: canonicalProgress(db.users[nickname].progress) });
  }

  if (req.method === 'PUT' && pathname === '/api/progress') {
    const { nickname, progress } = await readBody(req);
    if (!db.users[nickname]) return sendJson(res, 404, { error: '없는 별명이에요' });
    db.users[nickname].progress = canonicalProgress(progress);
    updateRanking(db.users[nickname], progress, true);
    save();
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/progress') {
    const nickname = url.searchParams.get('nickname');
    if (!db.users[nickname]) return sendJson(res, 404, { error: '없는 별명이에요' });
    return sendJson(res, 200, { ok: true, nickname, progress: canonicalProgress(db.users[nickname].progress) });
  }

  if (req.method === 'GET' && pathname === '/api/ranking') {
    const difficulty = url.searchParams.get('difficulty') || '';
    const puzzleParam = url.searchParams.get('puzzleNumber') || url.searchParams.get('puzzle') || '';
    const puzzleNumber = Number(puzzleParam);
    // 진행률 랭킹: ?scope=progress&difficulty=all|beginner|easy|medium|hard
    if (url.searchParams.get('scope') === 'progress') {
      const scopeDifficulty = difficulty || 'all';
      if (scopeDifficulty !== 'all' && !DIFFICULTIES.includes(scopeDifficulty)) {
        return sendJson(res, 400, { error: '진행률 랭킹 난이도는 all|beginner|easy|medium|hard 중 하나예요' });
      }
      return sendJson(res, 200, {
        ok: true, scope: 'progress', difficulty: scopeDifficulty,
        ranking: progressRankingList(scopeDifficulty),
      });
    }
    // 문제별 랭킹: ?difficulty=easy&puzzleNumber=1
    if (DIFFICULTIES.includes(difficulty) && Number.isInteger(puzzleNumber) && puzzleNumber >= 1
      && puzzleNumber <= DIFFICULTY_COUNTS[difficulty]) {
      return sendJson(res, 200, {
        ok: true, difficulty, puzzleNumber,
        ranking: puzzleRankingList(difficulty, puzzleNumber),
      });
    }
    if (puzzleParam) return sendJson(res, 400, { error: '문제 번호는 난이도와 함께 그 난이도 문제 수 범위에서 지정해 주세요' });
    // 난이도만 지정하면 그 난이도 전체 문제의 문제별 랭킹을 함께 준다.
    // ranking(난이도별 집계)은 이전 화면 호환을 위해 그대로 둔다.
    const body = { ok: true, difficulty: difficulty || null, ranking: rankingList(difficulty) };
    if (DIFFICULTIES.includes(difficulty)) {
      body.puzzles = Array.from({ length: DIFFICULTY_COUNTS[difficulty] }, (_, i) => ({
        puzzleNumber: i + 1,
        ranking: puzzleRankingList(difficulty, i + 1),
      }));
    }
    return sendJson(res, 200, body);
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/')) {
    return serveStatic(req, res, pathname);
  }

  return sendJson(res, 404, { error: 'not found' });
});

// 시작할 때 기존 기록을 양쪽 형식이 모두 읽을 수 있는 형태로 맞추고 랭킹을 다시 집계한다.
// 기록을 지우거나 초기화하지 않는다.
try {
  let migrated = false;
  for (const user of Object.values(db.users)) {
    if (user && user.progress) {
      user.progress = canonicalProgress(user.progress);
      updateRanking(user, user.progress);
      migrated = true;
    }
  }
  if (migrated) save();
} catch (e) { console.error('progress migration failed', e && e.message); }

server.listen(PORT, () => console.log('listening', PORT));
