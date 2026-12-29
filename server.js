const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || '/data/data.json';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DIFFICULTIES = ['easy', 'medium', 'hard'];

let db = { users: {} };
try {
  const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (parsed && typeof parsed === 'object' && parsed.users) db = parsed;
} catch (e) { /* 데이터 파일이 없으면 빈 상태로 시작 */ }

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

// progress.completed(["easy-1", ...])와 completedByDifficulty({easy:[1]})를
// 난이도별 완료 번호 목록으로 정규화한다.
function normalizeCompleted(progress) {
  const byDiff = { easy: [], medium: [], hard: [] };
  const add = (diff, num) => {
    const n = Number(num);
    if (DIFFICULTIES.includes(diff) && Number.isInteger(n) && n >= 1 && n <= 20 && !byDiff[diff].includes(n)) {
      byDiff[diff].push(n);
    }
  };
  if (progress && typeof progress === 'object') {
    const cbd = progress.completedByDifficulty;
    if (cbd && typeof cbd === 'object') {
      for (const diff of DIFFICULTIES) {
        if (Array.isArray(cbd[diff])) cbd[diff].forEach((n) => add(diff, n));
      }
    }
    const completed = progress.completed || progress.completedList;
    if (Array.isArray(completed)) {
      for (const item of completed) {
        if (typeof item === 'string') {
          const m = item.match(/^(easy|medium|hard)-(\d+)$/);
          if (m) add(m[1], m[2]);
        } else if (typeof item === 'number' && DIFFICULTIES.includes(progress.difficulty)) {
          add(progress.difficulty, item);
        }
      }
    }
  }
  for (const diff of DIFFICULTIES) byDiff[diff].sort((a, b) => a - b);
  return byDiff;
}

// 진행사항을 저장하면서 랭킹 집계를 갱신한다.
// bestTimes는 완료(completedFlag) 시에만, 그리고 더 빠를 때만 갱신한다.
function updateRanking(user, progress) {
  if (!progress || typeof progress !== 'object') return;
  const byDiff = normalizeCompleted(progress);
  const counts = {};
  let total = 0;
  for (const diff of DIFFICULTIES) {
    counts[diff] = byDiff[diff].length;
    total += counts[diff];
  }
  if (total === 0 && Number.isInteger(progress.completedCount)) total = progress.completedCount;

  user.bestTimes = user.bestTimes || {};
  if (progress.bestTimes && typeof progress.bestTimes === 'object') {
    for (const diff of DIFFICULTIES) {
      const t = Number(progress.bestTimes[diff]);
      if (t > 0 && (!user.bestTimes[diff] || t < user.bestTimes[diff])) user.bestTimes[diff] = t;
    }
  }
  const diff = DIFFICULTIES.includes(progress.difficulty) ? progress.difficulty : '';
  const elapsed = Number(progress.elapsedTime || progress.clearTime) || 0;
  if (diff && (progress.completedFlag || progress.isComplete) && elapsed > 0) {
    if (!user.bestTimes[diff] || elapsed < user.bestTimes[diff]) user.bestTimes[diff] = elapsed;
  }

  const mistakesByDifficulty = { easy: 0, medium: 0, hard: 0 };
  if (progress.mistakesByDifficulty && typeof progress.mistakesByDifficulty === 'object') {
    for (const d of DIFFICULTIES) {
      const m = Number(progress.mistakesByDifficulty[d]);
      if (m >= 0) mistakesByDifficulty[d] = m;
    }
  }
  const totalMistakes = Number.isFinite(Number(progress.totalMistakes)) && progress.totalMistakes !== undefined
    ? Number(progress.totalMistakes)
    : (DIFFICULTIES.reduce((sum, d) => sum + mistakesByDifficulty[d], 0) || Number(progress.mistakes) || 0);

  const bestValues = DIFFICULTIES.map((d) => user.bestTimes[d]).filter((t) => t > 0);
  user.ranking = {
    nickname: user.nickname,
    difficulty: diff,
    completedCount: total,
    completedByDifficulty: counts,
    clearTime: (diff && user.bestTimes[diff]) || (bestValues.length ? Math.min(...bestValues) : 0),
    bestTimes: user.bestTimes,
    mistakes: totalMistakes,
    mistakesByDifficulty,
    updatedAt: Date.now(),
  };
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
    db.users[nickname] = { nickname, progress: null, ranking: null, bestTimes: {}, createdAt: Date.now() };
    save();
    return sendJson(res, 201, { ok: true, nickname });
  }

  if (req.method === 'POST' && pathname === '/api/login') {
    const { nickname } = await readBody(req);
    if (!db.users[nickname]) return sendJson(res, 404, { error: '없는 별명이에요. 먼저 별명을 만들어 주세요' });
    return sendJson(res, 200, { ok: true, nickname, progress: db.users[nickname].progress });
  }

  if (req.method === 'PUT' && pathname === '/api/progress') {
    const { nickname, progress } = await readBody(req);
    if (!db.users[nickname]) return sendJson(res, 404, { error: '없는 별명이에요' });
    db.users[nickname].progress = progress;
    updateRanking(db.users[nickname], progress);
    save();
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/progress') {
    const nickname = url.searchParams.get('nickname');
    if (!db.users[nickname]) return sendJson(res, 404, { error: '없는 별명이에요' });
    return sendJson(res, 200, { ok: true, nickname, progress: db.users[nickname].progress });
  }

  if (req.method === 'GET' && pathname === '/api/ranking') {
    const difficulty = url.searchParams.get('difficulty') || '';
    return sendJson(res, 200, { ok: true, difficulty: difficulty || null, ranking: rankingList(difficulty) });
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/')) {
    return serveStatic(req, res, pathname);
  }

  return sendJson(res, 404, { error: 'not found' });
});

server.listen(PORT, () => console.log('listening', PORT));
