/**
 * 앤드마치 본부 사무실 · 시트 웹 API (v6 — 데이터 구조 개선 + AI 작업실 + 결론 승인 버튼)
 * ───────────────────────────────────────────────────────────────
 * 이 파일은 구글 시트(앤드마치_판매내역)에 붙여서 쓰는 Apps Script입니다.
 * 자세한 설치·배포·롤백 순서는 같은 폴더의 DEPLOY.md 를 보세요.
 *
 * [v4 에서 바뀐 것]
 *  1. 비밀키를 코드에 적지 않습니다. 스크립트 속성 API_KEY(관리 키)·READ_KEY(AI용 키)만 씁니다.
 *     → 편집기에서 setApiKey('새키'), setReadKey('AI용키') 를 한 번씩 실행하세요.
 *  2. 응답을 view 로 나눴습니다. (view=summary|tasks|meeting|stock_exceptions|holds|ledger|dashboard|weekly|sync|checkorder|po)
 *     기본 응답에서 주문번호·송장번호·구매자·연락처를 뺍니다.
 *     view 가 없는 예전 전체 응답은 스크립트 속성 LEGACY_FULL=off 로 끌 수 있습니다(화면 전환 뒤 끄기).
 *  3. 쓰기는 POST + who(작성자) 로 받고, 모든 쓰기를 `변경이력` 탭에 남깁니다.
 *     예전 GET 쓰기는 스크립트 속성 ALLOW_GET_WRITE=off 로 끌 수 있습니다(전환 기간 동안 켜 둠).
 *  4. 새 탭 6개(SKU원본·채널코드매핑·수집큐·재고원장·동기화로그·변경이력)를 씁니다. setupTabs() 를 한 번 실행하세요.
 *  5. 주문 수집 검증(intakeOrders): 채널+주문번호+상품주문번호(주문상품 단위) 고유키, 코드·옵션·결제액·상태 검증.
 *     통과 → 수집큐 '기재대기', 실패 → 수집큐 '보류'. 판매내역에서 확인되면 '기재됨'.
 *     ※ 판매내역에는 쓰지 않습니다(2026-12-10 결정: 판매 등록은 대표님이 통합웹앱에서 직접).
 *  6. 업무 중복 방지(upsertTask / scanStock): 같은 키(예: stock:AM-059WH)의 열린 업무는 새로 만들지 않고 갱신합니다.
 *  7. 재고 원장: setupTabs 때 재고 탭 현재고를 '기초재고'(opening balance)로 남기고, 그 뒤 판매·매입·취소·반품·실사조정을
 *     이벤트로 재구성해 재고 탭 숫자와의 차이를 설명합니다.
 *  8. 관리 키는 URL 에 싣지 않습니다. 화면·발주서는 POST 본문으로 키를 보냅니다.
 *     관리 키의 GET 요청은 ALLOW_ADMIN_GET=off 로 막을 수 있습니다(화면 전환 확인 뒤 끄기).
 *
 * ※ 이 스크립트는 판매내역·재고·매입내역·주문 탭을 읽기만 하고 고치지 않습니다.
 *   쓰기는 업무·새 탭 6개에만 합니다.
 *
 * [v5 에서 추가된 것]
 *  1. 새 탭 `AI작업`(id·title·prompt·assignees·collaborate·status·progress·stage·briefing·summary·created_at·done_at).
 *     탭이 없으면 첫 쓰기(addAiTask) 때 만들고, 읽기는 탭이 없으면 [].
 *  2. view=ai_tasks → {ok, version, view, generatedAt, count, items}. view=dashboard 응답에 aiTasks 포함.
 *  3. action addAiTask·updateAiTask(AI 키도 가능) · deleteAiTask(관리 키만).
 *
 * [v6 에서 추가된 것]
 *  1. 새 탭 `결재`(시각·안건id·결정키·결정할 일·선택·작성자·안건). 첫 승인 때 만들어지고, 누를 때마다 한 줄씩 쌓인다(마지막 줄이 유효).
 *  2. 회의 안건(tasks·meeting·dashboard)에 decisions·pastDecisions 가 붙는다. 마지막 [결론] 블록에서 읽는다.
 *     decisions: [{key, n, text, detail, whole, choice:'approve'|'reject'|'', at}]
 *  3. action setDecision { id, decision, choice } — 관리 키(화면)만. AI용 키는 forbidden.
 */

/* ===== 설정 ===== */

// 시트에 붙여 만든 스크립트라면 비워 두세요. (다른 시트를 읽을 때만 시트 ID 입력)
const SPREADSHEET_ID = '';

const API_VERSION = 6;

// 같은 응답을 몇 초 동안 재사용할지 (view 별로 캐시)
const CACHE_SECONDS = 60;

// 읽을 탭과 열 수
const SALES_TAB  = '판매내역';
const STOCK_TAB  = '재고';
const COST_TAB   = '매입내역';
const ORDER_TABS = ['쿠팡주문', '스마트스토어주문', '지그재그주문', '에이블리주문'];
const ORDER_TAB_CH = { '쿠팡주문': '쿠팡', '스마트스토어주문': '스마트스토어', '지그재그주문': '지그재그', '에이블리주문': '에이블리' };

const SALES_COLS = 12; // A~L : 날짜·채널·상품명·코드·옵션·수량·결제액·구매자·주문번호·상태·송장번호·연락처
const STOCK_COLS = 8;  // A~H : 코드·상품명·현재고·매입중·추천매입·총매입·총판매·잔여
const COST_COLS  = 7;  // A~G : 매입일·코드·수량·개당원가·총비용·단가CNY·단가KRW
const MAX_ROWS   = 5000;

// 업무 탭 (H열 key 는 v4 에서 추가 — 중복 방지용)
const TASKS_TAB  = '업무';
const TASK_COLS  = 8; // A~H : id·team·title·note·status·created_at·done_at·key
const TASK_TEAMS = ['대표실', '물류·주문', '발주·MD', '재고관리', '매출·재무'];
const MAX_TASKS  = 1000;
const TASK_TITLE_MAX = 200;
const TASK_NOTE_MAX  = 2000;
const TASK_NOTE_OPINION_MAX = 12000; // 의견이 쌓여도 잘리지 않게 (v3.1 값 유지)
const OPINION_TEXT_MAX = 2000;
const OPINION_WHOS = ['대표님', '삐끌', '구름이', '클로드', 'GPT', '버드', '결론'];
// 쓰기 요청의 who(작성자)로 받을 수 있는 이름
const WRITERS = ['대표님', '삐끌', '클로드', 'GPT', '뮤즈', '구름이', '버드', '주문관리', '아침보고', '비서실장', '화면'];

// AI 작업실 탭 (v5)
const AI_TASKS_TAB = 'AI작업';
const AI_TASK_COLS = 12; // A~L : id·title·prompt·assignees·collaborate·status·progress·stage·briefing·summary·created_at·done_at
const AI_TASK_HEADERS = ['id', 'title', 'prompt', 'assignees', 'collaborate', 'status', 'progress', 'stage', 'briefing', 'summary', 'created_at', 'done_at'];
const AI_TASK_ASSIGNEES = ['claude', 'gemini', 'chatgpt'];
const AI_TASK_STATUSES = ['pending', 'doing', 'done'];
const AI_TASK_TITLE_MAX = 200;
const AI_TASK_PROMPT_MAX = 4000;
const AI_TASK_STAGE_MAX = 200;
const AI_TASK_BRIEFING_MAX = 4000;
const AI_TASK_SUMMARY_MAX = 20000;
const MAX_AI_TASKS = 1000;

// v6: 회의 결론의 '결정할 일' 승인 기록
const DECISION_TAB = '결재';
const DECISION_HEADERS = ['시각', '안건id', '결정키', '결정할 일', '선택', '작성자', '안건'];
const DECISION_LABELS = { approve: '승인', reject: '승인 안 함', clear: '취소' };
const MAX_DECISION_ROWS = 2000;
const MAX_DECISION_ITEMS = 10;

// 새 탭
const SKU_TAB  = 'SKU원본';
const MAP_TAB  = '채널코드매핑';
const HOLD_TAB = '수집큐';
const LEDGER_TAB = '재고원장';
const SYNC_TAB = '동기화로그';
const AUDIT_TAB = '변경이력';
const NEW_TABS = {};
NEW_TABS[SKU_TAB]    = ['sku', '대표sku', '상품명', '옵션명', '상태', '메모'];
NEW_TABS[MAP_TAB]    = ['채널', '채널코드', '옵션문구', 'sku', '시작일', '종료일', '작성자', '사유'];
NEW_TABS[HOLD_TAB]   = ['id', '받은시각', '채널', '주문번호', '상품주문번호', '원본코드', '옵션', '상품명', '수량', '결제액', '원본상태', '표준상태', 'sku', '상태', '사유', '제안sku', '처리자', '처리시각', '주문일', '키'];
// 수집큐 상태: 기재대기(검증 통과, 판매내역 기재 전) · 보류(검증 실패) · 기재됨(판매내역에서 확인) · 무시
const QUEUE_STATES = ['기재대기', '보류', '기재됨', '무시'];
NEW_TABS[LEDGER_TAB] = ['이벤트ID', '일시', 'sku', '유형', '수량', '출처', '작성자', '메모'];
NEW_TABS[SYNC_TAB]   = ['채널', '실행시각', '읽은건수', '신규', '중복', '보류', '실패', '작성자', '메시지'];
NEW_TABS[AUDIT_TAB]  = ['시각', '작성자', '동작', '대상', '이전값', '새값'];

// 표준 주문상태 8개
const STD_STATUS = ['결제완료', '배송준비', '배송중', '배송완료', '구매확정', '취소', '반품', '중복취소'];
// 재고를 되돌리는 상태
const STATUS_RESTOCK = { '취소': 1, '반품': 1, '중복취소': 1 };

// 옵션 문구 → 색상 접미 (SKU 제안에만 씀)
const COLOR_SUFFIX = [
  ['화이트', 'WH'], ['아이보리', 'IV'], ['크림', 'CR'], ['블랙', 'BK'], ['그레이', 'GY'], ['회색', 'GY'],
  ['멜란지', 'ML'], ['네이비', 'NV'], ['핑크', 'PK'], ['브라운', 'BR'], ['베이지', 'BE'], ['그린', 'GR'],
  ['민트', 'MT'], ['블루', 'BL'], ['소라', 'SK'], ['스카이', 'SK'], ['옐로우', 'YE'], ['레드', 'RD'],
  ['퍼플', 'PP'], ['라벤더', 'LV'], ['차콜', 'CH'], ['실버', 'SV'], ['오트밀', 'OM'], ['카키', 'KH'],
  ['라이트그레이', 'LG'], ['연그레이', 'LG'], ['다크그레이', 'DG'], ['진그레이', 'DG'], ['오프화이트', 'OW']
].sort(function (a, b) { return b[0].length - a[0].length; }); // 긴 이름 먼저 (라이트그레이 ≠ 그레이)

/* ===== 스위치·키 (스크립트 속성) ===== */

function prop_(name) {
  try { return PropertiesService.getScriptProperties().getProperty(name); } catch (err) { return null; }
}
function switchOn_(name, dflt) {
  const v = prop_(name);
  if (v === null || v === undefined || v === '') return dflt;
  return !/^(off|false|0|no)$/i.test(String(v).trim());
}

/** 키 → 역할. admin = 관리 키(화면), reader = AI용 키. 키가 설정돼 있지 않으면 아무도 통과하지 못합니다. */
function roleOf_(key) {
  const k = String(key == null ? '' : key).trim();
  if (!k) return '';
  const admin = String(prop_('API_KEY') || '').trim();
  const reader = String(prop_('READ_KEY') || '').trim();
  if (admin && k === admin) return 'admin';
  if (reader && k === reader) return 'reader';
  return '';
}

// reader(AI) 가 할 수 있는 쓰기
const READER_ACTIONS = { addOpinion: 1, addTask: 1, upsertTask: 1, intakeOrders: 1, scanStock: 1, reconcileQueue: 1, addAiTask: 1, updateAiTask: 1 };

/* ===== 웹 요청 ===== */

