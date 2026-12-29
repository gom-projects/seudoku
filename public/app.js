'use strict';

const DIFF_LABEL = { easy: '초급', medium: '중급', hard: '고급' };
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const PUZZLES = window.PUZZLES || { easy: [], medium: [], hard: [] };

const $ = (id) => document.getElementById(id);
const els = {
  nicknameInput: $('nicknameInput'), registerBtn: $('registerBtn'), loginBtn: $('loginBtn'),
  logoutBtn: $('logoutBtn'), authLoggedOut: $('authLoggedOut'), authLoggedIn: $('authLoggedIn'),
  currentNickname: $('currentNickname'), authMessage: $('authMessage'),
  puzzleSelect: $('puzzleSelect'), prevBtn: $('prevBtn'), nextBtn: $('nextBtn'),
  nextPuzzleBtn: $('nextPuzzleBtn'), resetBtn: $('resetBtn'),
  timer: $('timer'), mistakes: $('mistakes'), mistakesWrap: $('mistakesWrap'),
  completedInfo: $('completedInfo'), board: $('board'), gameMessage: $('gameMessage'),
  eraseBtn: $('eraseBtn'), memoBtn: $('memoBtn'),
  rankingBody: $('rankingBody'), rankingRefreshBtn: $('rankingRefreshBtn'),
};

let nickname = null;          // 로그인한 별명 (없으면 게스트)
let rankingDifficulty = 'easy';
let selected = -1;
let memoMode = false;
let saveTimer = null;
let tickCount = 0;

// state: 현재 난이도/문제 + 문제별 진행(games) + 완료/기록 집계
let state = freshState();

function freshState() {
  return {
    difficulty: 'easy',
    puzzleNumber: 1,
    games: {},               // "easy-1" -> {board:[81], notes:[[..]x81], mistakes, elapsedTime, completedFlag}
    completed: [],           // ["easy-1", ...]
    completedByDifficulty: { easy: [], medium: [], hard: [] },
    bestTimes: {},           // {easy: 초, ...}
    totalMistakes: 0,
    mistakesByDifficulty: { easy: 0, medium: 0, hard: 0 },
  };
}

function gameKey(diff, num) { return diff + '-' + num; }
function currentPuzzle() { return PUZZLES[state.difficulty][state.puzzleNumber - 1]; }

function newGame(diff, num) {
  const p = PUZZLES[diff][num - 1];
  return {
    board: p.puzzle.split('').map(Number),
    notes: Array.from({ length: 81 }, () => []),
    mistakes: 0,
    elapsedTime: 0,
    completedFlag: false,
  };
}

function currentGame() {
  const key = gameKey(state.difficulty, state.puzzleNumber);
  if (!state.games[key]) state.games[key] = newGame(state.difficulty, state.puzzleNumber);
  return state.games[key];
}

// ---------- 저장/불러오기 ----------
function storageKey() { return 'seudoku-progress-' + (nickname || 'guest'); }

function serialize() {
  const g = currentGame();
  return {
    difficulty: state.difficulty,
    puzzleNumber: state.puzzleNumber,
    board: g.board.slice(),
    notes: g.notes,
    mistakes: g.mistakes,
    elapsedTime: g.elapsedTime,
    completedFlag: g.completedFlag,
    games: state.games,
    completed: state.completed.slice(),
    completedByDifficulty: state.completedByDifficulty,
    bestTimes: state.bestTimes,
    totalMistakes: state.totalMistakes,
    mistakesByDifficulty: state.mistakesByDifficulty,
  };
}

