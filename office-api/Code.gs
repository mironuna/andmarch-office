/**
 * 앤드마치 본부 사무실 · 시트 웹 API (v3.1 — 업무함 + AI 회의실 흐름 개선)
 * ───────────────────────────────────────────────────────────────
 * 이 파일은 구글 시트(앤드마치_판매내역)에 붙여서 쓰는 Apps Script입니다.
 *
 * [설치/업데이트 방법]
 * 1. 시트를 연 상태에서 메뉴 `확장 프로그램 > Apps Script` 를 엽니다.
 * 2. 편집기의 코드를 모두 지우고 이 파일 내용을 그대로 붙여넣습니다.
 * 3. 맨 위 DEFAULT_KEY 값이 웹앱에 연결된 비밀키와 같은지 확인합니다.
 *    (이 파일은 지금 쓰는 값 'andmarch' 로 맞춰 두었습니다. 다른 값으로 바꿔 쓰는 중이라면 그 값으로 고치세요.)
 *    ※ 스크립트 속성 API_KEY 가 있으면 그 값이 우선입니다.
 * 4. 오른쪽 위 `배포 > 배포 관리 > 수정` → 버전 `새 버전` 선택 → `배포`.
 *    (처음이라면 `배포 > 새 배포` → 유형 `웹 앱`, 다음 사용자로 실행: 나, 액세스 권한: 모든 사용자)
 *    → 나오는 `웹 앱 URL`(https://script.google.com/macros/s/…/exec)은 그대로이므로 웹앱 설정은 다시 넣지 않아도 됩니다.
 *
 * [읽기]
 *   GET  ?key=비밀키                     → 판매내역·재고·매입·주문탭 + 업무(tasks) 전체 JSON
 *   GET  ?key=비밀키&callback=함수이름   → 같은 내용을 JSONP 로 (fetch 가 막히는 환경용)
 * [쓰기 — 업무 탭]
 *   GET/POST  ?key=비밀키&action=addTask&team=물류·주문&title=지시내용&note=메모
 *   GET/POST  ?key=비밀키&action=toggleTask&id=t_…
 *   GET/POST  ?key=비밀키&action=deleteTask&id=t_…
 *   GET/POST  ?key=비밀키&action=meeting                              (회의 안건만 가볍게 읽기)
 *   GET/POST  ?key=비밀키&action=addOpinion&id=t_…&who=구름이&text=의견&client_id=op_…   (메모에 [who|시각|client_id] 블록을 이어 넣습니다)
 *   doPost 는 본문(JSON 또는 폼)으로 같은 파라미터를 받습니다.
 *
 * [확인용] 편집기에서 checkDeploy 함수를 한 번 실행하면 실행 로그에
 *          시트 탭별 행 수, 업무 건수, 마지막 수집 시각, 응답 크기가 찍힙니다.
 *
 * ※ 이 스크립트는 판매내역·재고·매입내역·주문 탭을 읽기만 하고 고치지 않습니다.
 *   쓰기는 `업무` 탭의 새 행 추가 / 상태 토글 / 해당 행 삭제 뿐입니다.
 * ※ 코드를 고친 뒤에는 반드시 `배포 관리 > 수정 > 새 버전`으로 다시 배포해야 반영됩니다.
 */

/* ===== 설정 ===== */

// 비밀키: 아무 문자열이나 정하세요. 웹앱 설정에 같은 값을 넣으면 됩니다.
// (지금 앤드마치 본부 웹앱에 연결된 값과 동일하게 두었습니다 — 그대로 붙여넣으면 연결 설정을 다시 하지 않아도 됩니다.)
const DEFAULT_KEY = 'andmarch';

// 시트에 붙여 만든 스크립트라면 비워 두세요. (다른 시트를 읽을 때만 시트 ID 입력)
const SPREADSHEET_ID = '';

// 같은 응답을 몇 초 동안 재사용할지 (새로고침 연타·여러 기기 접속 시 시트 읽기 절약)
const CACHE_SECONDS = 30;

// 구매자 이름·연락처를 응답에 실을지 (화면에서는 쓰지 않으므로 기본은 끔)
// true 로 바꾸면 판매내역 H열(구매자)·L열(연락처)도 함께 전달됩니다.
const INCLUDE_BUYER_INFO = false;

// 읽을 탭과 열 수
const SALES_TAB  = '판매내역';
const STOCK_TAB  = '재고';
const COST_TAB   = '매입내역';
const ORDER_TABS = ['쿠팡주문', '스마트스토어주문', '지그재그주문', '에이블리주문'];