function doGet(e) {
  const p = copyParams_((e && e.parameter) || {});
  const cb = String(p.callback || '');
  const out = answer_(p, 'GET');
  const json = JSON.stringify(out);
  if (cb && /^[A-Za-z0-9_$.]{1,64}$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

/** POST: 본문은 JSON 또는 폼 인코딩. text/plain 본문도 받아 preflight 없이 보낼 수 있습니다. */
function doPost(e) {
  const p = copyParams_((e && e.parameter) || {});
  const body = (e && e.postData && e.postData.contents) || '';
  if (body) {
    let parsed = null;
    try { parsed = JSON.parse(body); } catch (err) { parsed = null; }
    if (parsed && typeof parsed === 'object') {
      Object.keys(parsed).forEach(function (k) { p[k] = parsed[k]; });
    } else {
      body.split('&').forEach(function (pair) {
        if (!pair) return;
        const i = pair.indexOf('=');
        const key = decodeURIComponent((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, ' '));
        const val = i < 0 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
        if (key && p[key] === undefined) p[key] = val;
      });
    }
  }
  return ContentService.createTextOutput(JSON.stringify(answer_(p, 'POST')))
    .setMimeType(ContentService.MimeType.JSON);
}

function copyParams_(q) { const p = {}; Object.keys(q).forEach(function (k) { p[k] = q[k]; }); return p; }

const WRITE_ACTIONS = {
  addTask: actAddTask_, toggleTask: actToggleTask_, deleteTask: actDeleteTask_, addOpinion: actAddOpinion_,
  upsertTask: actUpsertTask_, scanStock: actScanStock_, intakeOrders: actIntakeOrders_,
  resolveHold: actResolveHold_, addMapping: actAddMapping_, addAdjust: actAddAdjust_, rebuildLedger: actRebuildLedger_,
  reconcileQueue: actReconcileQueue_, addAiTask: actAddAiTask_, updateAiTask: actUpdateAiTask_, deleteAiTask: actDeleteAiTask_,
  setDecision: actSetDecision_ // 관리 키만 (READER_ACTIONS 에 넣지 않는다)
};
// 예전 화면·프롬프트가 쓰던 GET 쓰기 (전환 기간에만 허용)
const LEGACY_GET_WRITES = { addTask: 1, toggleTask: 1, deleteTask: 1, addOpinion: 1 };

/** 비밀키 확인 → action/view 에 따라 읽기/쓰기 */
function answer_(p, method) {
  const role = roleOf_(p.key);
  if (!role) {
    const none = !String(prop_('API_KEY') || '').trim();
    return { ok: false, error: 'unauthorized',
      message: none ? '스크립트 속성 API_KEY 가 없습니다. 편집기에서 setApiKey("새키")를 실행하세요.' : '비밀키가 맞지 않습니다.' };
  }
  const action = String(p.action || '').trim();
  if (role === 'admin' && method !== 'POST' && !switchOn_('ALLOW_ADMIN_GET', true)) {
    return { ok: false, error: 'post_required', message: '관리 키는 URL(GET)로 보낼 수 없습니다. POST 본문에 넣어 주세요.' };
  }
  try {
    // v3.1 호환: action=meeting 은 읽기 (회의 안건 전체, 완료 포함)
    if (action === 'meeting') {
      const m = viewMeeting_({ done: p.done == null ? '1' : p.done });
      m.action = 'meeting'; m.tasks = m.items;
      return m;
    }
    if (action) {
      const fn = WRITE_ACTIONS[action];
      if (!fn) return { ok: false, error: 'bad_action', message: '알 수 없는 action 입니다: ' + action };
      if (role !== 'admin' && !READER_ACTIONS[action]) {
        return { ok: false, error: 'forbidden', message: 'AI용 키로는 ' + action + ' 을 할 수 없습니다.' };
      }
      if (method !== 'POST') {
        if (!(LEGACY_GET_WRITES[action] && switchOn_('ALLOW_GET_WRITE', true))) {
          return { ok: false, error: 'post_required', message: '쓰기는 POST 로 보내 주세요: ' + action };
        }
      }
      let who = String(p.who == null ? '' : p.who).trim();
      if (!who && method !== 'POST') who = action === 'addOpinion' ? '' : '화면'; // 예전 GET 쓰기 호환
      if (action !== 'addOpinion' && WRITERS.indexOf(who) < 0) {
        return { ok: false, error: 'invalid_input', message: 'who(작성자)는 ' + WRITERS.join('·') + ' 중 하나여야 합니다.' };
      }
      p.__who = who || String(p.who || '');
      return fn(p);
    }
    const view = String(p.view || '').trim();
    if (!view) {
      if (switchOn_('LEGACY_FULL', true) && role === 'admin') return buildLegacy_();
      return viewSummary_();
    }
    return readView_(view, p, role);
  } catch (err) {
    return { ok: false, error: 'server_error', message: String((err && err.message) || err) };
  }
}

const VIEWS = {
  summary: function () { return viewSummary_(); },
  tasks: function (p) { return viewTasks_(p); },
  meeting: function (p) { return viewMeeting_(p); },
  stock_exceptions: function () { return viewStockExceptions_(); },
  holds: function (p) { return viewHolds_(p); },
  ledger: function (p) { return viewLedger_(p); },
  dashboard: function () { return viewDashboard_(); },
  weekly: function () { return viewWeekly_(); },
  sync: function () { return viewSync_(); },
  checkorder: function (p) { return viewCheckOrder_(p); },
  po: function () { return viewPo_(); },
  ai_tasks: function () { return viewAiTasks_(); }
};

function readView_(view, p, role) {
  const fn = VIEWS[view];
  if (!fn) return { ok: false, error: 'bad_view', message: '알 수 없는 view 입니다: ' + view + ' (가능: ' + Object.keys(VIEWS).join(', ') + ')' };
  // 캐시: 인자 없는 view 만
  const cacheable = ['summary', 'dashboard', 'weekly', 'stock_exceptions', 'sync', 'po'].indexOf(view) >= 0;
  const ck = 'v4:' + view;
  if (cacheable) {
    const hit = cacheGet_(ck);
    if (hit) return hit;
  }
  const out = fn(p, role);
  if (cacheable && out && out.ok) cachePut_(ck, out);
  return out;
}

function cacheGet_(k) {
  try { const c = CacheService.getScriptCache().get(k); return c ? JSON.parse(c) : null; } catch (err) { return null; }
}
function cachePut_(k, obj) {
  try { const j = JSON.stringify(obj); if (j.length < 95 * 1024) CacheService.getScriptCache().put(k, j, CACHE_SECONDS); } catch (err) { /* 덤 */ }
}
function bustCache_() {
  try {
    CacheService.getScriptCache().removeAll(['payload', 'v4:summary', 'v4:dashboard', 'v4:weekly', 'v4:stock_exceptions', 'v4:sync', 'v4:po', 'v4:ai_tasks']);
  } catch (err) { /* 캐시 없음 */ }
}

/* ===== 공통 읽기 ===== */

// 시트 시간대 (이 시트는 America/Los_Angeles 로 설정돼 있음). 날짜 셀을 다시 문자열로 바꿀 때 씀
let TZ_ = 'Asia/Seoul';

function openSheet_() {
  const ss = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('시트를 찾을 수 없습니다. 시트에서 [확장 프로그램 > Apps Script]로 연 스크립트인지 확인하세요.');
  try { TZ_ = ss.getSpreadsheetTimeZone() || TZ_; } catch (err) { /* 그대로 */ }
  return ss;
}
function tzOf_(ss) { return (ss && ss.getSpreadsheetTimeZone && ss.getSpreadsheetTimeZone()) || 'Asia/Seoul'; }

/** 탭 전체를 값 배열로. 없으면 []. 아래쪽 빈 줄은 잘라낸다. */
function readTab_(ss, name, cols, tz) {
  const sh = ss.getSheetByName(name);
  if (!sh) return [];
  const lastRow = sh.getLastRow();
  if (lastRow < 1) return [];
  const rows = Math.min(lastRow, MAX_ROWS);
  const values = sh.getRange(1, 1, rows, cols).getValues();
  const out = values.map(function (row) { return row.map(function (v) { return cell_(v, tz); }); });
  while (out.length > 1) {
    const last = out[out.length - 1];
    let empty = true;
    for (let i = 0; i < last.length; i++) { if (last[i] !== '' && last[i] !== null) { empty = false; break; } }
    if (!empty) break;
    out.pop();
  }
  return out;
}

/** 한 번의 요청 안에서 같은 탭을 두 번 읽지 않도록 묶어 둔다 */
function loadCtx_() {
  const ss = openSheet_();
  const tz = tzOf_(ss);
  const ctx = { ss: ss, tz: tz, today: kstToday_() };
  ctx.salesRows = readTab_(ss, SALES_TAB, SALES_COLS, tz);
  ctx.stockRows = readTab_(ss, STOCK_TAB, STOCK_COLS, tz);
  ctx.costRows  = readTab_(ss, COST_TAB, COST_COLS, tz);
  ctx.sales = CORE_.parseSales(ctx.salesRows);
  ctx.stock = CORE_.parseStock(ctx.stockRows);
  ctx.cost  = CORE_.parseCost(ctx.costRows);
  return ctx;
}

/* ===== 화면과 같은 집계 (index.html 의 CORE 를 그대로 옮김 — 두 곳을 함께 고칠 것) ===== */

const CORE_ = (function () {
  const INV=/^\d{4}-\d{4}-\d{4}$|^\d{10,14}$/, CANCEL=/취소|반품/, SHIPPED=/배송중|배송 ?완료|구매확정|배송완료/;
  const FEE={"에이블리":0.09,"스마트스토어":0.05,"쿠팡":0.119}, SHIP_COST=1700;

  function s(v){return v==null?"":String(v).trim()}
  function num(v){const n=Number(String(v==null?"":v).replace(/[^0-9.-]/g,""));return isFinite(n)?n:0}
  function d10(v){const m=s(v).match(/(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})/);return m?m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0"):""}
  function addDays(iso,n){const d=new Date(iso+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
  function daysBetween(a,b){return Math.round((new Date(b+"T00:00:00Z")-new Date(a+"T00:00:00Z"))/864e5)}

  // 판매내역: 0날짜 1채널 2상품명 3코드 4옵션 5수량 6결제액 7구매자 8주문번호 9상태 10송장 11연락처
  function parseSales(rows){
    const out=[];
    for(let i=1;i<(rows||[]).length;i++){
      const r=rows[i]||[];
      if(!s(r[0])&&!s(r[8]))continue;
      out.push({row:i+1,date:d10(r[0]),rawDate:s(r[0]),ch:s(r[1]),name:s(r[2]),code:s(r[3]),opt:s(r[4]),
        qty:num(r[5]),pay:num(r[6]),orderNo:s(r[8]),st:s(r[9]),inv:s(r[10]).replace(/\s/g,""),tel:s(r[11])});
    }
    return out;
  }
  // 재고: 0코드 1상품명 2현재고 3매입중 4추천매입
  function parseStock(rows){
    const m={};
    for(let i=1;i<(rows||[]).length;i++){
      const r=rows[i]||[];const c=s(r[0]);
      if(c)m[c]={name:s(r[1]),cur:num(r[2]),buying:num(r[3]),rec:num(r[4])};
    }
    return m;
  }
  // 매입내역: 0매입일 1코드 3개당원가 → 코드별 가장 최근 원가
  function parseCost(rows){
    const last={};
    for(let i=1;i<(rows||[]).length;i++){
      const r=rows[i]||[];const c=s(r[1]);const u=num(r[3]);
      if(c&&u>0){const d=d10(r[0])||"0000";if(!last[c]||d>=last[c].d)last[c]={u:u,d:d}}
    }
    const o={};for(const k in last)o[k]=last[k].u;return o;
  }
  function costFor(code,cost){
    if(cost[code]!=null)return cost[code];
    const b=String(code||"").match(/^(AM-\d{3})/);
    if(b){for(const k in cost)if(k.indexOf(b[1])===0)return cost[k]}
    return null;
  }
  // 수집시각 문자열 → 'YYYY-MM-DD HH:MM'
  function tsKey(v){
    if(typeof v==="number"&&v>30000)return new Date(Math.round((v-25569)*864e5)).toISOString().slice(0,16).replace("T"," ");
    const m=s(v).match(/(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/);
    if(!m)return"";
    let h=Number(m[4]||0);
    if(/오후|PM/i.test(s(v))&&h<12)h+=12;
    if(/오전|AM/i.test(s(v))&&h===12)h=0;
    return m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0")+" "+String(h).padStart(2,"0")+":"+(m[5]||"00");
  }

  /** 핵심 집계 + 화면에 바로 쓸 상세 목록 */
  function andmarch(sales,stock,cost,today){
    const valid=sales.filter(x=>x.date&&!CANCEL.test(x.st));
    const yday=addDays(today,-1);
    const byCh=d=>{const o={};valid.filter(x=>x.date===d).forEach(x=>{const k=x.ch||"기타";o[k]=(o[k]||0)+1});return o};
    const sum=o=>Object.keys(o).reduce((a,k)=>a+o[k],0);

    const lastDate=sales.reduce((m,x)=>x.date>m?x.date:m,"");
    const corrupted=sales.filter(x=>x.inv&&!INV.test(x.inv));
    const unshipped=valid.filter(x=>!SHIPPED.test(x.st)&&!INV.test(x.inv));
    const waiting=unshipped.filter(x=>{const k=stock[x.code];return k&&k.cur<0});
    const noStockCode=unshipped.filter(x=>x.code&&!stock[x.code]);
    const oldest=unshipped.reduce((m,x)=>Math.max(m,daysBetween(x.date,today)),0);

    const waitCodes={};
    waiting.forEach(x=>{waitCodes[x.code]=(waitCodes[x.code]||0)+x.qty});

    const neg=Object.keys(stock).filter(c=>stock[c].cur<0)
      .map(c=>({code:c,name:stock[c].name,cur:stock[c].cur,buying:stock[c].buying,rec:stock[c].rec}))
      .sort((a,b)=>a.cur-b.cur);
    const zeros=Object.keys(stock).filter(c=>stock[c].cur===0)
      .map(c=>({code:c,name:stock[c].name,buying:stock[c].buying,rec:stock[c].rec}));
    const recCount=Object.keys(stock).filter(c=>stock[c].rec>0&&stock[c].cur<=0).length;

    const from=addDays(today,-7);
    const wk=valid.filter(x=>x.date>=from&&x.date<today);
    let rev=0,net=0;const missSet=new Set();
    const wkDetail=wk.map(x=>{
      const real=x.ch==="에이블리"?x.pay*0.9:x.pay;
      const f=FEE[x.ch];const c=costFor(x.code,cost);
      const fee=f!=null?real*f:0;
      const cg=c!=null?c*x.qty:0;
      if(c==null)missSet.add(x.code);
      rev+=real;
      const n=real-fee-cg-SHIP_COST;
      net+=n;
      return {date:x.date,ch:x.ch,name:x.name,code:x.code,qty:x.qty,pay:x.pay,real:Math.round(real),
        fee:Math.round(fee),cost:Math.round(cg),ship:SHIP_COST,net:Math.round(n),miss:c==null,orderNo:x.orderNo,st:x.st};
    }).sort((a,b)=>b.date.localeCompare(a.date)||String(b.orderNo).localeCompare(String(a.orderNo)));

    const dayMap={};
    wkDetail.forEach(x=>{const o=dayMap[x.date]||(dayMap[x.date]={date:x.date,n:0,rev:0,net:0});o.n++;o.rev+=x.real;o.net+=x.net});
    const revByDay=Object.keys(dayMap).sort().map(d=>{const o=dayMap[d];return{date:o.date,n:o.n,rev:Math.round(o.rev),net:Math.round(o.net)}});

    const chMap={};
    wkDetail.forEach(x=>{const k=x.ch||"기타";const o=chMap[k]||(chMap[k]={ch:k,n:0,rev:0,net:0});o.n++;o.rev+=x.real;o.net+=x.net});
    const revByCh=Object.keys(chMap).map(k=>{const o=chMap[k];return{ch:o.ch,n:o.n,rev:Math.round(o.rev),net:Math.round(o.net)}}).sort((a,b)=>b.rev-a.rev);

    const prodMap={};
    wkDetail.forEach(x=>{const k=x.code||"(코드없음)";const o=prodMap[k]||(prodMap[k]={code:k,name:x.name,n:0,qty:0,rev:0,net:0});o.n++;o.qty+=x.qty;o.rev+=x.real;o.net+=x.net});
    const topProducts=Object.keys(prodMap).map(k=>{const o=prodMap[k];return{code:o.code,name:o.name,n:o.n,qty:o.qty,rev:Math.round(o.rev),net:Math.round(o.net)}})
      .sort((a,b)=>b.rev-a.rev).slice(0,12);

    const unshippedList=unshipped.slice().sort((a,b)=>a.date.localeCompare(b.date))
      .map(x=>({date:x.date,days:Math.max(0,daysBetween(x.date,today)),ch:x.ch,name:x.name,code:x.code,qty:x.qty,pay:x.pay,orderNo:x.orderNo,st:x.st||"(상태없음)"}));

    const waitList=Object.keys(waitCodes).map(code=>{
      const k=stock[code]||{};const cur=k.cur||0;const qty=waitCodes[code];
      return {code:code,name:k.name||"",cur:cur,buying:k.buying||0,need:qty,short:qty-cur,
        orders:unshipped.filter(x=>x.code===code).length};
    }).sort((a,b)=>b.short-a.short);

    const corruptList=corrupted.map(x=>({date:x.date,ch:x.ch,name:x.name,code:x.code,inv:x.inv,orderNo:x.orderNo,st:x.st,pay:x.pay}))
      .sort((a,b)=>b.date.localeCompare(a.date));

    const nsMap={};
    noStockCode.forEach(x=>{const o=nsMap[x.code]||(nsMap[x.code]={code:x.code,name:x.name,n:0,qty:0,orders:[]});o.n++;o.qty+=x.qty;o.orders.push(x.orderNo)});
    const noStockList=Object.keys(nsMap).map(k=>nsMap[k]).sort((a,b)=>b.n-a.n);

    const missList=[];
    const missMap={};
    wkDetail.filter(x=>x.miss).forEach(x=>{const k=x.code||"(코드없음)";const o=missMap[k]||(missMap[k]={code:k,name:x.name,n:0,qty:0,rev:0});o.n++;o.qty+=x.qty;o.rev+=x.real});
    Object.keys(missMap).forEach(k=>missList.push(missMap[k]));
    missList.sort((a,b)=>b.rev-a.rev);

    return {
      today:byCh(today),yday:byCh(yday),
      todayN:sum(byCh(today)),ydayN:sum(byCh(yday)),
      lastDate:lastDate,orders7:wk.length,rev7:Math.round(rev),net7:Math.round(net),missCost:missSet.size,
      unshipped:unshipped.length,oldest:oldest,waiting:waiting.length,waitCodes:waitCodes,
      noStockCode:noStockCode.length,corrupted:corrupted.length,total:sales.length,
      neg:neg,zeros:zeros,zero:zeros.length,stockN:Object.keys(stock).length,recCount:recCount,
      unshippedList:unshippedList,waitList:waitList,corruptList:corruptList,noStockList:noStockList,missList:missList,
      wkDetail:wkDetail,revByDay:revByDay,revByCh:revByCh,topProducts:topProducts
    };
  }

  return {parseSales:parseSales,parseStock:parseStock,parseCost:parseCost,costFor:costFor,
    andmarch:andmarch,addDays:addDays,daysBetween:daysBetween,tsKey:tsKey,INV:INV};
})();

/* ===== 예전 전체 응답 (화면 전환 전까지만) ===== */

function buildLegacy_() {
  const hit = cacheGet_('payload');
  if (hit) return hit;
  const ss = openSheet_();
  const tz = tzOf_(ss);
  const out = {
    ok: true, version: API_VERSION, legacy: true, generatedAt: kstNow_(), tz: tz,
    sheet: { id: ss.getId(), title: ss.getName(), url: ss.getUrl() },
    tabs: tabList_(ss),
    sales: maskSalesPII_(readTab_(ss, SALES_TAB, SALES_COLS, tz)),
    stock: readTab_(ss, STOCK_TAB, STOCK_COLS, tz),
    cost: readTab_(ss, COST_TAB, COST_COLS, tz),
    orders: orderHeads_(ss, tz),
    tasks: readTasks_(ss, tz),
    taskTeams: TASK_TEAMS
  };
  cachePut_('payload', out);
  return out;
}

/** 구매자(H)·연락처(L)를 비운다 (화면에서 쓰지 않는 개인정보) */
function maskSalesPII_(rows) {
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].length > 7) rows[i][7] = '';
    if (rows[i].length > 11) rows[i][11] = '';
  }
  return rows;
}

function tabList_(ss) { const o = {}; ss.getSheets().forEach(function (sh) { o[sh.getName()] = true; }); return o; }

function orderHeads_(ss, tz) {
  const o = {};
  ORDER_TABS.forEach(function (name) { o[name] = readOrderHead_(ss, name, tz); });
  return o;
}

/** 주문 탭은 '마지막 수집 시각'만 필요하므로 A열만 읽는다 */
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
    const ms = toMs_(v);
    if (isFinite(ms) && ms > maxMs) { maxMs = ms; maxRaw = v; }
  }
  const last = isDate_(maxRaw) ? cell_(maxRaw, tz) : (maxRaw == null ? '' : String(maxRaw).trim());
  return { exists: true, rows: count, last: last, lastMs: maxMs || 0 };
}