function applyProgress(progress) {
  const next = freshState();
  if (progress && typeof progress === 'object') {
    if (DIFFICULTIES.includes(progress.difficulty)) next.difficulty = progress.difficulty;
    if (Number.isInteger(progress.puzzleNumber) && progress.puzzleNumber >= 1 && progress.puzzleNumber <= 20) {
      next.puzzleNumber = progress.puzzleNumber;
    }
    if (progress.games && typeof progress.games === 'object') next.games = progress.games;
    // games가 없는 옛 형식이면 현재 보드만 복원
    if (!Object.keys(next.games).length && Array.isArray(progress.board) && progress.board.length === 81) {
      next.games[gameKey(next.difficulty, next.puzzleNumber)] = {
        board: progress.board.map(Number),
        notes: Array.isArray(progress.notes) ? progress.notes : Array.from({ length: 81 }, () => []),
        mistakes: progress.mistakes || 0,
        elapsedTime: progress.elapsedTime || 0,
        completedFlag: !!progress.completedFlag,
      };
    }
    if (Array.isArray(progress.completed)) next.completed = progress.completed.filter((x) => typeof x === 'string');
    if (progress.completedByDifficulty && typeof progress.completedByDifficulty === 'object') {
      for (const d of DIFFICULTIES) {
        if (Array.isArray(progress.completedByDifficulty[d])) {
          next.completedByDifficulty[d] = progress.completedByDifficulty[d].filter((n) => Number.isInteger(n));
        }
      }
    }
    // completed와 completedByDifficulty를 서로 맞춰 둔다
    for (const item of next.completed) {
      const m = item.match(/^(easy|medium|hard)-(\d+)$/);
      if (m && !next.completedByDifficulty[m[1]].includes(Number(m[2]))) {
        next.completedByDifficulty[m[1]].push(Number(m[2]));
      }
    }
    for (const d of DIFFICULTIES) {
      for (const n of next.completedByDifficulty[d]) {
        const key = gameKey(d, n);
        if (!next.completed.includes(key)) next.completed.push(key);
      }
    }
    if (progress.bestTimes && typeof progress.bestTimes === 'object') next.bestTimes = progress.bestTimes;
    if (Number.isFinite(progress.totalMistakes)) next.totalMistakes = progress.totalMistakes;
    if (progress.mistakesByDifficulty && typeof progress.mistakesByDifficulty === 'object') {
      for (const d of DIFFICULTIES) {
        if (Number.isFinite(progress.mistakesByDifficulty[d])) next.mistakesByDifficulty[d] = progress.mistakesByDifficulty[d];
      }
    }
  }
  state = next;
  selected = -1;
}

function saveLocal() {
  try { localStorage.setItem(storageKey(), JSON.stringify(serialize())); } catch (e) { /* 저장 실패해도 게임은 계속 */ }
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(storageKey());
    applyProgress(raw ? JSON.parse(raw) : null);
  } catch (e) { applyProgress(null); }
}

async function saveServerNow() {
  if (!nickname) return;
  try {
    await fetch('/api/progress', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname, progress: serialize() }),
    });
  } catch (e) { /* 네트워크 오류 시 로컬 저장은 유지 */ }
}

function save(immediate) {
  saveLocal();
  if (!nickname) return;
  if (immediate) { saveServerNow(); return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveServerNow, 800);
}

// ---------- 화면 ----------
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return m + ':' + s;
}

function setMessage(el, text, isError) {
  el.textContent = text || '';
  el.classList.toggle('error', !!isError);
}

function renderPuzzleOptions() {
  const done = new Set(state.completedByDifficulty[state.difficulty]);
  els.puzzleSelect.innerHTML = '';
  for (let n = 1; n <= 20; n++) {
    const opt = document.createElement('option');
    opt.value = String(n);
    opt.textContent = DIFF_LABEL[state.difficulty] + ' ' + n + '번' + (done.has(n) ? ' ✓ 완료' : '');
    els.puzzleSelect.appendChild(opt);
  }
  els.puzzleSelect.value = String(state.puzzleNumber);
}

function renderBoard() {
  const puzzle = currentPuzzle();
  const game = currentGame();
  const selVal = selected >= 0 ? game.board[selected] : 0;
  const selRow = selected >= 0 ? Math.floor(selected / 9) : -1;
  const selCol = selected >= 0 ? selected % 9 : -1;
  els.board.innerHTML = '';
  for (let i = 0; i < 81; i++) {
    const row = Math.floor(i / 9);
    const col = i % 9;
    const given = puzzle.puzzle[i] !== '0';
    const value = game.board[i];
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cell';
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('aria-label', (row + 1) + '행 ' + (col + 1) + '열' + (value ? ' ' + value : ' 빈칸'));
    if (given) cell.classList.add('given');
    if (col === 2 || col === 5) cell.classList.add('box-right');
    if (row === 2 || row === 5) cell.classList.add('box-bottom');
    if (col === 8) cell.classList.add('last-col');
    if (row === 8) cell.classList.add('last-row');
    if (i === selected) cell.classList.add('selected');
    else if (selected >= 0 && (row === selRow || col === selCol
      || (Math.floor(row / 3) === Math.floor(selRow / 3) && Math.floor(col / 3) === Math.floor(selCol / 3)))) {
      cell.classList.add('peer');
    }
    if (selVal && value === selVal && i !== selected) cell.classList.add('same');
    // 초급만 틀린 숫자를 표시한다
    if (state.difficulty === 'easy' && !given && value && value !== Number(puzzle.solution[i])) {
      cell.classList.add('wrong');
    }
    if (value) {
      cell.textContent = String(value);
    } else if (game.notes[i] && game.notes[i].length) {
      const notes = document.createElement('span');
      notes.className = 'notes';
      for (let n = 1; n <= 9; n++) {
        const s = document.createElement('span');
        s.textContent = game.notes[i].includes(n) ? String(n) : '';
        notes.appendChild(s);
      }
      cell.appendChild(notes);
    }
    cell.addEventListener('click', () => { selected = i; renderBoard(); });
    els.board.appendChild(cell);
  }
}