// 대표님 지시·업무함 탭 (없으면 addTask 때 자동으로 만들고 머리글을 넣습니다)
const TASKS_TAB  = '업무';
const TASK_COLS  = 7; // A~G : id·team·title·note·status·created_at·done_at
const TASK_TEAMS = ['대표실', '물류·주문', '발주·MD', '재고관리', '매출·재무'];
const MAX_TASKS  = 1000;
const TASK_TITLE_MAX = 200;
const TASK_NOTE_MAX  = 2000;
const TASK_NOTE_OPINION_MAX = 12000; // 의견이 쌓여도 잘리지 않게
const OPINION_TEXT_MAX = 2000;
const OPINION_WHOS = ['대표님', '삐끌', '구름이', '클로드', 'GPT', '결론'];

const SALES_COLS = 12; // A~L : 날짜·채널·상품명·코드·옵션·수량·결제액·구매자·주문번호·상태·송장번호·연락처
const STOCK_COLS = 8;  // A~H : 코드·상품명·현재고·매입중·추천매입·총매입·총판매·잔여
const COST_COLS  = 7;  // A~G : 매입일·코드·수량·개당원가·총비용·단가CNY·단가KRW
const MAX_ROWS   = 5000;

/* ===== 웹 요청 ===== */

function doGet(e) {
  const p = (e && e.parameter) || {};
  const cb = String(p.callback || '');
  const out = answer_(p);

  const json = JSON.stringify(out);

  // fetch 가 막히는 환경을 위한 JSONP 보조 경로 (callback=함수이름)
  if (cb && /^[A-Za-z0-9_$.]{1,64}$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

/**
 * 웹앱이 CORS 로 막히는 곳을 위한 POST 경로.
 * 본문은 JSON({"action":"addTask", …}) 또는 폼 인코딩 둘 다 받습니다.
 * 텍스트/플레인 본문도 받으므로 브라우저에서 preflight 없이 보낼 수 있습니다.
 */
function doPost(e) {
  const p = {};
  const q = (e && e.parameter) || {};
  let k;
  for (k in q) p[k] = q[k];

  const body = (e && e.postData && e.postData.contents) || '';
  if (body) {
    let parsed = null;
    try { parsed = JSON.parse(body); } catch (err) { parsed = null; }
    if (parsed && typeof parsed === 'object') {
      for (k in parsed) p[k] = parsed[k];
    } else {
      // a=1&b=2 형태
      body.split('&').forEach(function (pair) {
        if (!pair) return;
        const i = pair.indexOf('=');
        const key = decodeURIComponent((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' '));
        const val = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
        if (key && p[key] === undefined) p[key] = val;
      });
    }
  }

  return ContentService.createTextOutput(JSON.stringify(answer_(p)))
    .setMimeType(ContentService.MimeType.JSON);
}

/** 비밀키 확인 → action 에 따라 읽기/쓰기 */
function answer_(p) {
  if (String(p.key || '').trim() !== apiKey_()) {
    return { ok: false, error: 'unauthorized', message: '비밀키가 맞지 않습니다.' };
  }
  const action = String(p.action || '').trim();
  try {
    if (!action) return buildPayload_();
    if (action === 'addTask') return actAddTask_(p);
    if (action === 'toggleTask') return actToggleTask_(p);
    if (action === 'deleteTask') return actDeleteTask_(p);
    if (action === 'meeting') return actMeeting_();
    if (action === 'addOpinion') return actAddOpinion_(p);
    return { ok: false, error: 'bad_action', message: '알 수 없는 action 입니다: ' + action };
  } catch (err) {
    return { ok: false, error: 'server_error', message: String((err && err.message) || err) };
  }
}

/* ===== 본문 만들기 ===== */

function buildPayload_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('payload');
  if (cached) {
    try { return JSON.parse(cached); } catch (err) { /* 캐시가 깨졌으면 새로 만든다 */ }
  }

  const ss = openSheet_();
  const tz = ss.getSpreadsheetTimeZone() || 'Asia/Seoul';

  const out = {
    ok: true,
    version: 3,
    generatedAt: kstNow_(),
    tz: tz,
    sheet: { id: ss.getId(), title: ss.getName(), url: ss.getUrl() },
    tabs: {},
    sales: maskBuyer_(readTab_(ss, SALES_TAB, SALES_COLS, tz)),
    stock: readTab_(ss, STOCK_TAB, STOCK_COLS, tz),
    cost: readTab_(ss, COST_TAB, COST_COLS, tz),
    orders: {},
    // 업무 탭이 없으면 null (화면은 '새 버전 배포 후 연동 가능' 안내를 보여줍니다)
    tasks: readTasks_(ss, tz),
    taskTeams: TASK_TEAMS
  };

  ss.getSheets().forEach(function (sh) { out.tabs[sh.getName()] = true; });
  ORDER_TABS.forEach(function (name) { out.orders[name] = readOrderHead_(ss, name, tz); });

  try {
    const json = JSON.stringify(out);
    if (json.length < 95 * 1024) cache.put('payload', json, CACHE_SECONDS);
  } catch (err) { /* 캐시는 덤이므로 실패해도 그냥 진행 */ }

  return out;
}

function openSheet_() {
  const ss = SPREADSHEET_ID
    ? SpreadsheetApp.openById(SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('시트를 찾을 수 없습니다. 시트에서 [확장 프로그램 > Apps Script]로 연 스크립트인지 확인하세요.');
  }
  return ss;
}

/** 판매내역의 구매자(H)·연락처(L) 열을 빼고 보낸다 (화면에서 쓰지 않는 개인정보) */
function maskBuyer_(rows) {
  if (INCLUDE_BUYER_INFO) return rows;
  for (var i = 1; i < rows.length; i++) {
    if (rows[i].length > 7) rows[i][7] = '';
    if (rows[i].length > 11) rows[i][11] = '';
  }
  return rows;
}

/** 탭 전체를 읽어 값 배열로 돌려준다. 없으면 빈 배열. */
function readTab_(ss, name, cols, tz) {
  const sh = ss.getSheetByName(name);
  if (!sh) return [];
  const lastRow = sh.getLastRow();
  if (lastRow < 1) return [];
  const rows = Math.min(lastRow, MAX_ROWS);
  const values = sh.getRange(1, 1, rows, cols).getValues();
  const out = values.map(function (row) {
    return row.map(function (v) { return cell_(v, tz); });
  });

  // 수식만 남아 있는 빈 줄은 잘라낸다 (재고 탭처럼 아래가 비어 있는 경우 응답이 가벼워짐)
  while (out.length > 1) {
    const last = out[out.length - 1];
    let empty = true;
    for (let i = 0; i < last.length; i++) {
      if (last[i] !== '' && last[i] !== null) { empty = false; break; }
    }
    if (!empty) break;
    out.pop();
  }
  return out;
}

/**
 * 주문 탭은 '마지막 수집 시각'만 필요하므로 A열만 읽는다 (응답 속도·용량 절약).
 * last     : 시트에 보이는 시각 문자열 (예: '2026-11-30 09:12')
 * lastMs   : 같은 시점의 밀리초 값 (경과 시간 계산은 이 값으로 — 시간대 영향 없음)
 */
function readOrderHead_(ss, name, tz) {
  const sh = ss.getSheetByName(name);
  if (!sh) return { exists: false, rows: 0, last: '', lastMs: 0 };
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return { exists: true, rows: 0, last: '', lastMs: 0 };

  const values = sh.getRange(1, 1, lastRow, 1).getValues();
  let maxMs = 0, maxRaw = null, count = 0;

  for (let i = 1; i < values.length; i++) {
    const v = values[i][0];
    if (v === '' || v === null || v === undefined) continue;
    count++;
    let ms = NaN;
    if (isDate_(v)) {
      ms = v.getTime();
    } else if (typeof v === 'number' && v > 20000) {
      ms = Math.round((v - 25569) * 86400000); // 시트 일련번호
    } else {
      const d = new Date(String(v).trim().replace(/-/g, '/'));
      if (!isNaN(d.getTime())) ms = d.getTime();
    }
    if (isFinite(ms) && ms > maxMs) { maxMs = ms; maxRaw = v; }
  }

  const last = isDate_(maxRaw) ? cell_(maxRaw, tz) : (maxRaw == null ? '' : String(maxRaw).trim());
  return { exists: true, rows: count, last: last, lastMs: maxMs || 0 };
}

/* ===== 업무 탭 (대표님 지시 · 업무함) ===== */

/** 업무 탭을 읽어 객체 배열로. 탭이 없으면 null (화면에서 '새 버전 배포 필요' 안내) */
function readTasks_(ss, tz) {
  const sh = ss.getSheetByName(TASKS_TAB);
  if (!sh) return null;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  const rows = Math.min(lastRow - 1, MAX_TASKS);
  const values = sh.getRange(2, 1, rows, TASK_COLS).getValues();
  const out = [];
  values.forEach(function (r) {
    const id = String(r[0] == null ? '' : r[0]).trim();
    const title = String(r[2] == null ? '' : r[2]).trim();
    if (!id && !title) return; // 완전히 빈 줄은 건너뛴다
    const status = String(r[4] == null ? '' : r[4]).trim().toLowerCase();
    out.push({
      id: id,
      team: String(r[1] == null ? '' : r[1]).trim(),
      title: title,
      note: r[3] == null ? '' : String(r[3]),
      status: status === 'done' ? 'done' : 'open',
      created_at: cell_(r[5], tz),
      done_at: cell_(r[6], tz)
    });
  });
  return out;
}

/** 업무 탭이 없으면 머리글과 함께 만든다 (다른 탭은 건드리지 않음) */
function ensureTasksTab_(ss) {
  let sh = ss.getSheetByName(TASKS_TAB);
  if (!sh) {
    sh = ss.insertSheet(TASKS_TAB);
  }
  if (sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, TASK_COLS).setValues([TASK_HEADERS_()]);
    try { sh.setFrozenRows(1); } catch (err) { /* 레이아웃은 없어도 동작에 지장 없음 */ }
  }
  return sh;
}