function toMs_(v) {
  if (isDate_(v)) return v.getTime();
  if (typeof v === 'number' && v > 20000) return Math.round((v - 25569) * 86400000);
  const s = String(v == null ? '' : v).trim();
  if (!s) return NaN;
  const m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], (+m[4] || 0) - 9, +m[5] || 0); // KST 로 해석
  const d = new Date(s);
  return d.getTime();
}

/* ===== view: summary ===== */

function viewSummary_() {
  const ctx = loadCtx_();
  const calc = CORE_.andmarch(ctx.sales, ctx.stock, ctx.cost, ctx.today);
  const tasks = readTasks_(ctx.ss, ctx.tz) || [];
  const open = tasks.filter(function (t) { return t.status !== 'done'; });
  const meetOpen = open.filter(isMeeting_);
  const queue = queueCounts_(ctx.ss);
  const exc = stockExceptions_(ctx);
  return {
    ok: true, version: API_VERSION, view: 'summary', generatedAt: kstNow_(), today: ctx.today,
    sales: {
      todayN: calc.todayN, ydayN: calc.ydayN, today: calc.today, yday: calc.yday, lastDate: calc.lastDate,
      orders7: calc.orders7, rev7: calc.rev7, net7: calc.net7, missCost: calc.missCost,
      unshipped: calc.unshipped, oldestDays: calc.oldest, waiting: calc.waiting,
      pay0: ctx.sales.filter(function (x) { return x.pay <= 0 && !STATUS_RESTOCK[normStatus_(x.st).std]; }).length
    },
    stock: {
      skus: calc.stockN, negative: calc.neg.length, zero: calc.zero, recommend: calc.recCount,
      mismatch: exc.mismatch.length, notInStock: exc.notInStock.length, duplicateSalesLines: exc.duplicateSalesLines.length
    },
    tasks: { open: open.length - meetOpen.length, meetingOpen: meetOpen.length },
    queue: queue,
    channels: channelSync_(ctx.ss, ctx.tz)
  };
}

/* ===== view: tasks / meeting ===== */

function isMeeting_(t) { return /^\[회의:/.test(String(t.title || '')); }

function viewTasks_(p) {
  const ss = openSheet_();
  const all = readTasks_(ss, tzOf_(ss)) || [];
  const withDone = /^(1|true|yes)$/i.test(String(p.done || ''));
  const list = all.filter(function (t) { return !isMeeting_(t) && (withDone || t.status !== 'done'); });
  return { ok: true, version: API_VERSION, view: 'tasks', generatedAt: kstNow_(), count: list.length, tasks: list, taskTeams: TASK_TEAMS };
}

function viewMeeting_(p) {
  const ss = openSheet_();
  const all = readTasks_(ss, tzOf_(ss)) || [];
  const withDone = /^(1|true|yes)$/i.test(String(p.done || ''));
  const list = all.filter(function (t) { return isMeeting_(t) && (withDone || t.status !== 'done'); });
  return { ok: true, version: API_VERSION, view: 'meeting', generatedAt: kstNow_(), count: list.length, items: list, whos: OPINION_WHOS };
}

/* ===== view: stock_exceptions ===== */

function stockExceptions_(ctx) {
  const raw = {};
  for (let i = 1; i < ctx.stockRows.length; i++) {
    const r = ctx.stockRows[i]; const c = String(r[0] || '').trim();
    if (!c) continue;
    raw[c] = { code: c, name: String(r[1] || ''), cur: num_(r[2]), buying: num_(r[3]), totalIn: num_(r[5]), totalOut: num_(r[6]), remain: num_(r[7]) };
  }
  const neg = [], mismatch = [], baseRows = [];
  Object.keys(raw).forEach(function (c) {
    const k = raw[c];
    if (k.cur < 0) neg.push({ code: c, name: k.name, cur: k.cur, buying: k.buying });
    if (k.cur !== k.remain) mismatch.push({ code: c, name: k.name, cur: k.cur, remain: k.remain, diff: k.cur - k.remain, totalIn: k.totalIn, totalOut: k.totalOut });
    if (/^AM-\d{3}$/.test(c)) baseRows.push({ code: c, name: k.name, cur: k.cur });
  });
  const ns = {};
  ctx.sales.forEach(function (x) {
    const c = x.code;
    if (c && !raw[c]) { const o = ns[c] || (ns[c] = { code: c, name: x.name, rows: 0, qty: 0, lastDate: '' }); o.rows++; o.qty += x.qty; if (x.date > o.lastDate) o.lastDate = x.date; }
  });
  const noCode = ctx.sales.filter(function (x) { return !x.code; }).length;
  const dupLines = salesIndex_(ctx.sales).dupLines;
  neg.sort(function (a, b) { return a.cur - b.cur; });
  mismatch.sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff); });
  return { negative: neg, mismatch: mismatch, baseCodeRows: baseRows, notInStock: Object.keys(ns).map(function (k) { return ns[k]; }), noCodeRows: noCode, duplicateSalesLines: dupLines };
}

function viewStockExceptions_() {
  const ctx = loadCtx_();
  const e = stockExceptions_(ctx);
  return { ok: true, version: API_VERSION, view: 'stock_exceptions', generatedAt: kstNow_(),
    negative: e.negative, mismatch: e.mismatch, baseCodeRows: e.baseCodeRows, notInStock: e.notInStock, noCodeRows: e.noCodeRows,
    duplicateSalesLines: e.duplicateSalesLines,
    note: 'mismatch = 재고 탭 현재고(C)와 잔여재고(H=총매입-총판매)가 다른 SKU. 원인은 view=ledger&sku=코드 로 확인' };
}

/* ===== view: dashboard (화면용 집계, 원본 행 없음) ===== */

function viewDashboard_() {
  const ctx = loadCtx_();
  const calc = CORE_.andmarch(ctx.sales, ctx.stock, ctx.cost, ctx.today);
  // 화면 표에는 주문번호 대신 시트 행 번호('812행')를, 송장은 앞뒤 두 자리만 준다
  const rowOf = {};
  ctx.sales.forEach(function (x) { if (x.orderNo && !rowOf[x.orderNo]) rowOf[x.orderNo] = x.row; });
  const label = function (no) { return rowOf[no] ? rowOf[no] + '행' : ''; };
  ['unshippedList', 'wkDetail', 'corruptList'].forEach(function (k) {
    calc[k] = calc[k].map(function (x) { const y = shallow_(x); y.orderNo = label(x.orderNo); if ('inv' in y) y.inv = maskInv_(x.inv); return y; });
  });
  calc.noStockList = calc.noStockList.map(function (x) { const y = shallow_(x); y.orders = (x.orders || []).map(label); return y; });
  const stock = {};
  Object.keys(ctx.stock).forEach(function (k) { const s = ctx.stock[k]; stock[k] = { name: s.name, cur: s.cur, buying: s.buying, rec: s.rec }; });
  return {
    ok: true, version: API_VERSION, view: 'dashboard', generatedAt: kstNow_(), today: ctx.today, tz: ctx.tz,
    sheet: { title: ctx.ss.getName() },
    calc: calc, stock: stock, costCodes: Object.keys(ctx.cost),
    lines: weeklyLines_(ctx), // 주간보고용 10주 판매 줄 (주문번호는 익명 키)
    orders: orderHeads_(ctx.ss, ctx.tz), channels: channelSync_(ctx.ss, ctx.tz),
    queue: queueCounts_(ctx.ss),
    tasks: readTasks_(ctx.ss, ctx.tz), taskTeams: TASK_TEAMS, tabs: tabList_(ctx.ss),
    aiTasks: readAiTasks_(ctx.ss, ctx.tz)
  };
}

function maskInv_(inv) { const s = String(inv || ''); return s.length <= 4 ? s : s.slice(0, 2) + '…' + s.slice(-2); }
function shallow_(o) { const y = {}; Object.keys(o).forEach(function (k) { y[k] = o[k]; }); return y; }

/* ===== view: weekly (주간보고용 — 14주 판매 줄, 주문번호는 익명 키) ===== */

/**
 * 주간보고용 판매 줄 — 최근 10주(주간보고가 보는 범위: 막대 6주 + 재고 경고 8주).
 * 크기를 줄이려고 상품명은 names 배열에 한 번만 두고 줄마다 번호로 가리킨다.
 * rows: [날짜, 채널, 코드, 수량, 결제액, 상태, 주문키(익명), 상품명번호]
 */
function weeklyLines_(ctx) {
  const from = CORE_.addDays(mondayOf_(ctx.today), -7 * 10);
  const keys = {}, nameIdx = {}, names = [];
  let n = 0;
  const rows = ctx.sales.filter(function (x) { return x.date && x.date >= from; }).map(function (x) {
    let k = '';
    if (x.orderNo) { if (!keys[x.orderNo]) keys[x.orderNo] = 'o' + (++n); k = keys[x.orderNo]; }
    if (nameIdx[x.name] === undefined) { nameIdx[x.name] = names.length; names.push(x.name); }
    return [x.date, x.ch, x.code, x.qty, x.pay, x.st, k, nameIdx[x.name]];
  });
  return { from: from, names: names, rows: rows };
}

function viewWeekly_() {
  const ctx = loadCtx_();
  const stock = {};
  Object.keys(ctx.stock).forEach(function (k) { stock[k] = { name: ctx.stock[k].name, cur: ctx.stock[k].cur }; });
  return { ok: true, version: API_VERSION, view: 'weekly', generatedAt: kstNow_(), today: ctx.today,
    lines: weeklyLines_(ctx), stock: stock,
    tasks: (readTasks_(ctx.ss, ctx.tz) || []).filter(function (t) { return t.status !== 'done'; }) };
}

function mondayOf_(iso) {
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}

/* ===== 주문상태 표준화 ===== */

const STATUS_MAP = {
  '결제완료': '결제완료', '신규주문': '결제완료', 'NEW_ORDER': '결제완료', 'ACCEPT': '결제완료', 'PAYED': '결제완료', 'PAYMENT_WAITING': '결제완료',
  '배송준비': '배송준비', '배송준비중': '배송준비', '상품준비중': '배송준비', '발송대기': '배송준비', '발주확인': '배송준비',
  'INSTRUCT': '배송준비', 'AWAITING_SHIPMENT': '배송준비', 'PLACE_ORDER': '배송준비',
  '배송중': '배송중', '발송완료': '배송중', 'DEPARTURE': '배송중', 'DELIVERING': '배송중', 'IN_TRANSIT': '배송중',
  '배송완료': '배송완료', 'FINAL_DELIVERY': '배송완료', 'DELIVERED': '배송완료', 'SHIPPED': '배송완료',
  '구매확정': '구매확정', 'CONFIRMED': '구매확정', 'PURCHASE_DECIDED': '구매확정',
  '취소': '취소', '취소완료': '취소', '취소(재고복원)': '취소', '주문취소': '취소', 'CANCEL': '취소', 'CANCELED': '취소', 'CANCELLED': '취소', 'CANCEL_DONE': '취소',
  '반품': '반품', '반품완료': '반품', 'RETURN': '반품', 'RETURNED': '반품', 'RETURN_DONE': '반품',
  '중복취소': '중복취소'
};
const STATUS_RANK = ['결제완료', '배송준비', '배송중', '배송완료', '구매확정'];

/**
 * 원본 상태 → { std, ok, mixed }
 *  - 띄어쓰기·줄바꿈을 지운 뒤 표에서 찾는다 ('배송 완료' → 배송완료)
 *  - '상품 준비중배송중'처럼 두 상태가 붙은 값은 더 진행된 쪽을 쓰고 mixed=true
 */
function normStatus_(raw) {
  const s = String(raw == null ? '' : raw).replace(/\s+/g, '').trim();
  if (!s) return { std: '', ok: false, mixed: false };
  const up = s.toUpperCase();
  if (STATUS_MAP[s]) return { std: STATUS_MAP[s], ok: true, mixed: false };
  if (STATUS_MAP[up]) return { std: STATUS_MAP[up], ok: true, mixed: false };
  if (/중복취소/.test(s)) return { std: '중복취소', ok: true, mixed: false };
  if (/취소/.test(s)) return { std: '취소', ok: true, mixed: s !== '취소' };
  if (/반품/.test(s)) return { std: '반품', ok: true, mixed: s !== '반품' };
  const hits = [];
  Object.keys(STATUS_MAP).forEach(function (k) { if (k.length >= 3 && s.indexOf(k) >= 0) hits.push(STATUS_MAP[k]); });
  if (hits.length) {
    hits.sort(function (a, b) { return STATUS_RANK.indexOf(b) - STATUS_RANK.indexOf(a); });
    return { std: hits[0], ok: true, mixed: true };
  }
  return { std: '', ok: false, mixed: false };
}

/* ===== SKU 원본·채널코드매핑 ===== */

function normCode_(v) { return String(v == null ? '' : v).replace(/\s+/g, '').toUpperCase(); }
function baseOf_(code) { const m = normCode_(code).match(/^(AM-\d{3})/); return m ? m[1] : ''; }

/** SKU원본 + 재고 탭 코드 + 채널코드매핑을 한 번에 읽어 찾기 표로 만든다 */
function loadSkuIndex_(ss, stockRows) {
  const idx = { sku: {}, byBase: {}, map: [] };
  const add = function (code, name, from) {
    const c = normCode_(code); if (!c) return;
    if (!idx.sku[c]) idx.sku[c] = { sku: c, base: baseOf_(c), name: String(name || ''), from: from, status: '' };
  };
  const sh = ss.getSheetByName(SKU_TAB);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, NEW_TABS[SKU_TAB].length).getValues().forEach(function (r) {
      const c = normCode_(r[0]); if (!c) return;
      idx.sku[c] = { sku: c, base: normCode_(r[1]) || baseOf_(c), name: String(r[2] || ''), opt: String(r[3] || ''), from: 'SKU원본', status: String(r[4] || '').trim() };
    });
  }
  (stockRows || []).slice(1).forEach(function (r) { add(r[0], r[1], '재고'); });
  Object.keys(idx.sku).forEach(function (c) {
    const s = idx.sku[c];
    if (s.sku === s.base) return; // 기본 코드 행은 옵션 목록에 넣지 않는다
    (idx.byBase[s.base] = idx.byBase[s.base] || []).push(c);
  });
  const mh = ss.getSheetByName(MAP_TAB);
  if (mh && mh.getLastRow() > 1) {
    mh.getRange(2, 1, mh.getLastRow() - 1, NEW_TABS[MAP_TAB].length).getValues().forEach(function (r, i) {
      const ch = String(r[0] || '').trim(), code = normCode_(r[1]);
      if (!ch || !code) return;
      idx.map.push({ row: i + 2, ch: ch, code: code, opt: String(r[2] || '').trim(), sku: normCode_(r[3]),
        from: dateKey_(r[4]), to: dateKey_(r[5]) });
    });
  }
  return idx;
}