function renderStatus() {
  const game = currentGame();
  els.timer.textContent = fmtTime(game.elapsedTime);
  els.mistakes.textContent = String(game.mistakes);
  els.mistakesWrap.style.display = state.difficulty === 'easy' ? '' : 'none';
  const doneCount = state.completedByDifficulty[state.difficulty].length;
  const best = state.bestTimes[state.difficulty];
  els.completedInfo.textContent = DIFF_LABEL[state.difficulty] + ' 완료 ' + doneCount + '/20'
    + (best ? ' · 최소 ' + fmtTime(best) : '');
}

function renderTabs() {
  document.querySelectorAll('[data-difficulty]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.difficulty === state.difficulty);
  });
  document.querySelectorAll('[data-ranking-difficulty]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rankingDifficulty === rankingDifficulty);
  });
}

function renderAll() {
  renderTabs();
  renderPuzzleOptions();
  renderBoard();
  renderStatus();
}

function renderAuth() {
  els.authLoggedOut.hidden = !!nickname;
  els.authLoggedIn.hidden = !nickname;
  if (nickname) els.currentNickname.textContent = nickname;
}

// ---------- 게임 동작 ----------
function checkComplete() {
  const puzzle = currentPuzzle();
  const game = currentGame();
  if (game.board.some((v) => !v)) return false;
  const solved = game.board.every((v, i) => v === Number(puzzle.solution[i]));
  if (!solved) {
    setMessage(els.gameMessage, '보드가 다 찼지만 아직 완성되지 않았어요.', true);
    return false;
  }
  const key = gameKey(state.difficulty, state.puzzleNumber);
  const firstClear = !state.completed.includes(key);
  game.completedFlag = true;
  if (firstClear) {
    state.completed.push(key);
    if (!state.completedByDifficulty[state.difficulty].includes(state.puzzleNumber)) {
      state.completedByDifficulty[state.difficulty].push(state.puzzleNumber);
      state.completedByDifficulty[state.difficulty].sort((a, b) => a - b);
    }
    state.totalMistakes += game.mistakes;
    state.mistakesByDifficulty[state.difficulty] += game.mistakes;
  }
  const prevBest = state.bestTimes[state.difficulty];
  if (!prevBest || game.elapsedTime < prevBest) state.bestTimes[state.difficulty] = game.elapsedTime;
  setMessage(els.gameMessage,
    '🎉 완성했어요! ' + DIFF_LABEL[state.difficulty] + ' ' + state.puzzleNumber + '번 · ' + fmtTime(game.elapsedTime)
    + (state.difficulty === 'easy' ? ' · 실수 ' + game.mistakes + '번' : ''));
  save(true);
  renderAll();
  loadRanking();
  return true;
}

function inputNumber(num) {
  if (selected < 0) { setMessage(els.gameMessage, '먼저 칸을 골라 주세요.', true); return; }
  const puzzle = currentPuzzle();
  if (puzzle.puzzle[selected] !== '0') return; // 주어진 숫자는 바꿀 수 없음
  const game = currentGame();
  if (game.completedFlag) return;
  setMessage(els.gameMessage, '');
  if (memoMode) {
    if (game.board[selected]) return;
    const notes = game.notes[selected] || (game.notes[selected] = []);
    const idx = notes.indexOf(num);
    if (idx >= 0) notes.splice(idx, 1); else { notes.push(num); notes.sort(); }
  } else {
    const prev = game.board[selected];
    game.board[selected] = num;
    game.notes[selected] = [];
    // 초급만: 틀린 숫자를 넣으면 실수로 센다 (같은 숫자를 다시 누른 경우는 제외)
    if (state.difficulty === 'easy' && prev !== num && num !== Number(puzzle.solution[selected])) {
      game.mistakes += 1;
    }
  }
  renderBoard();
  renderStatus();
  if (!memoMode && checkComplete()) return;
  save(false);
}