function TASK_HEADERS_() {
  return ['id', 'team', 'title', 'note', 'status', 'created_at', 'done_at'];
}

/** id 로 행 번호(1부터)를 찾는다. 없으면 0. */
function findTaskRow_(sh, id) {
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return 0;
  const ids = sh.getRange(2, 1, Math.min(lastRow - 1, MAX_TASKS), 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0] == null ? '' : ids[i][0]).trim() === id) return i + 2;
  }
  return 0;
}

function normTeam_(v) {
  const t = String(v == null ? '' : v).trim().slice(0, 20);
  if (!t) return TASK_TEAMS[0]; // 기본: 대표실
  for (let i = 0; i < TASK_TEAMS.length; i++) {
    if (TASK_TEAMS[i] === t) return t;
  }
  return '기타';
}

function newTaskId_() {
  const stamp = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd-HHmmss');
  const salt = Math.random().toString(36).slice(2, 5);
  return 't_' + stamp + '-' + salt;
}

function bustCache_() {
  try { CacheService.getScriptCache().remove('payload'); } catch (err) { /* 캐시 없음 */ }
}

/** 회의 안건만 읽기 — 전체 판매·재고 payload를 다시 받지 않고 30초마다 확인할 수 있다. */
function actMeeting_() {
  const ss = openSheet_();
  const tz = ss.getSpreadsheetTimeZone() || 'Asia/Seoul';
  const tasks = readTasks_(ss, tz) || [];
  return {
    ok: true, action: 'meeting', version: 3.1, generatedAt: kstNow_(),
    tasks: tasks.filter(function (t) { return String(t.title || '').indexOf('[회의:') === 0; })
  };
}
function cleanClientId_(v) {
  return String(v == null ? '' : v).trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
}
function findTaskByClientId_(sh, clientId) {
  if (!clientId || sh.getLastRow() < 2) return 0;
  const notes = sh.getRange(2, 4, sh.getLastRow() - 1, 1).getValues();
  const needle = '|' + clientId + ']';
  for (let i = 0; i < notes.length; i++) {
    if (String(notes[i][0] || '').indexOf(needle) >= 0) return i + 2;
  }
  return 0;
}