function dateKey_(v) {
  if (v === '' || v == null) return '';
  if (isDate_(v)) return Utilities.formatDate(v, TZ_, 'yyyy-MM-dd');
  const m = String(v).match(/(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}

/** 그 날짜에 유효한 매핑 (종료일이 비었거나 그 날짜 이후) */
function findMapping_(idx, ch, code, opt, date) {
  const d = date || kstToday_();
  let best = null;
  idx.map.forEach(function (m) {
    if (m.ch !== ch || m.code !== code) return;
    if (m.from && d < m.from) return;
    if (m.to && d > m.to) return;
    if (m.opt && String(opt || '').indexOf(m.opt) < 0) return;
    if (!best || (m.opt && !best.opt) || (!!m.opt === !!best.opt && (m.from > best.from || (m.from === best.from && m.row > best.row)))) best = m;
  });
  return best;
}

function colorOf_(text) {
  const t = String(text || '');
  for (let i = 0; i < COLOR_SUFFIX.length; i++) if (t.indexOf(COLOR_SUFFIX[i][0]) >= 0) return COLOR_SUFFIX[i][1];
  return '';
}

/** 옵션 문구의 색으로 같은 대표 코드 안의 SKU 를 제안. 하나로 정해질 때만. */
function suggestSku_(idx, base, opt, name) {
  if (!base) return '';
  const list = idx.byBase[base] || [];
  if (list.length === 1 && !opt) return list[0];
  const col = colorOf_(opt) || colorOf_(name);
  if (!col) return '';
  const hit = list.filter(function (c) { return c.indexOf(base + col) === 0; });
  return hit.length === 1 ? hit[0] : '';
}

/** 코드가 비었을 때 상품명 낱말로 대표 코드를 추정. 겹치는 낱말 2개 이상이고 한 대표 코드로만 정해질 때만. */
function baseByName_(idx, name) {
  const words = function (s) { return String(s || '').replace(/[\[\]()_/,·|]+/g, ' ').split(/\s+/).filter(function (w) { return w.length >= 2; }); };
  const want = words(name);
  if (!want.length) return '';
  const score = {};
  Object.keys(idx.sku).forEach(function (c) {
    const s = idx.sku[c]; if (!s.base) return;
    const have = words(s.name);
    const n = want.filter(function (w) { return have.indexOf(w) >= 0; }).length;
    if (n > (score[s.base] || 0)) score[s.base] = n;
  });
  const best = Object.keys(score).filter(function (b) { return score[b] >= 2; }).sort(function (a, b) { return score[b] - score[a]; });
  if (!best.length || (best[1] && score[best[1]] === score[best[0]])) return '';
  return best[0];
}

/* ===== 주문 검증 ===== */

/**
 * 수집한 주문 1건 검증.
 * o = { ch, orderNo, code, opt, name, qty, pay, status, date }
 * → { ok, key, sku, std, reasons[], suggest }
 */
function validateOrder_(o, idx) {
  const reasons = [];
  const ch = String(o.ch || '').trim();
  const orderNo = String(o.orderNo == null ? '' : o.orderNo).trim();
  const code = normCode_(o.code);
  const qty = num_(o.qty), pay = num_(o.pay);
  const st = normStatus_(o.status);
  let sku = '', suggest = '';

  if (!ch) reasons.push('채널없음');
  if (!orderNo) reasons.push('주문번호없음');

  const mapped = findMapping_(idx, ch, code, o.opt, dateKey_(o.date));
  if (mapped) {
    sku = mapped.sku;
  } else if (!code) {
    reasons.push('코드없음');
  } else if (idx.sku[code] && code !== baseOf_(code)) {
    sku = code;
  } else if (code === baseOf_(code) && (idx.byBase[code] || []).length) {
    reasons.push('기본코드만');
  } else if (!idx.sku[code]) {
    reasons.push('매핑없음');
  } else {
    sku = code; // 기본 코드 자체가 옵션 없는 단일 SKU
  }
  if (!sku) suggest = suggestSku_(idx, baseOf_(code) || baseByName_(idx, o.name), o.opt, o.name);

  // 옵션 문구의 색과 SKU 색이 다르면 보류
  if (sku) {
    const col = colorOf_(o.opt);
    const base = baseOf_(sku);
    if (col && base && sku.indexOf(base + col) !== 0) {
      const alt = (idx.byBase[base] || []).filter(function (c) { return c.indexOf(base + col) === 0; });
      if (alt.length) { reasons.push('옵션불일치'); suggest = alt.length === 1 ? alt[0] : ''; }
    }
  }
  if (!(qty > 0)) reasons.push('수량이상');
  if (!st.ok) reasons.push('상태미상');
  if (!(pay > 0) && !STATUS_RESTOCK[st.std]) reasons.push('결제액0');

  return { ok: reasons.length === 0, key: orderKey_(ch, orderNo), sku: sku, std: st.std, mixed: st.mixed, reasons: reasons, suggest: suggest };
}

function orderKey_(ch, orderNo) { return String(ch || '').trim() + '|' + String(orderNo == null ? '' : orderNo).trim(); }

/* ===== 수집큐 (기재대기·보류) ===== */

/**
 * 주문상품 단위 고유키.
 *  상품주문번호(itemNo)가 있으면 채널|주문번호|상품주문번호,
 *  없으면 채널|주문번호|코드|옵션 (같은 주문 안의 다른 상품을 구분)
 */
function itemKey_(ch, orderNo, itemNo, code, opt) {
  const c = String(ch || '').trim(), o = String(orderNo == null ? '' : orderNo).trim(), it = String(itemNo == null ? '' : itemNo).trim();
  if (it) return c + '|' + o + '|#' + it;
  return c + '|' + o + '|' + normCode_(code) + '|' + normOpt_(opt);
}
function normOpt_(v) { return String(v == null ? '' : v).replace(/[\s/·,|()\[\]-]+/g, '').toUpperCase(); }

function readQueue_(ss) {
  const sh = ss.getSheetByName(HOLD_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  const H = NEW_TABS[HOLD_TAB];
  return sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues().map(function (r, i) {
    const o = { row: i + 2 };
    H.forEach(function (h, j) { o[h] = isDate_(r[j]) ? cell_(r[j], TZ_) : r[j]; });
    o.상태 = String(o.상태 || '').trim() || '보류';
    return o;
  }).filter(function (o) { return String(o.id || '').trim(); });
}
// 예전 이름 호환
function readHolds_(ss) { return readQueue_(ss); }

/**
 * 판매내역 쪽 찾기 표.
 *  byItem  : 채널|주문번호(I열) → 행들   (지그재그처럼 I열에 상품주문번호를 넣는 채널도 여기서 잡힌다)
 *  byLine  : 채널|주문번호|코드|옵션 → 행
 *  dupLines: 판매내역 안에서 같은 주문상품 키가 2번 이상인 줄
 */
function salesIndex_(sales) {
  const byOrder = {}, byLine = {}, dup = {};
  sales.forEach(function (x) {
    if (!x.orderNo) return;
    const ok = String(x.ch || '').trim() + '|' + x.orderNo;
    (byOrder[ok] = byOrder[ok] || []).push(x);
    const lk = itemKey_(x.ch, x.orderNo, '', x.code, x.opt);
    if (byLine[lk]) (dup[lk] = dup[lk] || [byLine[lk].row]).push(x.row);
    else byLine[lk] = x;
  });
  return { byOrder: byOrder, byLine: byLine, dupLines: Object.keys(dup).map(function (k) { return { rows: dup[k] }; }) };
}

/** 이 주문상품이 판매내역에 이미 있으면 그 행 번호, 없으면 0 */
function findInSales_(si, o, sku) {
  const ch = String(o.ch || '').trim();
  const no = String(o.orderNo == null ? '' : o.orderNo).trim();
  const it = String(o.itemNo == null ? '' : o.itemNo).trim();
  if (it && si.byOrder[ch + '|' + it]) return si.byOrder[ch + '|' + it][0].row;
  if (!no) return 0;
  const a = si.byLine[itemKey_(ch, no, '', o.code, o.opt)]; if (a) return a.row;
  if (sku) { const b = si.byLine[itemKey_(ch, no, '', sku, o.opt)]; if (b) return b.row; }
  const rows = si.byOrder[ch + '|' + no] || [];
  if (!rows.length) return 0;
  // 코드가 판매내역에서 고쳐졌을 수 있으므로: 같은 주문의 줄이 하나뿐이거나 옵션·상품명이 같으면 같은 상품으로 본다
  const nm = String(o.name || '').replace(/\s+/g, '');
  const same = rows.filter(function (x) { return normOpt_(x.opt) === normOpt_(o.opt) && (!nm || String(x.name || '').replace(/\s+/g, '') === nm); });
  if (same.length) return same[0].row;
  if (rows.length === 1 && !it) return rows[0].row;
  return 0;
}

function viewHolds_(p) {
  const ctx = loadCtx_();
  const si = salesIndex_(ctx.sales);
  const want = String(p.state || '').trim(); // 기재대기|보류|기재됨|무시|all
  const list = readQueue_(ctx.ss).map(function (h) {
    const y = shallow_(h);
    if ((h.상태 === '기재대기' || h.상태 === '보류')) {
      const r = findInSales_(si, { ch: h.채널, orderNo: h.주문번호, itemNo: h.상품주문번호, code: h.원본코드, opt: h.옵션, name: h.상품명 }, normCode_(h.sku || h.제안sku));
      if (r) y.판매내역행 = r; // 이미 기재됨 (reconcileQueue 로 상태를 바꿀 수 있음)
    }
    y.주문번호 = tail4_(h.주문번호); y.상품주문번호 = tail4_(h.상품주문번호); delete y.row; delete y.키;
    return y;
  }).filter(function (h) {
    if (want === 'all') return true;
    if (want) return h.상태 === want;
    return h.상태 === '기재대기' || h.상태 === '보류';
  });
  const counts = {};
  readQueue_(ctx.ss).forEach(function (h) { counts[h.상태] = (counts[h.상태] || 0) + 1; });
  return { ok: true, version: API_VERSION, view: 'holds', generatedAt: kstNow_(), counts: counts, count: list.length, items: list };
}
function tail4_(v) { const s = String(v == null ? '' : v); return s.length > 4 ? '…' + s.slice(-4) : s; }

function queueCounts_(ss) {
  const c = { 기재대기: 0, 보류: 0, 기재됨: 0, 무시: 0 };
  readQueue_(ss).forEach(function (h) { c[h.상태] = (c[h.상태] || 0) + 1; });
  return c;
}

/**
 * action=intakeOrders (POST)
 *  { channel, who, orders:[{orderNo, itemNo, code, opt, name, qty, pay, status, date}] }
 *  - 판매내역에 이미 있는 주문상품 → duplicate (where: 판매내역 N행)
 *  - 수집큐에 이미 있는 키 → duplicate (where: 수집큐 상태)
 *  - 검증 통과 → 수집큐 '기재대기' / 실패 → '보류'
 *  - 판매내역에는 쓰지 않는다. 동기화로그에 1행.
 */
function actIntakeOrders_(p) {
  const ch = String(p.channel || '').trim();
  let orders = p.orders;
  if (typeof orders === 'string') { try { orders = JSON.parse(orders); } catch (err) { orders = null; } }
  if (!ch) return { ok: false, error: 'invalid_input', message: 'channel 이 필요합니다.' };
  if (!Array.isArray(orders)) return { ok: false, error: 'invalid_input', message: 'orders 배열이 필요합니다.' };
  if (orders.length > 500) return { ok: false, error: 'invalid_input', message: '한 번에 500건까지 보낼 수 있어요.' };

  return withLock_(function () {
    const ctx = loadCtx_();
    const ss = ctx.ss;
    ensureNewTabs_(ss);
    const idx = loadSkuIndex_(ss, ctx.stockRows);
    const si = salesIndex_(ctx.sales);
    const inQueue = {};
    readQueue_(ss).forEach(function (h) { inQueue[String(h.키 || '')] = h.상태; });
    const seen = {};
    const now = kstNow_();
    const stamp = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd-HHmmss');
    const res = { ready: [], duplicate: [], held: [], failed: [] };
    const rows = [];

    orders.forEach(function (raw, i) {
      try {
        const o = { ch: ch, orderNo: raw.orderNo, itemNo: raw.itemNo, code: raw.code, opt: raw.opt, name: raw.name, qty: raw.qty, pay: raw.pay, status: raw.status, date: raw.date };
        const v = validateOrder_(o, idx);
        const key = itemKey_(ch, o.orderNo, o.itemNo, o.code, o.opt);
        const label = tail4_(o.itemNo || o.orderNo);
        const hasNo = !!String(o.orderNo == null ? '' : o.orderNo).trim();
        if (hasNo) {
          const sr = findInSales_(si, o, v.sku);
          if (sr) { res.duplicate.push({ order: label, where: '판매내역 ' + sr + '행' }); return; }
          if (inQueue[key]) { res.duplicate.push({ order: label, where: '수집큐(' + inQueue[key] + ')' }); return; }
          if (seen[key]) { res.duplicate.push({ order: label, where: '같은 요청' }); return; }
          seen[key] = 1;
        }
        const state = v.ok ? '기재대기' : '보류';
        rows.push(['q_' + stamp + '-' + (i + 1), now, ch, text_(o.orderNo), text_(o.itemNo), text_(o.code), text_(o.opt), text_(o.name).slice(0, 120),
          num_(o.qty), num_(o.pay), text_(o.status), v.std, v.sku, state, v.reasons.join(','), v.suggest, p.__who, now, dateKey_(o.date), key]);
        if (v.ok) res.ready.push({ order: label, sku: v.sku, std: v.std });
        else res.held.push({ order: label, reasons: v.reasons, suggest: v.suggest });
      } catch (err) {
        res.failed.push({ index: i, message: String((err && err.message) || err) });
      }
    });

    if (rows.length) appendRows_(ss.getSheetByName(HOLD_TAB), rows);
    const counts = { read: orders.length, ready: res.ready.length, duplicate: res.duplicate.length, held: res.held.length, failed: res.failed.length };
    appendRows_(ss.getSheetByName(SYNC_TAB), [[ch, now, counts.read, counts.ready, counts.duplicate, counts.held, counts.failed, p.__who,
      res.failed.length ? res.failed[0].message.slice(0, 200) : '']]);
    audit_(ss, p.__who, 'intakeOrders', ch, '', JSON.stringify(counts));
    bustCache_();
    return { ok: true, action: 'intakeOrders', channel: ch, counts: counts, result: res };
  });
}

/** action=reconcileQueue — 기재대기·보류 중 판매내역에 들어온 건을 '기재됨'으로 바꾼다 */
function actReconcileQueue_(p) {
  return withLock_(function () {
    const ctx = loadCtx_();
    ensureNewTabs_(ctx.ss);
    const n = reconcileQueue_(ctx, p.__who);
    if (n.length) { audit_(ctx.ss, p.__who, 'reconcileQueue', HOLD_TAB, '', n.length + '건 기재됨'); bustCache_(); }
    return { ok: true, action: 'reconcileQueue', marked: n.length, items: n };
  });
}

function reconcileQueue_(ctx, who) {
  const si = salesIndex_(ctx.sales);
  const sh = ctx.ss.getSheetByName(HOLD_TAB);
  const H = NEW_TABS[HOLD_TAB];
  const now = kstNow_();
  const out = [];
  readQueue_(ctx.ss).forEach(function (h) {
    if (h.상태 !== '기재대기' && h.상태 !== '보류') return;
    const r = findInSales_(si, { ch: h.채널, orderNo: h.주문번호, itemNo: h.상품주문번호, code: h.원본코드, opt: h.옵션, name: h.상품명 }, normCode_(h.sku || h.제안sku));
    if (!r) return;
    sh.getRange(h.row, H.indexOf('상태') + 1).setValue('기재됨');
    sh.getRange(h.row, H.indexOf('처리자') + 1, 1, 2).setValues([[who, now]]);
    out.push({ id: h.id, salesRow: r, from: h.상태 });
  });
  return out;
}

/** action=resolveHold (관리 키) { id, decision: 반영|무시, sku?, who }
 *  반영 → 채널코드매핑에 새 줄 + 상태 '기재대기' (판매내역 기재는 통합웹앱에서)
 *  무시 → 상태 '무시' */
function actResolveHold_(p) {
  const id = String(p.id || '').trim();
  const decision = String(p.decision || '').trim();
  if (!id || ['반영', '무시'].indexOf(decision) < 0) return { ok: false, error: 'invalid_input', message: 'id 와 decision(반영|무시)이 필요합니다.' };
  return withLock_(function () {
    const ss = openSheet_();
    ensureNewTabs_(ss);
    const h = readQueue_(ss).filter(function (x) { return String(x.id) === id; })[0];
    if (!h) return { ok: false, error: 'not_found', message: '수집큐에서 찾지 못했어요: ' + id };
    if (h.상태 !== '보류') return { ok: false, error: 'already_done', message: '보류 상태가 아닙니다(지금: ' + h.상태 + ').' };
    const sku = normCode_(p.sku || h.제안sku);
    let mapping = null;
    if (decision === '반영') {
      if (!sku) return { ok: false, error: 'invalid_input', message: '반영하려면 sku 가 필요합니다.' };
      const code = normCode_(h.원본코드);
      if (code && code !== sku) mapping = addMapping_(ss, h.채널, code, '', sku, p.__who, '수집큐 ' + id + ' 처리');
    }
    const H = NEW_TABS[HOLD_TAB];
    const sh = ss.getSheetByName(HOLD_TAB);
    const now = kstNow_();
    sh.getRange(h.row, H.indexOf('sku') + 1, 1, 2).setValues([[decision === '반영' ? sku : h.sku, decision === '반영' ? '기재대기' : '무시']]);
    sh.getRange(h.row, H.indexOf('처리자') + 1, 1, 2).setValues([[p.__who, now]]);
    audit_(ss, p.__who, 'resolveHold', id, '보류', decision + (sku ? ' ' + sku : ''));
    bustCache_();
    return { ok: true, action: 'resolveHold', id: id, decision: decision, sku: sku, mapping: mapping,
      next: decision === '반영' ? '기재대기로 옮겼어요. 판매내역 기재는 통합웹앱에서 해 주세요.' : '' };
  });
}

/** action=addMapping (관리 키) { channel, code, opt?, sku, reason, who } */
function actAddMapping_(p) {
  const ch = String(p.channel || '').trim(), code = normCode_(p.code), sku = normCode_(p.sku);
  if (!ch || !code || !sku) return { ok: false, error: 'invalid_input', message: 'channel·code·sku 가 필요합니다.' };
  return withLock_(function () {
    const ss = openSheet_();
    ensureNewTabs_(ss);
    const m = addMapping_(ss, ch, code, String(p.opt || '').trim(), sku, p.__who, String(p.reason || '').slice(0, 200));
    bustCache_();
    return { ok: true, action: 'addMapping', mapping: m };
  });
}

/** 같은 채널·코드·옵션의 열린 매핑은 지우지 않고 종료일(오늘)을 넣은 뒤 새 줄을 붙인다 → 이력 유지. 같은 날짜엔 나중 줄이 우선 */
function addMapping_(ss, ch, code, opt, sku, who, reason) {
  const sh = ss.getSheetByName(MAP_TAB);
  const today = kstToday_();
  const closed = [];
  if (sh.getLastRow() > 1) {
    const vals = sh.getRange(2, 1, sh.getLastRow() - 1, NEW_TABS[MAP_TAB].length).getValues();
    const open = function (r) { return String(r[0]).trim() === ch && normCode_(r[1]) === code && String(r[2] || '').trim() === opt && !dateKey_(r[5]); };
    if (vals.some(function (r) { return open(r) && normCode_(r[3]) === sku; })) return { channel: ch, code: code, opt: opt, sku: sku, unchanged: true };
    vals.forEach(function (r, i) {
      if (!open(r)) return;
      sh.getRange(i + 2, 6).setValue(today); // 오늘까지 유효. 같은 날은 새 줄이 우선
      closed.push({ row: i + 2, sku: normCode_(r[3]) });
    });
  }
  appendRows_(sh, [[ch, code, opt, sku, today, '', who, reason || '']]);
  audit_(ss, who, 'addMapping', ch + ' ' + code + (opt ? ' / ' + opt : ''), closed.map(function (c) { return c.sku; }).join(','), sku);
  return { channel: ch, code: code, opt: opt, sku: sku, from: today, closed: closed };
}

/* ===== 재고 원장 ===== */

/**
 * 원장은 '판매가능 기준' 수량으로 쌓는다 (재고 탭 현재고와 같은 기준).
 *  기초재고 : setupTabs 시점 재고 탭 현재고 (opening balance). 그 이전 판매·매입은 이 숫자에 이미 들어 있음
 *  입고(+) · 판매(−, 출고/미출고 모두) · 취소(0, 기록만) · 반품(+) · 실사조정(±)
 *  기초이전변동(±) : 기초일 이전 날짜의 판매가 그 뒤 취소·반품되거나, 이전 날짜 매입이 나중에 기록된 만큼
 *  판매가능 = 위 이벤트 합계
 *  예약     = 아직 출고 안 된 유효 판매 수량 (날짜 무관, 지금 상태)
 *  실물     = 판매가능 + 예약
 *  매입중   = '매입중' 수기 이벤트 합계 (재고 탭 매입중과 별도로 비교)
 */
function readLedgerTab_(ss) {
  const sh = ss.getSheetByName(LEDGER_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, NEW_TABS[LEDGER_TAB].length).getValues().map(function (r, i) {
    return { row: i + 2, id: text_(r[0]), date: dateKey_(r[1]) || String(r[1]), sku: normCode_(r[2]), type: text_(r[3]), qty: num_(r[4]),
      src: text_(r[5]), who: text_(r[6]), memo: String(r[7] || '') };
  }).filter(function (e) { return e.sku; });
}

/** 기초재고 줄: { sku → {date, qty, sold0, in0} } */
function openingOf_(tabRows) {
  const o = {};
  tabRows.forEach(function (e) {
    if (e.type !== '기초재고' || e.src !== '기초') return;
    let meta = {};
    try { meta = JSON.parse(e.memo || '{}'); } catch (err) { meta = {}; }
    o[e.sku] = { date: meta.cutover || e.date, qty: e.qty, sold0: num_(meta.sold0), in0: num_(meta.in0) };
  });
  return o;
}

function isShipped_(x, std) { return CORE_.INV.test(x.inv) || ['배송중', '배송완료', '구매확정'].indexOf(std) >= 0; }

/** 코드별 (날짜 < d) 유효 판매 수량·매입 수량 — 기초재고 이후 변동 계산용 */
function preTotals_(ctx, d) {
  const sold = {}, inn = {};
  ctx.sales.forEach(function (x) {
    const c = normCode_(x.code); if (!c || !x.qty || !(x.date && x.date < d)) return;
    if (STATUS_RESTOCK[normStatus_(x.st).std]) return;
    sold[c] = (sold[c] || 0) + x.qty;
  });
  for (let i = 1; i < ctx.costRows.length; i++) {
    const r = ctx.costRows[i]; const c = normCode_(r[1]); const dt = dateKey_(r[0]);
    if (!/^AM-\d{3}/.test(c) || !(dt && dt < d)) continue;
    inn[c] = (inn[c] || 0) + num_(r[2]);
  }
  return { sold: sold, inn: inn };
}

/** sku 하나(또는 전체)의 이벤트 */
function ledgerEvents_(ctx, tabRows, onlySku) {
  const opening = openingOf_(tabRows);
  const ev = [];
  const want = function (c) { return !onlySku || c === onlySku; };
  const cutOf = function (c) { return opening[c] ? opening[c].date : ''; };

  Object.keys(opening).forEach(function (c) {
    if (!want(c)) return;
    ev.push({ date: opening[c].date, sku: c, type: '기초재고', qty: opening[c].qty, src: '재고원장 기초' });
  });
  // 기초 이전 변동
  const cuts = {};
  Object.keys(opening).forEach(function (c) { if (want(c)) cuts[opening[c].date] = 1; });
  Object.keys(cuts).forEach(function (d) {
    const pre = preTotals_(ctx, d);
    Object.keys(opening).forEach(function (c) {
      if (!want(c) || opening[c].date !== d) return;
      const dSold = opening[c].sold0 - (pre.sold[c] || 0); // 양수 = 이전 판매가 취소·반품됨
      const dIn = (pre.inn[c] || 0) - opening[c].in0;      // 양수 = 이전 날짜 매입이 나중에 기록됨
      if (dSold) ev.push({ date: d, sku: c, type: '기초이전변동', qty: dSold, src: '기초일 이전 판매의 취소·반품/정정', memo: '기초 때 ' + opening[c].sold0 + ' → 지금 ' + (pre.sold[c] || 0) });
      if (dIn) ev.push({ date: d, sku: c, type: '기초이전변동', qty: dIn, src: '기초일 이전 날짜 매입 추가/정정', memo: '기초 때 ' + opening[c].in0 + ' → 지금 ' + (pre.inn[c] || 0) });
    });
  });

  for (let i = 1; i < ctx.costRows.length; i++) {
    const r = ctx.costRows[i];
    const c = normCode_(r[1]);
    if (!/^AM-\d{3}/.test(c) || !want(c)) continue; // 배송비 등은 제외
    const q = num_(r[2]); if (!q) continue;
    const d = dateKey_(r[0]) || String(r[0]);
    if (cutOf(c) && d < cutOf(c)) continue;
    ev.push({ date: d, sku: c, type: '입고', qty: q, src: '매입내역 ' + (i + 1) + '행' });
  }
  ctx.sales.forEach(function (x) {
    const c = normCode_(x.code);
    if (!c || !x.qty || !want(c)) return;
    if (cutOf(c) && x.date && x.date < cutOf(c)) return;
    const std = normStatus_(x.st).std;
    const src = '판매내역 ' + x.row + '행';
    if (std === '취소' || std === '중복취소') { ev.push({ date: x.date, sku: c, type: '취소', qty: 0, src: src, memo: x.st }); return; }
    ev.push({ date: x.date, sku: c, type: '판매', qty: -x.qty, src: src, memo: isShipped_(x, std) ? '출고' : '미출고(' + (x.st || '상태없음') + ')' });
    if (std === '반품') ev.push({ date: x.date, sku: c, type: '반품', qty: x.qty, src: src });
  });
  tabRows.forEach(function (e) {
    if (e.src.indexOf('수기') !== 0 || !want(e.sku)) return;
    ev.push({ date: e.date, sku: e.sku, type: e.type, qty: e.qty, src: '재고원장 ' + e.row + '행(수기)', memo: e.memo, who: e.who });
  });
  ev.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || (a.type === '기초재고' ? -1 : b.type === '기초재고' ? 1 : 0); });
  return { events: ev, opening: opening };
}

/** 지금 출고 전인 유효 판매 수량 (예약) */
function reservedOf_(ctx) {
  const r = {};
  ctx.sales.forEach(function (x) {
    const c = normCode_(x.code); if (!c || !x.qty) return;
    const std = normStatus_(x.st).std;
    if (STATUS_RESTOCK[std] || isShipped_(x, std)) return;
    r[c] = (r[c] || 0) + x.qty;
  });
  return r;
}

function sumLedger_(ev, reserved) {
  const t = { 기초재고: 0, 입고: 0, 판매: 0, 반품: 0, 기초이전변동: 0, 실사조정: 0, 매입중: 0, 취소건수: 0 };
  let avail = 0;
  ev.forEach(function (e) {
    if (e.type === '취소') { t.취소건수++; return; }
    if (e.type === '매입중') { t.매입중 += e.qty; return; }
    if (t[e.type] !== undefined) t[e.type] += e.qty;
    avail += e.qty;
  });
  return { totals: t, available: avail, reserved: reserved || 0, physical: avail + (reserved || 0), buying: t.매입중 };
}

/** view=ledger&sku=AM-059WH → 이벤트 목록 + 합계 + 재고 탭과 비교 + 차이 이유. sku 없으면 전 SKU 요약 */
function viewLedger_(p) {
  const sku = normCode_(p.sku);
  const ctx = loadCtx_();
  const tabRows = readLedgerTab_(ctx.ss);
  const reserved = reservedOf_(ctx);
  if (!sku) {
    const L = ledgerEvents_(ctx, tabRows, '');
    const by = {};
    L.events.forEach(function (e) { (by[e.sku] = by[e.sku] || []).push(e); });
    Object.keys(ctx.stock).forEach(function (k) { by[normCode_(k)] = by[normCode_(k)] || []; });
    const rows = Object.keys(by).map(function (k) {
      const s = sumLedger_(by[k], reserved[k]); const st = ctx.stock[k];
      return { sku: k, opening: !!L.opening[k], available: s.available, reserved: s.reserved, physical: s.physical,
        sheetCur: st ? st.cur : null, diff: st ? st.cur - s.available : null };
    }).sort(function (a, b) { return Math.abs(b.diff || 0) - Math.abs(a.diff || 0) || a.sku.localeCompare(b.sku); });
    return { ok: true, version: API_VERSION, view: 'ledger', generatedAt: kstNow_(), hasOpening: Object.keys(L.opening).length > 0,
      count: rows.length, diffCount: rows.filter(function (r) { return r.diff; }).length, skus: rows };
  }
  const L = ledgerEvents_(ctx, tabRows, sku);
  const s = sumLedger_(L.events, reserved[sku]);
  const st = stockRawOf_(ctx, sku);
  return {
    ok: true, version: API_VERSION, view: 'ledger', generatedAt: kstNow_(), sku: sku, opening: L.opening[sku] || null,
    ledger: { available: s.available, reserved: s.reserved, physical: s.physical, buying: s.buying, totals: s.totals },
    sheet: st, diff: st ? st.cur - s.available : null, reasons: explainDiff_(ctx, sku, s, st, L.opening[sku]),
    events: L.events.map(function (e) { return { date: e.date, type: e.type, qty: e.qty, src: e.src, memo: e.memo || '' }; })
  };
}

function stockRawOf_(ctx, sku) {
  for (let i = 1; i < ctx.stockRows.length; i++) {
    const r = ctx.stockRows[i];
    if (normCode_(r[0]) === sku) return { code: sku, name: r[1], cur: num_(r[2]), buying: num_(r[3]), totalIn: num_(r[5]), totalOut: num_(r[6]), remain: num_(r[7]), row: i + 1 };
  }
  return null;
}

/** 원장과 재고 탭이 왜 다른지 — 데이터로 확인되는 사실만 줄 단위로 */
function explainDiff_(ctx, sku, s, st, opening) {
  const out = [];
  if (!st) { out.push('재고 탭에 ' + sku + ' 행이 없어 이 코드의 판매는 재고에서 빠지지 않습니다.'); return out; }
  const diff = st.cur - s.available;
  if (opening) out.push('기초재고 ' + opening.qty + ' (' + opening.date + ' 재고 탭 현재고) 이후 이벤트로 계산했습니다.');
  else out.push('기초재고가 없어 처음 매입부터 다시 계산했습니다. setupTabs 를 실행하면 기초재고가 생깁니다.');
  if (diff) out.push('재고 탭 현재고 ' + st.cur + ' − 원장 판매가능 ' + s.available + ' = ' + diff + '. 아래 줄이 원인 후보입니다.');
  if (st.cur !== st.remain) out.push('재고 탭 현재고 ' + st.cur + ' ≠ 잔여(총매입−총판매) ' + st.remain + ' → 재고 탭 수식 밖 조정 ' + (st.cur - st.remain) + '개. 실사조정 이벤트로 남기면 원장에서 설명됩니다.');
  if (!opening) {
    if (st.totalIn !== s.totals.입고) out.push('재고 탭 총매입 ' + st.totalIn + ' ≠ 매입내역 합계 ' + s.totals.입고 + ' (매입내역 코드 표기 확인)');
    const sold = -(s.totals.판매) - s.totals.반품;
    if (st.totalOut !== sold) out.push('재고 탭 총판매 ' + st.totalOut + ' ≠ 판매내역 유효 판매 ' + sold + ' (취소·반품 표기나 코드 확인)');
  }
  const base = baseOf_(sku);
  if (base && base !== sku) {
    const rows = ctx.sales.filter(function (x) { return normCode_(x.code) === base && !STATUS_RESTOCK[normStatus_(x.st).std] && (!opening || x.date >= opening.date); });
    if (rows.length) out.push('기본 코드 ' + base + '로만 들어온 판매 ' + rows.length + '건(' + rows.slice(0, 5).map(function (x) { return x.row + '행'; }).join(', ') + ')은 어느 옵션 재고에서도 빠지지 않았습니다.');
  }
  if (s.reserved > 0) out.push('출고 전 예약 ' + s.reserved + '개 → 실물재고 ' + s.physical + ', 판매가능 ' + s.available + '.');
  if (s.available < 0) out.push('판매가능재고가 음수입니다. 매입중 ' + st.buying + '개(재고 탭).');
  if (!diff && out.length <= 1) out.push('원장과 재고 탭 현재고가 일치합니다.');
  return out;
}

/** action=addAdjust (관리 키) { sku, qty, type: 실사조정|매입중, memo, who } — 재고원장에 수기 이벤트 1줄. 재고 탭은 건드리지 않음 */
function actAddAdjust_(p) {
  const sku = normCode_(p.sku), qty = num_(p.qty), type = String(p.type || '실사조정').trim();
  if (!sku || !qty || ['실사조정', '매입중'].indexOf(type) < 0) return { ok: false, error: 'invalid_input', message: 'sku·qty(0 아님)·type(실사조정|매입중)이 필요합니다.' };
  return withLock_(function () {
    const ss = openSheet_();
    ensureNewTabs_(ss);
    const id = 'e_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd-HHmmss');
    appendRows_(ss.getSheetByName(LEDGER_TAB), [[id, kstNow_(), sku, type, qty, '수기', p.__who, String(p.memo || '').slice(0, 300)]]);
    audit_(ss, p.__who, 'addAdjust', sku, '', type + ' ' + qty);
    bustCache_();
    return { ok: true, action: 'addAdjust', id: id, sku: sku, type: type, qty: qty };
  });
}