function erase() {
  if (selected < 0) return;
  const puzzle = currentPuzzle();
  if (puzzle.puzzle[selected] !== '0') return;
  const game = currentGame();
  if (game.completedFlag) return;
  game.board[selected] = 0;
  game.notes[selected] = [];
  setMessage(els.gameMessage, '');
  renderBoard();
  save(false);
}

function goTo(diff, num) {
  state.difficulty = diff;
  state.puzzleNumber = Math.min(20, Math.max(1, num));
  selected = -1;
  memoMode = false;
  updateMemoBtn();
  const game = currentGame();
  setMessage(els.gameMessage, game.completedFlag
    ? '이미 완료한 문제예요. 다시 풀려면 “다시 시작”을 눌러 주세요.' : '');
  renderAll();
  save(false);
}

function updateMemoBtn() {
  els.memoBtn.textContent = memoMode ? '메모 켬' : '메모 끔';
  els.memoBtn.setAttribute('aria-pressed', String(memoMode));
  els.memoBtn.classList.toggle('active-toggle', memoMode);
}

// ---------- 별명 생성/로그인 ----------
function readNicknameInput() {
  const value = els.nicknameInput.value.trim();
  if (!/^[가-힣a-zA-Z0-9]{2,12}$/.test(value)) {
    setMessage(els.authMessage, '별명은 2~12자 한글·영문·숫자만 가능해요.', true);
    return null;
  }
  return value;
}

async function api(path, options) {
  const res = await fetch(path, options);
  let data = {};
  try { data = await res.json(); } catch (e) { /* 본문 없음 */ }
  return { status: res.status, data };
}

async function register() {
  const value = readNicknameInput();
  if (!value) return;
  try {
    const { status, data } = await api('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: value }),
    });
    if (status === 201) {
      // 게스트로 풀던 진행사항을 새 별명으로 이어서 서버에 저장
      nickname = value;
      localStorage.setItem('seudoku-nickname', value);
      renderAuth();
      save(true);
      setMessage(els.authMessage, '별명을 만들었어요. 이제 진행사항이 서버에 저장돼요.');
      loadRanking();
    } else {
      setMessage(els.authMessage, data.error || '별명을 만들지 못했어요.', true);
    }
  } catch (e) {
    setMessage(els.authMessage, '서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.', true);
  }
}

async function login(value, isAuto) {
  try {
    const { status, data } = await api('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: value }),
    });
    if (status === 200) {
      nickname = value;
      localStorage.setItem('seudoku-nickname', value);
      if (data.progress) {
        applyProgress(data.progress);
        saveLocal();
      } else {
        // 서버에 진행사항이 없으면 이 기기의 진행사항을 올린다
        save(true);
      }
      renderAuth();
      renderAll();
      if (!isAuto) setMessage(els.authMessage, '로그인했어요. 서버 진행사항을 불러왔어요.');
      loadRanking();
      return true;
    }
    if (isAuto) localStorage.removeItem('seudoku-nickname');
    else setMessage(els.authMessage, data.error || '로그인하지 못했어요.', true);
    return false;
  } catch (e) {
    if (!isAuto) setMessage(els.authMessage, '서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.', true);
    return false;
  }
}

function logout() {
  save(true);
  nickname = null;
  localStorage.removeItem('seudoku-nickname');
  loadLocal(); // 게스트 진행사항으로 전환
  renderAuth();
  renderAll();
  setMessage(els.authMessage, '로그아웃했어요. 지금부터는 이 기기에만 저장돼요.');
}

// ---------- 랭킹 ----------
async function loadRanking() {
  try {
    const { data } = await api('/api/ranking?difficulty=' + rankingDifficulty);
    const list = Array.isArray(data.ranking) ? data.ranking : [];
    els.rankingBody.innerHTML = '';
    if (!list.length) {
      els.rankingBody.innerHTML = '<tr><td colspan="5">아직 완료한 사람이 없어요. 첫 완료의 주인공이 돼 보세요!</td></tr>';
      return;
    }
    list.forEach((entry, i) => {
      const tr = document.createElement('tr');
      if (nickname && entry.nickname === nickname) tr.className = 'me';
      const cells = [
        String(i + 1),
        entry.nickname,
        entry.completedCount + '개',
        entry.clearTime > 0 ? fmtTime(entry.clearTime) : '-',
        String(entry.mistakes || 0),
      ];
      cells.forEach((text) => {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      });
      els.rankingBody.appendChild(tr);
    });
  } catch (e) {
    els.rankingBody.innerHTML = '<tr><td colspan="5">랭킹을 불러오지 못했어요.</td></tr>';
  }
}