/** 새 지시 추가 */
function actAddTask_(p) {
  const title = String(p.title == null ? '' : p.title).trim();
  if (!title) {
    return { ok: false, error: 'invalid_input', message: '지시 내용(title)을 입력해 주세요.' };
  }
  if (title.length > TASK_TITLE_MAX) {
    return { ok: false, error: 'invalid_input', message: '지시 내용은 ' + TASK_TITLE_MAX + '자까지 넣을 수 있어요.' };
  }
  const team = normTeam_(p.team);
  let note = String(p.note == null ? '' : p.note).trim();
  if (note.length > TASK_NOTE_MAX) {
    return { ok: false, error: 'too_long', message: '메모는 ' + TASK_NOTE_MAX + '자까지 넣을 수 있어요.' };
  }
  const clientId = cleanClientId_(p.client_id);
  const id = newTaskId_();
  const now = kstNow_();
  if (clientId && title.indexOf('[회의:') === 0 && note.indexOf('[대표님]') === 0) {
    note = note.replace('[대표님]', '[대표님|' + now + '|' + clientId + ']');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = openSheet_();
    const sh = ensureTasksTab_(ss);
    const dupRow = findTaskByClientId_(sh, clientId);
    if (dupRow) {
      const tasks = readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul');
      const existing = tasks.filter(function (t) { return String(t.note || '').indexOf('|' + clientId + ']') >= 0; })[0];
      return { ok: true, action: 'addTask', duplicate: true, task: existing, tasks: tasks };
    }
    sh.appendRow([id, team, title, note, 'open', now, '']);
    bustCache_();
    return {
      ok: true, action: 'addTask',
      task: { id: id, team: team, title: title, note: note, status: 'open', created_at: now, done_at: '' },
      tasks: readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul')
    };
  } finally {
    try { lock.releaseLock(); } catch (err) { /* 무시 */ }
  }
}