/** action=rebuildLedger (관리 키) — 재고원장 탭의 '자동' 줄을 지우고 다시 쓴다. '기초'·'수기' 줄은 그대로. */
function actRebuildLedger_(p) {
  return withLock_(function () {
    const ctx = loadCtx_();
    ensureNewTabs_(ctx.ss);
    const n = rebuildLedgerTab_(ctx);
    audit_(ctx.ss, p.__who, 'rebuildLedger', LEDGER_TAB, '', n + '줄');
    bustCache_();
    return { ok: true, action: 'rebuildLedger', rows: n };
  });
}

function rebuildLedgerTab_(ctx) {
  const sh = ctx.ss.getSheetByName(LEDGER_TAB);
  const H = NEW_TABS[LEDGER_TAB];
  const keep = sh.getLastRow() > 1
    ? sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues().filter(function (r) { const s = String(r[5] || ''); return s === '기초' || s.indexOf('수기') === 0; })
    : [];
  const tabRows = readLedgerTab_(ctx.ss);
  const auto = ledgerEvents_(ctx, tabRows, '').events
    .filter(function (e) { return e.type !== '기초재고' && e.src.indexOf('(수기)') < 0; })
    .map(function (e, i) { return ['a' + (i + 1), e.date, e.sku, e.type, e.qty, '자동:' + e.src, 'rebuild', e.memo || '']; });
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, H.length).clearContent();
  const rows = keep.concat(auto);
  if (rows.length) sh.getRange(2, 1, rows.length, H.length).setValues(rows);
  return rows.length;
}