// ---------- 이벤트 ----------
document.querySelectorAll('[data-difficulty]').forEach((btn) => {
  btn.addEventListener('click', () => goTo(btn.dataset.difficulty, state.puzzleNumber));
});
document.querySelectorAll('[data-ranking-difficulty]').forEach((btn) => {
  btn.addEventListener('click', () => {
    rankingDifficulty = btn.dataset.rankingDifficulty;
    renderTabs();
    loadRanking();
  });
});
document.querySelectorAll('.pad [data-num]').forEach((btn) => {
  btn.addEventListener('click', () => inputNumber(Number(btn.dataset.num)));
});
els.puzzleSelect.addEventListener('change', () => goTo(state.difficulty, Number(els.puzzleSelect.value)));
els.prevBtn.addEventListener('click', () => goTo(state.difficulty, state.puzzleNumber - 1));
els.nextBtn.addEventListener('click', () => goTo(state.difficulty, state.puzzleNumber + 1));
els.nextPuzzleBtn.addEventListener('click', () => {
  if (state.puzzleNumber < 20) goTo(state.difficulty, state.puzzleNumber + 1);
  else setMessage(els.gameMessage, DIFF_LABEL[state.difficulty] + ' 마지막 문제예요.');
});
els.resetBtn.addEventListener('click', () => {
  state.games[gameKey(state.difficulty, state.puzzleNumber)] = newGame(state.difficulty, state.puzzleNumber);
  selected = -1;
  setMessage(els.gameMessage, '');
  renderAll();
  save(false);
});
els.eraseBtn.addEventListener('click', erase);
els.memoBtn.addEventListener('click', () => { memoMode = !memoMode; updateMemoBtn(); });
els.registerBtn.addEventListener('click', register);
els.loginBtn.addEventListener('click', () => {
  const value = readNicknameInput();
  if (value) login(value, false);
});
els.nicknameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const value = readNicknameInput();
    if (value) login(value, false);
  }
});
els.logoutBtn.addEventListener('click', logout);
els.rankingRefreshBtn.addEventListener('click', loadRanking);

document.addEventListener('keydown', (e) => {
  if (e.target === els.nicknameInput || e.target === els.puzzleSelect) return;
  if (/^[1-9]$/.test(e.key)) { inputNumber(Number(e.key)); return; }
  if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') { e.preventDefault(); erase(); return; }
  if (e.key === 'n' || e.key === 'N') { memoMode = !memoMode; updateMemoBtn(); return; }
  const moves = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 };
  if (e.key in moves) {
    e.preventDefault();
    if (selected < 0) selected = 0;
    else {
      const row = Math.floor(selected / 9);
      const col = selected % 9;
      let next = selected + moves[e.key];
      if (e.key === 'ArrowLeft' && col === 0) next = selected;
      if (e.key === 'ArrowRight' && col === 8) next = selected;
      if (next >= 0 && next < 81) selected = next;
      void row;
    }
    renderBoard();
  }
});

// 타이머: 완료 전이면 1초마다 증가, 로컬 저장은 매번, 서버 저장은 10초마다
setInterval(() => {
  const game = currentGame();
  if (game.completedFlag) return;
  game.elapsedTime += 1;
  els.timer.textContent = fmtTime(game.elapsedTime);
  saveLocal();
  tickCount += 1;
  if (nickname && tickCount % 10 === 0) saveServerNow();
}, 1000);

window.addEventListener('beforeunload', () => {
  saveLocal();
  if (nickname) {
    try {
      fetch('/api/progress', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname, progress: serialize() }),
        keepalive: true,
      });
    } catch (e) { /* 종료 중 저장 실패는 무시 (로컬 저장은 이미 됨) */ }
  }
});

// ---------- 시작 ----------
(async function init() {
  loadLocal(); // 게스트 진행사항 먼저 표시
  renderAuth();
  renderAll();
  loadRanking();
  const saved = localStorage.getItem('seudoku-nickname');
  if (saved) {
    els.nicknameInput.value = saved;
    await login(saved, true); // 재방문 자동 로그인
  }
})();