/** 진행 중 ↔ 완료 토글 (done_at 기록/비움) */
function actToggleTask_(p) {
  const id = String(p.id == null ? '' : p.id).trim();
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = openSheet_();
    const sh = ss.getSheetByName(TASKS_TAB);
    if (!sh) return { ok: false, error: 'no_tasks_tab', message: '시트에 `업무` 탭이 없습니다. 새 버전 Code.gs를 배포해 주세요.' };
    const row = findTaskRow_(sh, id);
    if (!row) {
      return { ok: false, error: 'not_found', message: '해당 지시를 찾지 못했습니다. 이미 삭제됐을 수 있어요.', tasks: readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul') };
    }
    const cur = String(sh.getRange(row, 5).getValue() || '').trim().toLowerCase();
    const made = sh.getRange(row, 6).getValue();
    const done = cur !== 'done';
    const now = kstNow_();
    sh.getRange(row, 5, 1, 3).setValues([[done ? 'done' : 'open', made === '' ? now : made, done ? now : '']]);
    bustCache_();
    return {
      ok: true, action: 'toggleTask',
      task: {
        id: id, team: String(sh.getRange(row, 2).getValue() || '').trim(),
        title: String(sh.getRange(row, 3).getValue() || '').trim(),
        note: String(sh.getRange(row, 4).getValue() || ''),
        status: done ? 'done' : 'open',
        created_at: cell_(made, 'Asia/Seoul'), done_at: done ? now : ''
      },
      tasks: readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul')
    };
  } finally {
    try { lock.releaseLock(); } catch (err) { /* 무시 */ }
  }
}

/** 지시 삭제 (해당 행만 삭제) */
/** 안건·지시 메모에 `[참여자] 의견` 블록을 이어 넣는다 (AI 회의실 말풍선) */
function actAddOpinion_(p) {
  const id = String(p.id == null ? '' : p.id).trim();
  const who = String(p.who == null ? '' : p.who).trim();
  const text = String(p.text == null ? p.note : p.text).trim();
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };
  if (OPINION_WHOS.indexOf(who) < 0) {
    return { ok: false, error: 'invalid_input', message: 'who 는 ' + OPINION_WHOS.join('·') + ' 중 하나여야 합니다.' };
  }
  if (!text) return { ok: false, error: 'invalid_input', message: '의견(text)을 입력해 주세요.' };
  if (text.length > OPINION_TEXT_MAX) {
    return { ok: false, error: 'too_long', message: '의견은 ' + OPINION_TEXT_MAX + '자까지 넣을 수 있어요.' };
  }
  const clientId = cleanClientId_(p.client_id);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = openSheet_();
    const sh = ss.getSheetByName(TASKS_TAB);
    if (!sh) return { ok: false, error: 'no_tasks_tab', message: '시트에 `업무` 탭이 없습니다. 새 버전 Code.gs를 배포해 주세요.' };
    const row = findTaskRow_(sh, id);
    if (!row) return { ok: false, error: 'not_found', message: '해당 안건을 찾지 못했어요. 삭제됐을 수 있습니다.' };

    const before = String(sh.getRange(row, 4).getValue() || '').trim();
    if (clientId && before.indexOf('|' + clientId + ']') >= 0) {
      return { ok: true, action: 'addOpinion', duplicate: true, tasks: readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul') };
    }
    const stamp = kstNow_();
    const header = clientId ? '[' + who + '|' + stamp + '|' + clientId + ']' : '[' + who + '|' + stamp + ']';
    const block = header + ' ' + text.replace(/\r\n/g, '\n');
    let note = before ? before + '\n' + block : block;
    if (note.length > TASK_NOTE_OPINION_MAX) {
      return { ok: false, error: 'too_long', message: '메모가 ' + TASK_NOTE_OPINION_MAX + '자를 넘어요. 앞 의견을 정리한 뒤 다시 시도해 주세요.' };
    }
    sh.getRange(row, 4).setValue(note);
    bustCache_();
    return {
      ok: true, action: 'addOpinion',
      task: {
        id: id, team: String(sh.getRange(row, 2).getValue() || '').trim(),
        title: String(sh.getRange(row, 3).getValue() || '').trim(),
        note: note,
        status: String(sh.getRange(row, 5).getValue() || '').trim().toLowerCase() === 'done' ? 'done' : 'open',
        created_at: cell_(sh.getRange(row, 6).getValue(), 'Asia/Seoul'),
        done_at: cell_(sh.getRange(row, 7).getValue(), 'Asia/Seoul')
      },
      tasks: readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul')
    };
  } finally {
    try { lock.releaseLock(); } catch (err) { /* 무시 */ }
  }
}