/** 기초재고(opening balance): SKU 마다 한 줄. 이미 기초 줄이 있는 SKU 는 건너뛴다. */
function writeOpening_(ctx, who) {
  const sh = ctx.ss.getSheetByName(LEDGER_TAB);
  const have = openingOf_(readLedgerTab_(ctx.ss));
  // 기초일 = 내일. 오늘까지의 판매·매입은 기초재고에 들어 있고, 오늘 이후 정정은 '기초이전변동'으로 잡힌다
  const d = CORE_.addDays(ctx.today, 1);
  const pre = preTotals_(ctx, d);
  const now = kstNow_();
  const rows = [];
  for (let i = 1; i < ctx.stockRows.length; i++) {
    const r = ctx.stockRows[i]; const c = normCode_(r[0]);
    if (!c || have[c]) continue;
    have[c] = 1;
    rows.push(['o_' + c, now, c, '기초재고', num_(r[2]), '기초', who || 'setup',
      JSON.stringify({ cutover: d, sold0: pre.sold[c] || 0, in0: pre.inn[c] || 0, sheetRemain: num_(r[7]) })]);
  }
  if (rows.length) appendRows_(sh, rows);
  return rows.length;
}

/* ===== 동기화 상태 ===== */

/** 채널별: 주문 탭 마지막 수집 + 동기화로그 마지막 실행·실패 건수 */
function channelSync_(ss, tz) {
  const heads = orderHeads_(ss, tz);
  const log = {};
  const sh = ss.getSheetByName(SYNC_TAB);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, NEW_TABS[SYNC_TAB].length).getValues().forEach(function (r) {
      const ch = String(r[0] || '').trim(); if (!ch) return;
      const at = isDate_(r[1]) ? cell_(r[1], tz) : String(r[1] || '');
      const atMs = isDate_(r[1]) ? r[1].getTime() : toMs_(at);
      const o = log[ch] || (log[ch] = { lastRun: '', runs: 0, failed24h: 0, held24h: 0 });
      o.runs++;
      if (at > o.lastRun) { o.lastRun = at; o.lastMessage = String(r[8] || ''); o.lastCounts = { read: num_(r[2]), ready: num_(r[3]), duplicate: num_(r[4]), held: num_(r[5]), failed: num_(r[6]) }; }
      if (Date.now() - atMs < 864e5) { o.failed24h += num_(r[6]); o.held24h += num_(r[5]); }
    });
  }
  const out = [];
  ORDER_TABS.forEach(function (tab) {
    const ch = ORDER_TAB_CH[tab]; const h = heads[tab]; const l = log[ch] || {};
    out.push({ ch: ch, tab: tab, tabLast: h.last, tabLastMs: h.lastMs, tabRows: h.rows, lastRun: l.lastRun || '', lastCounts: l.lastCounts || null,
      failed24h: l.failed24h || 0, held24h: l.held24h || 0, lastMessage: l.lastMessage || '' });
  });
  Object.keys(log).forEach(function (ch) {
    if (out.some(function (o) { return o.ch === ch; })) return;
    const l = log[ch];
    out.push({ ch: ch, tab: '', tabLast: '', tabLastMs: 0, tabRows: 0, lastRun: l.lastRun, lastCounts: l.lastCounts, failed24h: l.failed24h, held24h: l.held24h, lastMessage: l.lastMessage || '' });
  });
  return out;
}

function viewSync_() {
  const ss = openSheet_();
  return { ok: true, version: API_VERSION, view: 'sync', generatedAt: kstNow_(), channels: channelSync_(ss, tzOf_(ss)) };
}

/** view=checkorder&channel=쿠팡&orderNo=…[&itemNo=…&code=…&opt=…] → 판매내역·수집큐에 이미 있는지 (통합웹앱·루틴의 중복 확인용) */
function viewCheckOrder_(p) {
  const ch = String(p.channel || '').trim(), no = String(p.orderNo || '').trim();
  if (!ch || !no) return { ok: false, error: 'invalid_input', message: 'channel·orderNo 가 필요합니다.' };
  const ss = openSheet_();
  const sales = CORE_.parseSales(readTab_(ss, SALES_TAB, SALES_COLS, tzOf_(ss)));
  const o = { ch: ch, orderNo: no, itemNo: p.itemNo, code: p.code, opt: p.opt, name: p.name };
  const row = findInSales_(salesIndex_(sales), o, normCode_(p.code));
  const key = itemKey_(ch, no, p.itemNo, p.code, p.opt);
  const q = readQueue_(ss).filter(function (h) { return String(h.키) === key || (!p.code && !p.itemNo && h.채널 === ch && String(h.주문번호) === no); })[0];
  return { ok: true, version: API_VERSION, view: 'checkorder', exists: !!(row || q), salesRow: row || null, queue: q ? { id: q.id, 상태: q.상태, 사유: q.사유 } : null };
}

/* ===== view: po (발주서 페이지용 — 재고 A~E + 코드별 최근 원가) ===== */

function viewPo_() {
  const ctx = loadCtx_();
  const stock = ctx.stockRows.map(function (r) { return r.slice(0, 5); });
  const cost = [['매입일', '상품코드', '수량', '개당원가']];
  const last = {};
  for (let i = 1; i < ctx.costRows.length; i++) {
    const r = ctx.costRows[i]; const c = String(r[1] || '').trim(); const u = num_(r[3]) || num_(r[6]);
    if (!c || !(u > 0)) continue;
    const d = dateKey_(r[0]) || '0000';
    if (!last[c] || d >= last[c][0]) last[c] = [d, c, '', u];
  }
  Object.keys(last).forEach(function (k) { cost.push(last[k]); });
  return { ok: true, version: API_VERSION, view: 'po', generatedAt: kstNow_(), stock: stock, cost: cost };
}

/* ===== 업무 탭 ===== */

function readTasks_(ss, tz) {
  const sh = ss.getSheetByName(TASKS_TAB);
  if (!sh) return null;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const rows = Math.min(lastRow - 1, MAX_TASKS);
  const values = sh.getRange(2, 1, rows, TASK_COLS).getValues();
  const out = [];
  values.forEach(function (r) {
    const id = text_(r[0]);
    const title = text_(r[2]);
    if (!id && !title) return;
    const status = text_(r[4]).toLowerCase();
    out.push({
      id: id, team: text_(r[1]), title: title, note: r[3] == null ? '' : String(r[3]),
      status: status === 'done' ? 'done' : 'open',
      created_at: cell_(r[5], tz), done_at: cell_(r[6], tz),
      key: text_(r[7]) || taskKeyFromTitle_(title)
    });
  });
  return attachDecisions_(ss, tz, out);
}

/**
 * 업무 키: 같은 문제를 한 업무로 묶는다.
 *  [재고 음수]·[재고 부족] … (AM-059WH) → stock:AM-059WH
 *  [코드 누락] … (AM-060GR)              → code:AM-060GR   (코드가 없으면 code:상품명)
 */
function taskKeyFromTitle_(title) {
  const t = String(title || '');
  const m = t.match(/^\[(재고 음수|재고 부족|재고 마이너스|코드 누락|판매내역 누락)\]\s*(.*)$/);
  if (!m) return '';
  const kind = /재고/.test(m[1]) ? 'stock' : (/코드/.test(m[1]) ? 'code' : 'missing');
  const code = (m[2].match(/\((AM-[0-9A-Z]+)\)/i) || [])[1];
  return kind + ':' + (code ? normCode_(code) : m[2].replace(/\s+/g, ' ').trim().slice(0, 60));
}

function ensureTasksTab_(ss) {
  let sh = ss.getSheetByName(TASKS_TAB);
  if (!sh) sh = ss.insertSheet(TASKS_TAB);
  if (sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, TASK_COLS).setValues([TASK_HEADERS_()]);
    try { sh.setFrozenRows(1); } catch (err) { /* 무시 */ }
  } else if (text_(sh.getRange(1, 8).getValue()) !== 'key') {
    sh.getRange(1, 8).setValue('key'); // v4: H열 머리글만 추가 (기존 행은 그대로)
  }
  return sh;
}
function TASK_HEADERS_() { return ['id', 'team', 'title', 'note', 'status', 'created_at', 'done_at', 'key']; }

function findTaskRow_(sh, id) {
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return 0;
  const ids = sh.getRange(2, 1, Math.min(lastRow - 1, MAX_TASKS), 1).getValues();
  for (let i = 0; i < ids.length; i++) if (text_(ids[i][0]) === id) return i + 2;
  return 0;
}

function normTeam_(v) {
  const t = String(v == null ? '' : v).trim().slice(0, 20);
  if (!t) return TASK_TEAMS[0];
  return TASK_TEAMS.indexOf(t) >= 0 ? t : '기타';
}

function newTaskId_() {
  return 't_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 5);
}

function taskObj_(sh, row) {
  const r = sh.getRange(row, 1, 1, TASK_COLS).getValues()[0];
  return { id: text_(r[0]), team: text_(r[1]), title: text_(r[2]), note: String(r[3] == null ? '' : r[3]),
    status: text_(r[4]).toLowerCase() === 'done' ? 'done' : 'open', created_at: cell_(r[5], TZ_), done_at: cell_(r[6], TZ_),
    key: text_(r[7]) || taskKeyFromTitle_(r[2]) };
}

/** 새 지시 추가 (예전과 같음 + key 자동) */
function actAddTask_(p) {
  const title = text_(p.title);
  if (!title) return { ok: false, error: 'invalid_input', message: '지시 내용(title)을 입력해 주세요.' };
  if (title.length > TASK_TITLE_MAX) return { ok: false, error: 'invalid_input', message: '지시 내용은 ' + TASK_TITLE_MAX + '자까지 넣을 수 있어요.' };
  const team = normTeam_(p.team);
  let note = text_(p.note);
  if (note.length > TASK_NOTE_MAX) return { ok: false, error: 'too_long', message: '메모는 ' + TASK_NOTE_MAX + '자까지 넣을 수 있어요.' };
  // 키가 붙는 업무는 중복 방지 경로로 보낸다
  if (taskKeyFromTitle_(title) || text_(p.taskKey)) return actUpsertTask_(p);
  const clientId = cleanClientId_(p.client_id);
  const now0 = kstNow_();
  if (clientId && title.indexOf('[회의:') === 0 && note.indexOf('[대표님]') === 0) {
    note = note.replace('[대표님]', '[대표님|' + now0 + '|' + clientId + ']');
  }
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ensureTasksTab_(ss);
    const dupRow = findTaskByClientId_(sh, clientId);
    if (dupRow) return { ok: true, action: 'addTask', duplicate: true, task: taskObj_(sh, dupRow), tasks: readTasks_(ss, tzOf_(ss)) };
    const id = newTaskId_(), now = now0;
    sh.appendRow([id, team, title, note, 'open', now, '', '']);
    audit_(ss, p.__who, 'addTask', id, '', title);
    bustCache_();
    return { ok: true, action: 'addTask', task: { id: id, team: team, title: title, note: note, status: 'open', created_at: now, done_at: '', key: '' },
      tasks: readTasks_(ss, tzOf_(ss)) };
  });
}

/**
 * action=upsertTask { taskKey?, team, title, note, who }
 *  같은 키의 열린 업무가 있으면 새로 만들지 않고 메모 맨 아래 '[갱신 시각] 내용' 한 줄만 바꾼다.
 */
function actUpsertTask_(p) {
  const title = text_(p.title);
  if (!title) return { ok: false, error: 'invalid_input', message: 'title 이 필요합니다.' };
  const key = text_(p.taskKey) || taskKeyFromTitle_(title);
  if (!key) return { ok: false, error: 'invalid_input', message: 'taskKey 가 없고 제목에서도 키를 만들 수 없습니다.' };
  const team = normTeam_(p.team);
  const note = text_(p.note).slice(0, TASK_NOTE_MAX);
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ensureTasksTab_(ss);
    const tasks = readTasks_(ss, tzOf_(ss)) || [];
    const hit = tasks.filter(function (t) { return t.status !== 'done' && t.key === key; });
    const now = kstNow_();
    if (hit.length) {
      const t = hit[0];
      const row = findTaskRow_(sh, t.id);
      const base = String(t.note || '').replace(/\n?\[갱신 [^\]]*\][\s\S]*$/, '');
      const next = (base ? base + '\n' : '') + '[갱신 ' + now + '] ' + note;
      sh.getRange(row, 4).setValue(next.slice(-TASK_NOTE_OPINION_MAX));
      if (!text_(sh.getRange(row, 8).getValue())) sh.getRange(row, 8).setValue(key);
      audit_(ss, p.__who, 'upsertTask:update', t.id, t.note, next);
      bustCache_();
      return { ok: true, action: 'upsertTask', created: false, updated: t.id, duplicates: hit.slice(1).map(function (x) { return x.id; }), task: taskObj_(sh, row) };
    }
    const id = newTaskId_();
    sh.appendRow([id, team, title, note, 'open', now, '', key]);
    audit_(ss, p.__who, 'upsertTask:create', id, '', title);
    bustCache_();
    return { ok: true, action: 'upsertTask', created: true, task: { id: id, team: team, title: title, note: note, status: 'open', created_at: now, done_at: '', key: key } };
  });
}

/**
 * action=scanStock { who } — 재고 음수 SKU 마다 stock:SKU 업무를 upsert.
 * 같은 SKU 업무가 열려 있으면 갱신만 하고, 새로 만들지 않는다.
 */
function actScanStock_(p) {
  const ctx = loadCtx_();
  const e = stockExceptions_(ctx);
  const done = [];
  e.negative.forEach(function (n) {
    const r = actUpsertTask_({ __who: p.__who, team: '재고관리', taskKey: 'stock:' + n.code,
      title: '[재고 음수] ' + (n.name || n.code) + '(' + n.code + ')',
      note: '출처: ' + p.__who + '\n현재고 ' + n.cur + ', 매입중 ' + n.buying + '.' });
    done.push({ sku: n.code, created: r.created, task: r.task && r.task.id });
  });
  return { ok: true, action: 'scanStock', negative: e.negative.length, results: done };
}

function actToggleTask_(p) {
  const id = text_(p.id);
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ss.getSheetByName(TASKS_TAB);
    if (!sh) return { ok: false, error: 'no_tasks_tab', message: '시트에 `업무` 탭이 없습니다.' };
    const row = findTaskRow_(sh, id);
    if (!row) return { ok: false, error: 'not_found', message: '해당 지시를 찾지 못했습니다. 이미 삭제됐을 수 있어요.', tasks: readTasks_(ss, tzOf_(ss)) };
    const cur = text_(sh.getRange(row, 5).getValue()).toLowerCase();
    const made = sh.getRange(row, 6).getValue();
    const done = cur !== 'done';
    const now = kstNow_();
    sh.getRange(row, 5, 1, 3).setValues([[done ? 'done' : 'open', made === '' ? now : made, done ? now : '']]);
    audit_(ss, p.__who, 'toggleTask', id, cur || 'open', done ? 'done' : 'open');
    bustCache_();
    return { ok: true, action: 'toggleTask', task: taskObj_(sh, row), tasks: readTasks_(ss, tzOf_(ss)) };
  });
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

/** 안건·지시 메모에 `[참여자|시각|client_id] 의견` 블록을 이어 넣는다 (AI 회의실 말풍선, v3.1 형식) */
function actAddOpinion_(p) {
  const id = text_(p.id);
  const who = text_(p.who);
  const text = String(p.text == null ? (p.note == null ? '' : p.note) : p.text).trim();
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };
  if (OPINION_WHOS.indexOf(who) < 0) return { ok: false, error: 'invalid_input', message: 'who 는 ' + OPINION_WHOS.join('·') + ' 중 하나여야 합니다.' };
  if (!text) return { ok: false, error: 'invalid_input', message: '의견(text)을 입력해 주세요.' };
  if (text.length > OPINION_TEXT_MAX) return { ok: false, error: 'too_long', message: '의견은 ' + OPINION_TEXT_MAX + '자까지 넣을 수 있어요.' };
  const clientId = cleanClientId_(p.client_id);
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ss.getSheetByName(TASKS_TAB);
    if (!sh) return { ok: false, error: 'no_tasks_tab', message: '시트에 `업무` 탭이 없습니다.' };
    const row = findTaskRow_(sh, id);
    if (!row) return { ok: false, error: 'not_found', message: '해당 안건을 찾지 못했어요. 삭제됐을 수 있습니다.' };
    const before = text_(sh.getRange(row, 4).getValue());
    if (clientId && before.indexOf('|' + clientId + ']') >= 0) {
      return { ok: true, action: 'addOpinion', duplicate: true, task: taskObj_(sh, row), tasks: readTasks_(ss, tzOf_(ss)) };
    }
    const stamp = kstNow_();
    const header = clientId ? '[' + who + '|' + stamp + '|' + clientId + ']' : '[' + who + '|' + stamp + ']';
    const block = header + ' ' + text.replace(/\r\n/g, '\n');
    const note = before ? before + '\n' + block : block;
    if (note.length > TASK_NOTE_OPINION_MAX) return { ok: false, error: 'too_long', message: '메모가 ' + TASK_NOTE_OPINION_MAX + '자를 넘어요. 앞 의견을 정리한 뒤 다시 시도해 주세요.' };
    sh.getRange(row, 4).setValue(note);
    audit_(ss, who, 'addOpinion', id, '', block.slice(0, 300));
    bustCache_();
    return { ok: true, action: 'addOpinion', task: taskObj_(sh, row), tasks: readTasks_(ss, tzOf_(ss)) };
  });
}

/** 지시 삭제 (해당 행만). 삭제 전 내용을 변경이력에 통째로 남긴다. */
function actDeleteTask_(p) {
  const id = text_(p.id);
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ss.getSheetByName(TASKS_TAB);
    if (!sh) return { ok: false, error: 'no_tasks_tab', message: '시트에 `업무` 탭이 없습니다.' };
    const row = findTaskRow_(sh, id);
    if (!row) return { ok: false, error: 'not_found', message: '해당 지시를 찾지 못했습니다. 이미 삭제됐을 수 있어요.', tasks: readTasks_(ss, tzOf_(ss)) };
    const before = JSON.stringify(sh.getRange(row, 1, 1, TASK_COLS).getValues()[0]);
    sh.deleteRow(row);
    audit_(ss, p.__who, 'deleteTask', id, before, '');
    bustCache_();
    return { ok: true, action: 'deleteTask', deleted: id, tasks: readTasks_(ss, tzOf_(ss)) };
  });
}

/* ===== 결론 승인 (v6) ===== */

/** 메모에서 마지막 [결론|시각|id] 블록 → { head, text } (없으면 null) */
function lastConclusion_(note) {
  let cur = null, last = null;
  String(note || '').split(/\r?\n/).forEach(function (line) {
    const m = line.match(/^\s*\[(대표님|삐끌|구름이|클로드|GPT|버드|결론)((?:\|[^\]]*)?)\]\s?(.*)$/);
    if (m) {
      cur = { head: m[1] + m[2], text: m[3] };
      if (m[1] === '결론') last = cur;
    } else if (cur) cur.text += '\n' + line;
  });
  return last && last.text.trim() ? last : null;
}

/** 결론 본문을 '결론:/담당:/다음 행동:/완료 기준:/결정할 일:' 칸으로 나눈다 */
function conclusionFields_(text) {
  const out = {};
  let k = '결론';
  String(text || '').replace(/^\s*【[^】]*】\s*/, '').split('\n').forEach(function (line) {
    const m = line.match(/^\s*(결론|담당|다음\s*행동|완료\s*기준|결정할\s*일)\s*[::]\s*(.*)$/);
    if (m) { k = m[1].replace(/\s+/g, ''); line = m[2]; }
    out[k] = (out[k] === undefined ? '' : out[k] + '\n') + line;
  });
  return out;
}

function hash_(v) {
  let a = 5381, b = 52711;
  for (let i = 0; i < v.length; i++) { const c = v.charCodeAt(i); a = (Math.imul(a, 33) ^ c) >>> 0; b = (Math.imul(b, 31) + c) >>> 0; }
  return 'd_' + a.toString(36) + b.toString(36);
}

/**
 * 마지막 결론에서 대표님이 고를 항목을 뽑는다.
 *  '결정할 일:' 칸이 있으면 줄(또는 1) ①)마다 한 항목, '없음'이면 항목 없음.
 *  칸이 없으면 결론 전체를 한 항목으로 본다. 이미 '대표님 승인(12/22)' 처럼 적힌 결론은 항목을 만들지 않는다.
 *  키에 결론 본문 전체가 들어가므로, 결론이 바뀌면 예전 승인은 새 결론에 옮겨 가지 않는다.
 */
function decisionItems_(note) {
  const c = lastConclusion_(note);
  if (!c) return [];
  const f = conclusionFields_(c.text);
  const make = function (text, i, whole) {
    return { key: hash_(c.head + '\n' + c.text.trim() + '\n' + i + '\n' + text), n: i + 1, text: text.slice(0, 400),
      detail: whole ? String(f['다음행동'] || '').trim().slice(0, 600) : '', whole: whole, choice: '', at: '' };
  };
  if (f['결정할일'] !== undefined) {
    return f['결정할일'].replace(/(^|\s)(?=[①-⑩]|\d{1,2}\)\s)/g, '\n').split('\n')
      .map(function (x) { return x.replace(/^\s*(?:[①-⑩]|\d{1,2}[).]|[-·•])\s*/, '').trim(); })
      .filter(function (x) { return x && !/^없음[.]?$/.test(x); })
      .slice(0, MAX_DECISION_ITEMS)
      .map(function (x, i) { return make(x, i, false); });
  }
  const main = String(f['결론'] || '').trim();
  if (!main) return [];
  if (/대표님\s*(승인|결정)\s*\(\s*\d|\(\s*대표님\s*\d{1,2}\/\d{1,2}\s*(승인|결정)/.test(main)) return [];
  return [make(main.replace(/\(?\s*대표님\s*승인\s*대기\s*\)?\s*/g, '').trim() || main, 0, true)];
}

/** 결재 탭 → { 안건id: { 결정키: {key, text, choice, at} } } (같은 키는 마지막 줄이 유효) */
function readDecisions_(ss, tz) {
  const sh = ss.getSheetByName(DECISION_TAB);
  const last = sh ? sh.getLastRow() : 0;
  const out = {};
  if (last < 2) return out;
  const n = Math.min(last - 1, MAX_DECISION_ROWS);
  sh.getRange(last - n + 1, 1, n, DECISION_HEADERS.length).getValues().forEach(function (r) {
    const id = text_(r[1]), key = text_(r[2]), label = text_(r[4]);
    if (!id || !key) return;
    const choice = label === DECISION_LABELS.approve ? 'approve' : (label === DECISION_LABELS.reject ? 'reject' : '');
    (out[id] = out[id] || {})[key] = { key: key, text: text_(r[3]), choice: choice, at: cell_(r[0], tz) };
  });
  return out;
}

/** 회의 안건마다 decisions(지금 결론) · pastDecisions(바뀌기 전 결론에서 고른 것) 를 붙인다 */
function attachDecisions_(ss, tz, tasks) {
  let all = null;
  tasks.forEach(function (t) {
    if (!isMeeting_(t)) return;
    if (!all) all = readDecisions_(ss, tz);
    const saved = all[t.id] || {}, now = {};
    t.decisions = decisionItems_(t.note);
    t.decisions.forEach(function (d) {
      now[d.key] = 1;
      if (saved[d.key]) { d.choice = saved[d.key].choice; d.at = d.choice ? saved[d.key].at : ''; }
    });
    t.pastDecisions = Object.keys(saved).filter(function (k) { return !now[k] && saved[k].choice; }).map(function (k) { return saved[k]; });
  });
  return tasks;
}

/** action=setDecision { id, decision(결정키), choice: approve|reject|clear } — 대표님이 화면에서 누르는 버튼. 관리 키만. */
function actSetDecision_(p) {
  const id = text_(p.id), key = text_(p.decision), label = DECISION_LABELS[text_(p.choice)];
  if (p.__who !== '화면' && p.__who !== '대표님') return { ok: false, error: 'forbidden', message: '승인은 대표님만 할 수 있어요.' };
  if (!id || !key || !label) return { ok: false, error: 'invalid_input', message: 'id·decision·choice(approve/reject/clear)가 필요합니다.' };
  return withLock_(function () {
    const ss = openSheet_(), tz = tzOf_(ss);
    const find = function () { return (readTasks_(ss, tz) || []).filter(function (x) { return x.id === id; })[0]; };
    const t = find();
    if (!t) return { ok: false, error: 'not_found', message: '해당 안건을 찾지 못했어요. 삭제됐을 수 있습니다.' };
    if (t.status === 'done') return { ok: false, error: 'closed', message: '이미 완료된 안건이에요. 다시 연 뒤 골라 주세요.' };
    const d = (t.decisions || []).filter(function (x) { return x.key === key; })[0];
    if (!d) return { ok: false, error: 'changed', message: '그사이 결론이 바뀌었어요. 새 결론을 보고 다시 골라 주세요.' };
    if ((d.choice || 'clear') !== text_(p.choice)) {
      let sh = ss.getSheetByName(DECISION_TAB);
      if (!sh) sh = ss.insertSheet(DECISION_TAB);
      if (sh.getLastRow() < 1) {
        sh.getRange(1, 1, 1, DECISION_HEADERS.length).setValues([DECISION_HEADERS]);
        try { sh.setFrozenRows(1); } catch (err) { /* 무시 */ }
      }
      const plain = function (v) { return /^[=+\-@']/.test(v) ? "'" + v : v; }; // AI 가 쓴 글이 수식이 되지 않게
      appendRows_(sh, [[kstNow_(), id, key, plain(d.text), label, '대표님', plain(t.title)]]);
      audit_(ss, '대표님', 'setDecision', id, DECISION_LABELS[d.choice || 'clear'], label + ': ' + d.text);
      bustCache_();
    }
    return { ok: true, action: 'setDecision', task: find(), tasks: readTasks_(ss, tz) };
  });
}

/* ===== AI 작업실 (v5) ===== */

function ensureAiTasksTab_(ss) {
  let sh = ss.getSheetByName(AI_TASKS_TAB);
  if (!sh) sh = ss.insertSheet(AI_TASKS_TAB);
  if (sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, AI_TASK_COLS).setValues([AI_TASK_HEADERS]);
    try { sh.setFrozenRows(1); } catch (err) { /* 무시 */ }
  }
  return sh;
}

/** 'claude,gemini' 문자열 또는 배열 → 허용된 담당 AI 배열 (모르는 값은 버림) */
function parseAiAssignees_(v) {
  const raw = Array.isArray(v) ? v : String(v == null ? '' : v).split(/[,\s|/]+/);
  const out = [];
  raw.forEach(function (x) {
    const a = text_(x).toLowerCase();
    if (a && AI_TASK_ASSIGNEES.indexOf(a) >= 0 && out.indexOf(a) < 0) out.push(a);
  });
  return out;
}

function parseAiBool_(v) {
  if (v === true) return true;
  if (v === false) return false;
  return /^(true|1|yes|y|on|예)$/i.test(text_(v));
}

function aiTaskStatus_(v) {
  const s = text_(v).toLowerCase();
  return AI_TASK_STATUSES.indexOf(s) >= 0 ? s : 'pending';
}

function aiTaskProgress_(v) {
  const n = Math.round(num_(v));
  return n < 0 ? 0 : (n > 100 ? 100 : n);
}

/** AI작업 탭 한 줄 → 항목 객체 */
function aiTaskFromRow_(r, tz) {
  return {
    id: text_(r[0]), title: text_(r[1]), prompt: r[2] == null ? '' : String(r[2]),
    assignees: parseAiAssignees_(r[3]),
    collaborate: parseAiBool_(r[4]),
    status: aiTaskStatus_(r[5]),
    progress: aiTaskProgress_(r[6]),
    stage: text_(r[7]),
    briefing: r[8] == null ? '' : String(r[8]),
    summary: r[9] == null ? '' : String(r[9]),
    created_at: cell_(r[10], tz), done_at: cell_(r[11], tz)
  };
}

/** AI 작업 목록 — 최신순(created_at 내림차순). 탭이 없으면 [] */
function readAiTasks_(ss, tz) {
  const sh = ss.getSheetByName(AI_TASKS_TAB);
  if (!sh) return [];
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const rows = Math.min(lastRow - 1, MAX_AI_TASKS);
  const values = sh.getRange(2, 1, rows, AI_TASK_COLS).getValues();
  const out = [];
  values.forEach(function (r) {
    if (!text_(r[0]) && !text_(r[1])) return;
    out.push(aiTaskFromRow_(r, tz));
  });
  out.sort(function (a, b) {
    return String(b.created_at || '').localeCompare(String(a.created_at || '')) || String(b.id || '').localeCompare(String(a.id || ''));
  });
  return out;
}

function findAiTaskRow_(sh, id) {
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return 0;
  const ids = sh.getRange(2, 1, Math.min(lastRow - 1, MAX_AI_TASKS), 1).getValues();
  for (let i = 0; i < ids.length; i++) if (text_(ids[i][0]) === id) return i + 2;
  return 0;
}

function newAiTaskId_() {
  return 'a_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 5);
}

/** 항목 객체 → 시트 한 줄 (AI_TASK_HEADERS 순서) */
function aiTaskRow_(t) {
  return [t.id, t.title, t.prompt, (t.assignees || []).join(','), !!t.collaborate, t.status, t.progress, t.stage, t.briefing, t.summary, t.created_at, t.done_at];
}

function viewAiTasks_() {
  const ss = openSheet_();
  const items = readAiTasks_(ss, tzOf_(ss));
  return { ok: true, version: API_VERSION, view: 'ai_tasks', generatedAt: kstNow_(), count: items.length, items: items };
}

/** action=addAiTask { title, prompt?, assignees?, collaborate?, who } */
function actAddAiTask_(p) {
  const title = text_(p.title);
  if (!title) return { ok: false, error: 'invalid_input', message: '요청 제목(title)을 입력해 주세요.' };
  if (title.length > AI_TASK_TITLE_MAX) return { ok: false, error: 'invalid_input', message: '요청 제목은 ' + AI_TASK_TITLE_MAX + '자까지 넣을 수 있어요.' };
  const prompt = String(p.prompt == null ? '' : p.prompt).trim();
  if (prompt.length > AI_TASK_PROMPT_MAX) return { ok: false, error: 'too_long', message: '요청 내용은 ' + AI_TASK_PROMPT_MAX + '자까지 넣을 수 있어요.' };
  let assignees = [];
  if (Array.isArray(p.assignees) || (p.assignees != null && text_(p.assignees) !== '')) {
    const rawList = Array.isArray(p.assignees) ? p.assignees : String(p.assignees).split(/[,\s|/]+/);
    const bad = [];
    rawList.forEach(function (x) {
      const a = text_(x).toLowerCase();
      if (!a) return;
      if (AI_TASK_ASSIGNEES.indexOf(a) < 0) { bad.push(a); return; }
      if (assignees.indexOf(a) < 0) assignees.push(a);
    });
    if (bad.length) return { ok: false, error: 'invalid_input', message: '담당 AI 는 claude·gemini·chatgpt 중에서 골라 주세요: ' + bad.join(', ') };
  }
  if (!assignees.length) assignees = AI_TASK_ASSIGNEES.slice();
  let collaborate = parseAiBool_(p.collaborate);
  if (assignees.length < 2) collaborate = false; // 1개 이하면 교차검증은 의미 없음
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ensureAiTasksTab_(ss);
    const t = { id: newAiTaskId_(), title: title, prompt: prompt, assignees: assignees, collaborate: collaborate,
      status: 'pending', progress: 0, stage: '대기 중', briefing: '', summary: '', created_at: kstNow_(), done_at: '' };
    sh.appendRow(aiTaskRow_(t));
    audit_(ss, p.__who, 'addAiTask', t.id, '', title);
    bustCache_();
    return { ok: true, action: 'addAiTask', task: t, aiTasks: readAiTasks_(ss, tzOf_(ss)) };
  });
}