function actDeleteTask_(p) {
  const id = String(p.id == null ? '' : p.id).trim();
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = openSheet_();
    const sh = ss.getSheetByName(TASKS_TAB);
    if (!sh) return { ok: false, error: 'no_tasks_tab', message: '시트에 `업무` 탭이 없습니다. 새 버전 Code.gs를 배포해 주세요.' };
    const row = findTaskRow_(sh, id);
    if (!row) {
      return { ok: false, error: 'not_found', message: '해당 지시를 찾지 못했습니다. 이미 삭제됐을 수 있어요.', tasks: readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul') };
    }
    sh.deleteRow(row);
    bustCache_();
    return { ok: true, action: 'deleteTask', deleted: id, tasks: readTasks_(ss, ss.getSpreadsheetTimeZone() || 'Asia/Seoul') };
  } finally {
    try { lock.releaseLock(); } catch (err) { /* 무시 */ }
  }
}

/* ===== 값 정리 ===== */

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

/**
 * 셀 값을 JSON으로 보내기 좋은 형태로 바꾼다.
 * - 날짜/시간은 시트에 보이는 시간대 기준 문자열로 (자정이면 날짜만)
 * - 숫자는 소수 둘째 자리까지, 그 외는 문자열
 */
function cell_(v, tz) {
  if (v === null || v === undefined) return '';
  if (isDate_(v)) {
    if (isNaN(v.getTime())) return '';
    const hms = Utilities.formatDate(v, tz, 'HH:mm:ss');
    if (hms === '00:00:00') return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
  }
  if (typeof v === 'number') {
    if (!isFinite(v)) return '';
    return Math.round(v * 100) / 100;
  }
  if (typeof v === 'string') return v;
  return String(v);
}

function apiKey_() {
  const saved = PropertiesService.getScriptProperties().getProperty('API_KEY');
  return String(saved || DEFAULT_KEY || '').trim();
}

function kstNow_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
}

/* ===== 도우미 (편집기에서 직접 실행) ===== */

/** 실행 로그로 시트 연결 상태를 확인합니다. */
function checkDeploy() {
  const out = buildPayload_();
  const size = Math.round(JSON.stringify(out).length / 1024);
  Logger.log('시트: %s (%s)', out.sheet.title, out.sheet.id);
  Logger.log('판매내역 %s행 · 재고 %s행 · 매입 %s행', out.sales.length, out.stock.length, out.cost.length);
  Logger.log('업무 탭: %s · 지시 %s건', out.tasks === null ? '없음' : '있음', out.tasks === null ? '-' : out.tasks.length);
  ORDER_TABS.forEach(function (k) {
    const o = out.orders[k];
    Logger.log('%s: %s행, 마지막 수집 %s', k, o.rows, o.last || '-');
  });
  Logger.log('응답 크기: 약 %s KB · 비밀키 %s · 버전 %s', size, apiKey_() ? '설정됨' : '없음', out.version);
}

/** 비밀키를 바꾸고 싶을 때: setApiKey('새-비밀키') 를 실행하면 스크립트 속성에 저장됩니다. */
function setApiKey(newKey) {
  const k = String(newKey || '').trim();
  if (!k) { Logger.log('사용법: setApiKey("새-비밀키")'); return; }
  PropertiesService.getScriptProperties().setProperty('API_KEY', k);
  Logger.log('비밀키를 저장했습니다. 웹앱에 같은 값을 넣어 주세요.');
}