/** action=updateAiTask { id, status?, progress?, stage?, briefing?, summary?, who } */
function actUpdateAiTask_(p) {
  const id = text_(p.id);
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };
  const has = function (k) { return p[k] !== undefined && p[k] !== null; };
  const next = {};
  if (has('status')) {
    const st = text_(p.status).toLowerCase();
    if (AI_TASK_STATUSES.indexOf(st) < 0) return { ok: false, error: 'invalid_input', message: 'status 는 pending·doing·done 중 하나여야 합니다.' };
    next.status = st;
  }
  if (has('progress')) {
    const n = Number(String(p.progress).replace(/[^0-9.-]/g, ''));
    if (!isFinite(n) || n < 0 || n > 100) return { ok: false, error: 'invalid_input', message: 'progress 는 0~100 숫자여야 합니다.' };
    next.progress = Math.round(n);
  }
  if (has('stage')) {
    const v = text_(p.stage);
    if (v.length > AI_TASK_STAGE_MAX) return { ok: false, error: 'too_long', message: 'stage 는 ' + AI_TASK_STAGE_MAX + '자까지예요.' };
    next.stage = v;
  }
  if (has('briefing')) {
    const v = String(p.briefing);
    if (v.length > AI_TASK_BRIEFING_MAX) return { ok: false, error: 'too_long', message: 'briefing 은 ' + AI_TASK_BRIEFING_MAX + '자까지예요.' };
    next.briefing = v;
  }
  if (has('summary')) {
    const v = String(p.summary);
    if (v.length > AI_TASK_SUMMARY_MAX) return { ok: false, error: 'too_long', message: 'summary 는 ' + AI_TASK_SUMMARY_MAX + '자까지예요.' };
    next.summary = v;
  }
  if (!Object.keys(next).length) return { ok: false, error: 'invalid_input', message: '바꿀 필드(status·progress·stage·briefing·summary)가 하나 이상 있어야 합니다.' };
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ss.getSheetByName(AI_TASKS_TAB);
    if (!sh) return { ok: false, error: 'not_found', message: 'AI 작업을 찾지 못했어요. 아직 작업이 없을 수 있어요.', aiTasks: [] };
    const row = findAiTaskRow_(sh, id);
    if (!row) return { ok: false, error: 'not_found', message: '해당 AI 작업을 찾지 못했어요. 이미 삭제됐을 수 있어요.', aiTasks: readAiTasks_(ss, tzOf_(ss)) };
    const before = aiTaskFromRow_(sh.getRange(row, 1, 1, AI_TASK_COLS).getValues()[0], tzOf_(ss));
    const t = shallow_(before);
    Object.keys(next).forEach(function (k) { t[k] = next[k]; });
    if (t.status === 'done') { if (!before.done_at) t.done_at = kstNow_(); }
    else t.done_at = '';
    sh.getRange(row, 1, 1, AI_TASK_COLS).setValues([aiTaskRow_(t)]);
    audit_(ss, p.__who, 'updateAiTask', id,
      JSON.stringify({ status: before.status, progress: before.progress, stage: before.stage }),
      JSON.stringify({ status: t.status, progress: t.progress, stage: t.stage }));
    bustCache_();
    return { ok: true, action: 'updateAiTask', task: t, aiTasks: readAiTasks_(ss, tzOf_(ss)) };
  });
}

/** action=deleteAiTask { id, who } — 관리 키만. 삭제 전 내용을 변경이력에 통째로 남긴다. */
function actDeleteAiTask_(p) {
  const id = text_(p.id);
  if (!id) return { ok: false, error: 'invalid_input', message: 'id 가 필요합니다.' };
  return withLock_(function () {
    const ss = openSheet_();
    const sh = ss.getSheetByName(AI_TASKS_TAB);
    if (!sh) return { ok: false, error: 'not_found', message: 'AI 작업을 찾지 못했어요.', aiTasks: [] };
    const row = findAiTaskRow_(sh, id);
    if (!row) return { ok: false, error: 'not_found', message: '해당 AI 작업을 찾지 못했어요. 이미 삭제됐을 수 있어요.', aiTasks: readAiTasks_(ss, tzOf_(ss)) };
    const before = JSON.stringify(sh.getRange(row, 1, 1, AI_TASK_COLS).getValues()[0]);
    sh.deleteRow(row);
    audit_(ss, p.__who, 'deleteAiTask', id, before, '');
    bustCache_();
    return { ok: true, action: 'deleteAiTask', deleted: id, aiTasks: readAiTasks_(ss, tzOf_(ss)) };
  });
}

/* ===== 변경이력 ===== */

function audit_(ss, who, action, target, before, after) {
  try {
    let sh = ss.getSheetByName(AUDIT_TAB);
    if (!sh) { sh = ss.insertSheet(AUDIT_TAB); sh.getRange(1, 1, 1, NEW_TABS[AUDIT_TAB].length).setValues([NEW_TABS[AUDIT_TAB]]); }
    appendRows_(sh, [[kstNow_(), String(who || ''), action, String(target || '').slice(0, 200), String(before == null ? '' : before).slice(0, 1000), String(after == null ? '' : after).slice(0, 1000)]]);
  } catch (err) { /* 이력 실패로 본 작업을 막지 않는다 */ }
}

/* ===== 설치 도우미 (편집기에서 직접 실행) ===== */

/** 새 탭 6개를 만들고(있으면 그대로) SKU원본을 재고 탭 코드로 처음 채운다. 기존 탭은 업무 H1 머리글 외에 건드리지 않는다. */
function setupTabs() {
  const ss = openSheet_();
  const made = ensureNewTabs_(ss);
  ensureTasksTab_(ss);
  const seeded = seedSkuMaster_(ss);
  const ctx = loadCtx_();
  const opening = writeOpening_(ctx, 'setup');
  audit_(ss, 'setup', 'setupTabs', '', '', '새 탭 ' + made.length + ' · SKU ' + seeded + ' · 기초재고 ' + opening);
  Logger.log('새로 만든 탭: %s', made.length ? made.join(', ') : '없음(이미 있음)');
  Logger.log('SKU원본에 추가한 코드: %s개 · 기초재고 줄: %s개', seeded, opening);
  return { made: made, seeded: seeded, opening: opening };
}

function ensureNewTabs_(ss) {
  const made = [];
  Object.keys(NEW_TABS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); made.push(name); }
    if (sh.getLastRow() < 1) {
      sh.getRange(1, 1, 1, NEW_TABS[name].length).setValues([NEW_TABS[name]]);
      try { sh.setFrozenRows(1); } catch (err) { /* 무시 */ }
    }
  });
  return made;
}

/** 재고 탭 코드 중 SKU원본에 없는 것만 추가 (이미 있는 줄은 고치지 않음) */
function seedSkuMaster_(ss) {
  const sh = ss.getSheetByName(SKU_TAB);
  const have = {};
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { have[normCode_(r[0])] = 1; });
  const stock = readTab_(ss, STOCK_TAB, STOCK_COLS, tzOf_(ss));
  const bases = {};
  stock.slice(1).forEach(function (r) { const c = normCode_(r[0]); if (c && c !== baseOf_(c)) bases[baseOf_(c)] = 1; });
  const rows = [];
  stock.slice(1).forEach(function (r) {
    const c = normCode_(r[0]);
    if (!c || have[c]) return;
    have[c] = 1;
    const base = baseOf_(c) || c;
    const isBase = c === base;
    rows.push([c, base, String(r[1] || ''), isBase ? '' : c.slice(base.length), isBase && bases[c] ? '대표(옵션 있음)' : '판매중', '재고 탭에서 가져옴 ' + kstToday_()]);
  });
  if (rows.length) appendRows_(sh, rows);
  return rows.length;
}

/** 관리 키 저장: setApiKey('새키') */
function setApiKey(newKey) {
  const k = String(newKey || '').trim();
  if (k.length < 12) { Logger.log('12자 이상 키를 넣어 주세요. 사용법: setApiKey("새-비밀키")'); return; }
  PropertiesService.getScriptProperties().setProperty('API_KEY', k);
  Logger.log('관리 키를 저장했습니다. 사무실 화면 연결 설정에 같은 값을 넣어 주세요.');
}

/** AI용 키 저장: setReadKey('AI용키') — 읽기·의견·업무 등록만 됩니다 */
function setReadKey(newKey) {
  const k = String(newKey || '').trim();
  if (k.length < 12) { Logger.log('12자 이상 키를 넣어 주세요.'); return; }
  PropertiesService.getScriptProperties().setProperty('READ_KEY', k);
  Logger.log('AI용 키를 저장했습니다. 삐끌·GPT·뮤즈 프롬프트의 키를 이 값으로 바꿔 주세요.');
}

/** 실행 로그로 연결 상태 확인 */
function checkDeploy() {
  const s = viewSummary_();
  Logger.log('v%s · 판매 7일 %s건 · 미발송 %s · 재고 음수 %s · 불일치 %s · 기재대기 %s · 보류 %s',
    s.version, s.sales.orders7, s.sales.unshipped, s.stock.negative, s.stock.mismatch, s.queue.기재대기, s.queue.보류);
  s.channels.forEach(function (c) { Logger.log('%s: 주문 탭 마지막 %s · 마지막 검증 %s', c.ch, c.tabLast || '-', c.lastRun || '-'); });
  Logger.log('관리 키 %s · AI용 키 %s · LEGACY_FULL %s · ALLOW_GET_WRITE %s',
    prop_('API_KEY') ? '설정됨' : '없음', prop_('READ_KEY') ? '설정됨' : '없음', switchOn_('LEGACY_FULL', true), switchOn_('ALLOW_GET_WRITE', true));
}

/* ===== 값 정리 ===== */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { try { lock.releaseLock(); } catch (err) { /* 무시 */ } }
}

function appendRows_(sh, rows) {
  if (!rows.length) return;
  const start = sh.getLastRow() + 1;
  sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}

function text_(v) { return String(v == null ? '' : v).trim(); }
function num_(v) { const n = Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, '')); return isFinite(n) ? n : 0; }
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

/** 셀 값 → JSON (날짜는 시트 시간대 문자열, 숫자는 소수 둘째 자리) */
function cell_(v, tz) {
  if (v === null || v === undefined) return '';
  if (isDate_(v)) {
    if (isNaN(v.getTime())) return '';
    const hms = Utilities.formatDate(v, tz, 'HH:mm:ss');
    if (hms === '00:00:00') return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
  }
  if (typeof v === 'number') return isFinite(v) ? Math.round(v * 100) / 100 : '';
  if (typeof v === 'string') return v;
  return String(v);
}

function kstNow_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'); }
function kstToday_() { return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'); }

/* ===== 시트 복사본 점검 (운영 시트에서는 실행되지 않음) ===== */

/**
 * 복사본 시트에서 한 번 실행: setupTabs → 수집 검증(같은 주문 2번) → 업무 중복 방지 → 원장 → 정리.
 * 시트 이름에 '테스트' 또는 '사본' 또는 'Copy' 가 없으면 아무것도 하지 않습니다.
 */
function runSelfTest() {
  const ss = openSheet_();
  if (!/테스트|사본|Copy/i.test(ss.getName())) { Logger.log('운영 시트로 보여 멈춥니다: %s', ss.getName()); return { ok: false, error: 'not_a_copy' }; }
  const log = [];
  const check = function (name, cond, detail) { log.push((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };

  const s1 = setupTabs();
  const s2 = setupTabs();
  check('setupTabs 두 번 실행해도 기초재고 중복 없음', s2.opening === 0 && s2.seeded === 0, '1회 ' + s1.opening + '줄, 2회 ' + s2.opening + '줄');

  const ctx = loadCtx_();
  const idx = loadSkuIndex_(ss, ctx.stockRows);
  const anySku = Object.keys(idx.sku).filter(function (c) { return c !== baseOf_(c); })[0] || '';
  const base = baseOf_(anySku);
  const T = '테스트채널';
  const orders = [
    { orderNo: 'T-1', itemNo: 'T-1-1', code: anySku, opt: '', name: 'self test', qty: 1, pay: 1000, status: '결제완료', date: kstToday_() },
    { orderNo: 'T-2', code: '', opt: '', name: 'self test', qty: 1, pay: 1000, status: '결제완료', date: kstToday_() },
    { orderNo: 'T-3', code: base, opt: '', name: 'self test', qty: 1, pay: 1000, status: '배송 완료', date: kstToday_() },
    { orderNo: 'T-4', code: anySku, opt: '', name: 'self test', qty: 1, pay: 0, status: '결제 완료', date: kstToday_() }
  ];
  const r1 = actIntakeOrders_({ channel: T, orders: orders, __who: '클로드' });
  const r2 = actIntakeOrders_({ channel: T, orders: orders, __who: '클로드' });
  check('코드 누락·기본코드·결제액0 주문은 보류', r1.counts.held === 3 && r1.counts.ready === 1, JSON.stringify(r1.counts));
  check('같은 주문 두 번 수집 → 전부 중복', r2.counts.duplicate === 4 && r2.counts.ready === 0 && r2.counts.held === 0, JSON.stringify(r2.counts));

  const k = 'stock:SELFTEST';
  const u1 = actUpsertTask_({ __who: '클로드', team: '재고관리', taskKey: k, title: '[재고 음수] 셀프테스트(SELFTEST)', note: '1차' });
  const u2 = actUpsertTask_({ __who: '클로드', team: '재고관리', taskKey: k, title: '[재고 음수] 셀프테스트(SELFTEST)', note: '2차' });
  const openK = (readTasks_(ss, tzOf_(ss)) || []).filter(function (t) { return t.key === k && t.status !== 'done'; });
  check('같은 SKU 재고 음수 업무는 1건만', u1.created && !u2.created && openK.length === 1, openK.length + '건');

  const lg = viewLedger_({ sku: anySku });
  check('원장 재현: 기초재고 기준 차이 0', lg.ok && lg.diff === 0, anySku + ' 판매가능 ' + (lg.ledger && lg.ledger.available) + ' / 재고 탭 ' + (lg.sheet && lg.sheet.cur));

  const sm = viewSummary_();
  const smSize = JSON.stringify(sm).length;
  check('summary 응답에 원본 행 없음', !sm.sales.length && smSize < 10240, Math.round(smSize / 1024) + 'KB');

  // 정리: 테스트 줄 지우기 (테스트 채널·테스트 업무만)
  openK.forEach(function (t) { actDeleteTask_({ id: t.id, __who: '클로드' }); });
  [HOLD_TAB, SYNC_TAB].forEach(function (name) {
    const sh = ss.getSheetByName(name);
    for (let r = sh.getLastRow(); r >= 2; r--) if (String(sh.getRange(r, name === HOLD_TAB ? 3 : 1).getValue()) === T) sh.deleteRow(r);
  });
  log.forEach(function (l) { Logger.log(l); });
  return { ok: log.every(function (l) { return l.indexOf('PASS') === 0; }), log: log };
}

/** 롤백 도우미: 새 탭 6개를 숨긴다(지우지 않음). 예전 Code.gs 는 이 탭들을 읽지 않으므로 숨기기만으로 충분합니다. */
function rollbackHideV4Tabs() {
  const ss = openSheet_();
  Object.keys(NEW_TABS).forEach(function (name) { const sh = ss.getSheetByName(name); if (sh) { try { sh.hideSheet(); } catch (err) { /* 무시 */ } } });
  Logger.log('새 탭을 숨겼습니다. 배포 관리에서 이전 버전을 고르면 롤백이 끝납니다.');
}
