/**
 * office-api/Code.gs v4 테스트.  실행: node office-api/test/run.js
 * 실제 시트 없이 gas-mock.js 의 가짜 시트로 돌린다.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { load } = require('./gas-mock');
const { build, kstDay } = require('./fixture');

const ADMIN = 'admin-key-for-test-123';
const READER = 'reader-key-for-test-456';
const PROPS = { API_KEY: ADMIN, READ_KEY: READER };
let pass = 0, fail = 0;
const results = [];
function test(name, fn) {
  try { fn(); pass++; results.push('PASS ' + name); }
  catch (e) { fail++; results.push('FAIL ' + name + '\n     ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e)); }
}
const fresh = (props, opts) => load(build(), props || PROPS, opts);
const P = (g, body) => g.post(Object.assign({ key: ADMIN, who: '클로드' }, body));
const tab = (g, name) => g.ss.getSheetByName(name);

/* ---------- 1. 키·권한 ---------- */
test('키가 설정되지 않으면 모두 거절 (하드코딩 키 없음)', () => {
  const g = fresh({});
  const r = g.get({ key: 'andmarch' });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.error, 'unauthorized');
  const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  assert.ok(!/DEFAULT_KEY|'andmarch'/.test(src), 'Code.gs 에 키 문자열이 남아 있음');
});
test('AI용 키는 읽기·의견만, 삭제·토글 불가', () => {
  const g = fresh();
  assert.strictEqual(g.get({ key: READER, view: 'summary' }).ok, true);
  const d = g.post({ key: READER, who: 'GPT', action: 'deleteTask', id: 't_1' });
  assert.strictEqual(d.error, 'forbidden');
  const o = g.post({ key: READER, who: '구름이', action: 'addOpinion', id: 't_2', text: '유지 의견' });
  assert.strictEqual(o.ok, true);
});
test('AI용 키로 view 없이 부르면 전체 원본 대신 summary', () => {
  const g = fresh();
  const r = g.get({ key: READER });
  assert.strictEqual(r.view, 'summary'); assert.ok(!r.sales || !Array.isArray(r.sales));
});
test('쓰기는 POST + who 필요, GET 쓰기는 스위치로 끔', () => {
  const g = fresh();
  assert.strictEqual(g.post({ key: ADMIN, action: 'addTask', title: 'x' }).error, 'invalid_input'); // who 없음
  assert.strictEqual(g.get({ key: ADMIN, action: 'addTask', title: '예전 GET 쓰기' }).ok, true); // 전환 기간 허용
  g.store.ALLOW_GET_WRITE = 'off';
  assert.strictEqual(g.get({ key: ADMIN, action: 'addTask', title: 'GET 쓰기' }).error, 'post_required');
  assert.strictEqual(g.get({ key: ADMIN, action: 'upsertTask', title: '[재고 음수] x(AM-1)' }).error, 'post_required');
});
test('관리 키 GET 은 ALLOW_ADMIN_GET=off 로 막히고 POST 는 그대로', () => {
  const g = fresh();
  g.store.ALLOW_ADMIN_GET = 'off';
  assert.strictEqual(g.get({ key: ADMIN, view: 'summary' }).error, 'post_required');
  assert.strictEqual(P(g, { view: 'summary' }).ok, true);
  assert.strictEqual(g.get({ key: READER, view: 'summary' }).ok, true);
});
test('모든 쓰기가 변경이력에 남음 (작성자 포함)', () => {
  const g = fresh();
  P(g, { action: 'addTask', team: '대표실', title: '이력 확인' });
  const a = tab(g, '변경이력').data;
  assert.ok(a.length >= 2);
  assert.strictEqual(a[a.length - 1][1], '클로드'); assert.strictEqual(a[a.length - 1][2], 'addTask');
});

/* ---------- 2. 주문상태 표준화 ---------- */
test('주문상태 17가지 표기 → 표준 8개', () => {
  const g = fresh();
  const n = (s) => g.x.normStatus_(s).std;
  const cases = { '결제 완료': '결제완료', '결제완료': '결제완료', '구매 확정': '구매확정', '구매확정': '구매확정', '반품': '반품',
    '발송대기': '배송준비', '배송 완료': '배송완료', '배송완료': '배송완료', '배송준비': '배송준비', '배송중': '배송중', '배송중\n': '배송중',
    '상품 준비중': '배송준비', '상품 준비중배송중': '배송중', '중복취소': '중복취소', '취소': '취소', '취소 완료': '취소', '취소(재고복원)': '취소',
    'IN_TRANSIT': '배송중', 'CANCELLED': '취소', 'NEW_ORDER': '결제완료' };
  Object.keys(cases).forEach((k) => assert.strictEqual(n(k), cases[k], k));
  assert.strictEqual(g.x.normStatus_('상품 준비중배송중').mixed, true);
  assert.strictEqual(g.x.normStatus_('알수없음').ok, false);
});

/* ---------- 3. 수집 검증·보류·중복 ---------- */
function setup(g) { g.run('setupTabs'); }
const ord = (o) => Object.assign({ name: '큐브멍 긴팔티', qty: 1, pay: 23310, status: '결제완료', date: kstDay(0) }, o);

test('코드 누락·기본코드만·매핑없음·결제액0·옵션불일치는 보류, 정상은 기재대기', () => {
  const g = fresh(); setup(g);
  const r = P(g, { action: 'intakeOrders', channel: '에이블리', orders: [
    ord({ orderNo: 'N1', code: 'AM-059WH', opt: '화이트/FREE' }),
    ord({ orderNo: 'N2', code: '', opt: '그레이/FREE' }),
    ord({ orderNo: 'N3', code: 'AM-060', opt: '그레이', name: '버거독 맨투맨' }),
    ord({ orderNo: 'N4', code: 'AM-060GR', opt: '그레이/FREE', name: '버거독 맨투맨' }),
    ord({ orderNo: 'N5', code: 'AM-059WH', opt: '화이트/FREE', pay: 0 }),
    ord({ orderNo: 'N6', code: 'AM-059WH', opt: '그레이/FREE' }),
    ord({ orderNo: 'N7', code: 'AM-059GY', opt: '그레이', status: '???' }),
    ord({ orderNo: 'N8', code: 'AM-060LG', opt: '라이트그레이/FREE', name: '버거독 맨투맨' }) // 라이트그레이를 그레이로 오인하지 않음
  ] });
  assert.deepStrictEqual(r.counts, { read: 8, ready: 2, duplicate: 0, held: 6, failed: 0 });
  const q = tab(g, '수집큐').data;
  const H = q[0]; const col = (h) => H.indexOf(h);
  const by = {}; q.slice(1).forEach((row) => { by[row[col('주문번호')]] = row; });
  assert.strictEqual(by.N1[col('상태')], '기재대기'); assert.strictEqual(by.N1[col('sku')], 'AM-059WH');
  assert.match(by.N2[col('사유')], /코드없음/); assert.strictEqual(by.N2[col('제안sku')], 'AM-059GY');
  assert.match(by.N3[col('사유')], /기본코드만/); assert.strictEqual(by.N3[col('제안sku')], 'AM-060GY');
  assert.match(by.N4[col('사유')], /매핑없음/); assert.strictEqual(by.N4[col('제안sku')], 'AM-060GY');
  assert.match(by.N5[col('사유')], /결제액0/);
  assert.match(by.N6[col('사유')], /옵션불일치/); assert.strictEqual(by.N6[col('제안sku')], 'AM-059GY');
  assert.match(by.N7[col('사유')], /상태미상/);
  // 판매내역은 그대로
  assert.strictEqual(tab(g, '판매내역').data.length, build()['판매내역'].length);
});
test('같은 주문을 두 번 수집해도 수집큐에 한 번만', () => {
  const g = fresh(); setup(g);
  const orders = [ord({ orderNo: 'D1', code: 'AM-059WH', opt: '화이트/FREE' }), ord({ orderNo: 'D2', code: '', opt: '' })];
  P(g, { action: 'intakeOrders', channel: '에이블리', orders });
  const before = tab(g, '수집큐').getLastRow();
  const r2 = P(g, { action: 'intakeOrders', channel: '에이블리', orders });
  assert.deepStrictEqual([r2.counts.ready, r2.counts.held, r2.counts.duplicate], [0, 0, 2]);
  assert.strictEqual(tab(g, '수집큐').getLastRow(), before);
  // 같은 요청 안의 중복도
  const r3 = P(g, { action: 'intakeOrders', channel: '쿠팡', orders: [ord({ orderNo: 'X', code: 'AM-059WH', opt: '화이트' }), ord({ orderNo: 'X', code: 'AM-059WH', opt: '화이트' })] });
  assert.strictEqual(r3.counts.duplicate, 1);
});
test('판매내역에 이미 있는 주문은 중복 (코드가 판매내역에서 고쳐진 경우 포함)', () => {
  const g = fresh(); setup(g);
  const r = P(g, { action: 'intakeOrders', channel: '스마트스토어', orders: [
    ord({ orderNo: 'S300', code: 'AM-060GR', opt: '그레이', name: '버거독 맨투맨' }), // 판매내역엔 AM-060 으로 1줄
    ord({ orderNo: 'S301', code: 'AM-059GY', opt: '그레이', name: '큐브멍 긴팔티' })
  ] });
  assert.strictEqual(r.counts.duplicate, 2, JSON.stringify(r.result));
  assert.match(r.result.duplicate[0].where, /판매내역 \d+행/);
});
test('주문상품 단위 고유키: 같은 주문번호의 다른 상품은 따로 받음', () => {
  const g = fresh(); setup(g);
  const r = P(g, { action: 'intakeOrders', channel: '지그재그', orders: [
    ord({ orderNo: 'Z1', itemNo: 'Z1-1', code: 'AM-059WH', opt: '화이트' }),
    ord({ orderNo: 'Z1', itemNo: 'Z1-2', code: 'AM-059GY', opt: '그레이' }),
    ord({ orderNo: 'Z1', itemNo: 'Z1-1', code: 'AM-059WH', opt: '화이트' })
  ] });
  assert.deepStrictEqual([r.counts.ready, r.counts.duplicate], [2, 1]);
  assert.notStrictEqual(g.x.itemKey_('쿠팡', 'C1', '', 'AM-059WH', '화이트'), g.x.itemKey_('쿠팡', 'C1', '', 'AM-059GY', '그레이'));
});
test('기재대기 → 판매내역에 들어오면 reconcileQueue 로 기재됨', () => {
  const g = fresh(); setup(g);
  P(g, { action: 'intakeOrders', channel: '쿠팡', orders: [ord({ orderNo: 'C900', code: 'AM-059WH', opt: '화이트' })] });
  let h = P(g, { view: 'holds' });
  assert.strictEqual(h.items.length, 1); assert.strictEqual(h.items[0].상태, '기재대기');
  // 대표님이 통합웹앱으로 판매내역에 기재했다고 가정
  tab(g, '판매내역').appendRow([kstDay(0), '쿠팡', '큐브멍 긴팔티', 'AM-059WH', '화이트', 1, 26900, '', 'C900', '결제완료', '', '']);
  const r = P(g, { action: 'reconcileQueue' });
  assert.strictEqual(r.marked, 1);
  h = P(g, { view: 'holds' });
  assert.strictEqual(h.items.length, 0); assert.strictEqual(h.counts.기재됨, 1);
});
test('보류 처리(반영) → 채널코드매핑 추가, 다음 수집부터 자동 통과', () => {
  const g = fresh(); setup(g);
  P(g, { action: 'intakeOrders', channel: '에이블리', orders: [ord({ orderNo: 'M1', code: 'AM-060GR', opt: '그레이/FREE', name: '버거독' })] });
  const id = tab(g, '수집큐').data[1][0];
  const r = P(g, { action: 'resolveHold', id, decision: '반영', sku: 'AM-060GY', who: '대표님' });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.mapping.sku, 'AM-060GY');
  const r2 = P(g, { action: 'intakeOrders', channel: '에이블리', orders: [ord({ orderNo: 'M2', code: 'AM-060GR', opt: '그레이/FREE', name: '버거독' })] });
  assert.strictEqual(r2.counts.ready, 1, JSON.stringify(r2.result));
});
test('채널 코드가 바뀌어도 매핑 이력 유지 (지우지 않고 종료일)', () => {
  const g = fresh(); setup(g);
  P(g, { action: 'addMapping', channel: '에이블리', code: 'AM-060GR', sku: 'AM-060GY', reason: '1차' });
  tab(g, '채널코드매핑').data[1][4] = kstDay(-5); // 1차 매핑은 5일 전부터 쓰던 것으로
  P(g, { action: 'addMapping', channel: '에이블리', code: 'AM-060GR', sku: 'AM-060LG', reason: '정정' });
  const m = tab(g, '채널코드매핑').data.slice(1);
  assert.strictEqual(m.length, 2);
  assert.ok(m[0][5], '첫 매핑에 종료일'); assert.strictEqual(m[1][5], '');
  // 같은 내용 다시 → 그대로
  const r = P(g, { action: 'addMapping', channel: '에이블리', code: 'AM-060GR', sku: 'AM-060LG' });
  assert.strictEqual(r.mapping.unchanged, true);
  // 과거 날짜 주문은 옛 매핑으로 해석
  const idx = g.x.loadSkuIndex_(g.ss, tab(g, '재고').data);
  const old = g.x.validateOrder_({ ch: '에이블리', orderNo: 'P', code: 'AM-060GR', opt: '', qty: 1, pay: 1, status: '결제완료', date: kstDay(-1) }, idx);
  const now = g.x.validateOrder_({ ch: '에이블리', orderNo: 'Q', code: 'AM-060GR', opt: '', qty: 1, pay: 1, status: '결제완료', date: kstDay(0) }, idx);
  assert.strictEqual(old.sku, 'AM-060GY'); assert.strictEqual(now.sku, 'AM-060LG');
});
test('동기화로그·summary 에 채널별 마지막 동기화와 실패 건수', () => {
  const g = fresh(); setup(g);
  P(g, { action: 'intakeOrders', channel: '쿠팡', who: '주문관리', orders: [ord({ orderNo: 'L1', code: 'AM-059WH', opt: '화이트' }), ord({ orderNo: 'L2', code: '' })] });
  const s = P(g, { view: 'summary' });
  const cp = s.channels.find((c) => c.ch === '쿠팡');
  assert.ok(cp.lastRun); assert.strictEqual(cp.lastCounts.held, 1); assert.strictEqual(cp.held24h, 1);
  assert.ok(cp.tabLast.startsWith(kstDay(-8)));
  assert.strictEqual(s.queue.기재대기, 1); assert.strictEqual(s.queue.보류, 1);
});

/* ---------- 4. 업무 중복 방지 ---------- */
test('같은 SKU 재고 음수 업무는 한 건만 — 기존 [재고 부족] 업무와도 묶임', () => {
  const g = fresh(); setup(g);
  const r1 = P(g, { action: 'scanStock', who: '주문관리' });
  const r2 = P(g, { action: 'scanStock', who: '주문관리' });
  assert.strictEqual(r1.negative, 3);
  const tasks = g.x.readTasks_(g.ss, 'Asia/Seoul').filter((t) => t.status !== 'done' && /^stock:/.test(t.key));
  const keys = JSON.parse(JSON.stringify(tasks.map((t) => t.key).sort()));
  assert.deepStrictEqual(keys, ['stock:AM-059GY', 'stock:AM-059WH', 'stock:AM-060GY']);
  const wh = r1.results.find((x) => x.sku === 'AM-059WH');
  assert.strictEqual(wh.created, false); assert.strictEqual(wh.task, 't_1'); // 기존 [재고 부족] 업무 갱신
  assert.ok(r2.results.every((x) => x.created === false));
  const note = tasks.find((t) => t.key === 'stock:AM-059WH').note;
  assert.strictEqual((note.match(/\[갱신 /g) || []).length, 1, '갱신 줄은 하나만 유지');
});
test('addTask 로 [재고 음수] 제목을 올려도 중복 생성 안 됨 (예전 루틴 호환)', () => {
  const g = fresh(); setup(g);
  const before = g.x.readTasks_(g.ss, 'Asia/Seoul').length;
  const r = g.get({ key: ADMIN, action: 'addTask', team: '재고관리', title: '[재고 음수] 큐브멍 피치기모 긴팔티_화이트(AM-059WH)', note: '현재고 -6' });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.created, false);
  assert.strictEqual(g.x.readTasks_(g.ss, 'Asia/Seoul').length, before);
});
test('완료된 업무와 같은 키면 새로 만든다', () => {
  const g = fresh(); setup(g);
  P(g, { action: 'toggleTask', id: 't_1' });
  const r = P(g, { action: 'upsertTask', team: '재고관리', title: '[재고 음수] 큐브멍(AM-059WH)', note: '재발' });
  assert.strictEqual(r.created, true);
});

/* ---------- 5. 재고 원장 ---------- */
test('setupTabs: 새 탭 6개 + SKU원본 + 기초재고, 두 번 실행해도 그대로', () => {
  const g = fresh();
  const r1 = g.run('setupTabs');
  const r2 = g.run('setupTabs');
  assert.strictEqual(r1.made.length, 6); assert.strictEqual(r1.opening, 5); assert.strictEqual(r1.seeded, 5);
  assert.strictEqual(r2.made.length, 0); assert.strictEqual(r2.opening, 0); assert.strictEqual(r2.seeded, 0);
  // 기존 탭 값은 그대로 (업무 H1 머리글만 추가)
  const b = build();
  ['판매내역', '재고', '매입내역'].forEach((n) => assert.deepStrictEqual(tab(g, n).data, b[n], n));
  assert.strictEqual(tab(g, '업무').data[0][7], 'key');
});
test('원장 재현: 기초재고 직후 모든 SKU 차이 0', () => {
  const g = fresh(); setup(g);
  const all = P(g, { view: 'ledger' });
  assert.strictEqual(all.hasOpening, true);
  assert.strictEqual(all.diffCount, 0, JSON.stringify(all.skus.filter((s) => s.diff)));
});
test('원장 재현: 이후 판매·취소·반품·입고·실사조정을 반영하면 재고 탭과 일치', () => {
  const g = fresh(); setup(g);
  const S = tab(g, '판매내역'), K = tab(g, '재고'), C = tab(g, '매입내역');
  const curRow = (code) => K.data.findIndex((r) => r[0] === code);
  const bump = (code, d) => { K.data[curRow(code)][2] += d; };
  // 내일 판매 1 (미출고) → 재고 탭 수식이 1 빠진다고 가정
  S.appendRow([kstDay(1), '에이블리', '큐브멍', 'AM-059WH', '화이트', 1, 23310, '', 'A900', '배송준비', '', '']); bump('AM-059WH', -1);
  // 내일 입고 10
  C.appendRow([kstDay(1), 'AM-059WH', 10, 9000, 90000, '', '']); bump('AM-059WH', 10);
  // 기초일 이전 주문(A103 첫 줄)이 오늘 취소됨 → 재고 +1
  const row = S.data.findIndex((r) => r[8] === 'A103'); S.data[row][9] = '취소'; bump('AM-059WH', 1);
  // 반품 1건 (내일 판매 후 반품) → 재고 0 변화
  S.appendRow([kstDay(1), '쿠팡', '큐브멍', 'AM-059WH', '화이트', 1, 26900, '', 'C901', '반품', '', '']);
  // 실사조정 −2 (재고 탭에 수기로 −2, 원장에 이벤트)
  bump('AM-059WH', -2); P(g, { action: 'addAdjust', sku: 'AM-059WH', qty: -2, type: '실사조정', memo: '12/15 실사', who: '대표님' });
  const l = P(g, { view: 'ledger', sku: 'AM-059WH' });
  assert.strictEqual(l.diff, 0, JSON.stringify(l.ledger) + ' sheet ' + l.sheet.cur + '\n' + JSON.stringify(l.events, null, 0));
  assert.ok(l.events.some((e) => e.type === '기초이전변동' && e.qty === 1));
  assert.ok(l.events.some((e) => e.type === '실사조정' && e.qty === -2));
  // 예약 = 출고 안 된 유효 판매 (A103 둘째 줄 + A900) → 실물 = 판매가능 + 예약
  assert.strictEqual(l.ledger.reserved, 2); assert.strictEqual(l.ledger.physical, l.ledger.available + 2);
});
test('원장 설명: 재고 탭에만 있는 수기 조정과 기본 코드 판매를 짚음', () => {
  const g = fresh(); setup(g);
  tab(g, '재고').data[4][2] += 3; // AM-007(단일) 이 아니라 AM-060LG 를 원장 없이 +3
  const l = P(g, { view: 'ledger', sku: 'AM-060LG' });
  assert.strictEqual(l.diff, 3);
  assert.ok(l.reasons.some((x) => /원인 후보/.test(x)));
  tab(g, '판매내역').appendRow([kstDay(1), '스마트스토어', '버거독', 'AM-060', '그레이', 1, 26900, '', 'S999', '결제완료', '', '']);
  const l2 = P(g, { view: 'ledger', sku: 'AM-060GY' });
  assert.ok(l2.reasons.some((x) => /기본 코드 AM-060/.test(x)), JSON.stringify(l2.reasons));
});
test('rebuildLedger: 기초·수기 줄은 남기고 자동 줄만 다시 씀', () => {
  const g = fresh(); setup(g);
  P(g, { action: 'addAdjust', sku: 'AM-060LG', qty: 1, type: '실사조정', who: '대표님' });
  const r1 = P(g, { action: 'rebuildLedger' });
  const r2 = P(g, { action: 'rebuildLedger' });
  assert.strictEqual(r1.rows, r2.rows);
  const src = tab(g, '재고원장').data.slice(1).map((r) => String(r[5]));
  assert.strictEqual(src.filter((s) => s === '기초').length, 5);
  assert.strictEqual(src.filter((s) => s === '수기').length, 1);
});

/* ---------- 6. 응답 축소·개인정보 ---------- */
test('view 응답에 주문번호·송장·연락처 원본이 없음', () => {
  const g = fresh(); setup(g);
  P(g, { action: 'intakeOrders', channel: '쿠팡', orders: [ord({ orderNo: 'SECRET-ORDER-777', code: '' })] });
  const secrets = ['C200', 'A103', 'S300', '1111-2222-3333', '010-0000-0000', 'SECRET-ORDER-777', '구매자'];
  ['summary', 'tasks', 'meeting', 'stock_exceptions', 'holds', 'dashboard', 'weekly', 'sync', 'po'].forEach((v) => {
    const r = P(g, { view: v });
    assert.strictEqual(r.ok, true, v + ' ' + r.message);
    const j = JSON.stringify(r);
    secrets.forEach((s) => assert.ok(j.indexOf('"' + s + '"') < 0 && j.indexOf(s + '"') < 0, v + ' 에 ' + s));
  });
  const sum = JSON.stringify(P(g, { view: 'summary' }));
  assert.ok(sum.length < 10240, 'summary ' + sum.length);
});
test('tasks·meeting 분리: 업무함에 회의 안건 없음, 회의실엔 회의만', () => {
  const g = fresh();
  const t = P(g, { view: 'tasks' }), m = P(g, { view: 'meeting' });
  assert.ok(t.tasks.every((x) => !/^\[회의:/.test(x.title)));
  assert.ok(t.tasks.every((x) => x.status === 'open'));
  assert.deepStrictEqual(m.items.map((x) => x.id), ['t_2']);
});
test('v3.1 호환: action=meeting 읽기, client_id 로 의견·안건 중복 방지, 구름이 허용', () => {
  const g = fresh();
  const m = g.get({ key: ADMIN, action: 'meeting' });
  assert.strictEqual(m.ok, true); assert.deepStrictEqual(m.tasks.map((x) => x.id), ['t_2']);
  const o1 = P(g, { who: '구름이', action: 'addOpinion', id: 't_2', text: '의견A', client_id: 'op_abc' });
  const o2 = P(g, { who: '구름이', action: 'addOpinion', id: 't_2', text: '의견A', client_id: 'op_abc' });
  assert.strictEqual(o1.ok, true); assert.strictEqual(o2.duplicate, true);
  const note = P(g, { view: 'meeting' }).items[0].note;
  assert.strictEqual(note.split('|op_abc]').length - 1, 1);
  assert.ok(/\[구름이\|\d{4}-\d\d-\d\d \d\d:\d\d\|op_abc\] 의견A/.test(note));
  const a1 = P(g, { action: 'addTask', title: '[회의:앤드마치] 새 안건', note: '[대표님] 내용', client_id: 'mt_1' });
  const a2 = P(g, { action: 'addTask', title: '[회의:앤드마치] 새 안건', note: '[대표님] 내용', client_id: 'mt_1' });
  assert.strictEqual(a2.duplicate, true); assert.strictEqual(a2.task.id, a1.task.id);
  const gpt = g.post({ key: READER, who: 'GPT', action: 'addOpinion', id: 't_2', text: 'GPT 의견', client_id: 'op_gpt1' });
  assert.strictEqual(gpt.ok, true); assert.ok(/\[GPT\|[^\]]*\|op_gpt1\] GPT 의견/.test(gpt.task.note));
  const big = P(g, { who: '클로드', action: 'addOpinion', id: 't_2', text: 'x'.repeat(2001) });
  assert.strictEqual(big.error, 'too_long');
});
test('stock_exceptions: 음수·불일치·기본코드 행·재고 없는 코드·판매내역 중복 줄', () => {
  const g = fresh();
  const e = P(g, { view: 'stock_exceptions' });
  assert.deepStrictEqual(e.negative.map((x) => x.code), ['AM-059WH', 'AM-059GY', 'AM-060GY']);
  assert.deepStrictEqual(e.mismatch.map((x) => x.code), ['AM-007']);
  assert.deepStrictEqual(e.baseCodeRows.map((x) => x.code), ['AM-007']);
  assert.ok(e.notInStock.some((x) => x.code === 'AM-060'));
  assert.strictEqual(e.duplicateSalesLines.length, 1);
});
test('checkorder: 판매내역·수집큐 중복 확인', () => {
  const g = fresh(); setup(g);
  assert.strictEqual(P(g, { view: 'checkorder', channel: '쿠팡', orderNo: 'C200' }).salesRow, 3);
  assert.strictEqual(P(g, { view: 'checkorder', channel: '쿠팡', orderNo: 'NONE' }).exists, false);
});

/* ---------- 7. 기존 화면 계산과 같은지 ---------- */
test('dashboard 집계 = 기존 화면(index.html CORE) 계산', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
  const m = html.match(/const CORE=\(function\(\)\{[\s\S]*?\n\}\)\(\);/);
  assert.ok(m, 'index.html 에서 CORE 를 찾지 못함');
  const CORE = new Function(m[0] + '\nreturn CORE;')();
  const g = fresh();
  const legacy = g.get({ key: ADMIN }); // 예전 전체 응답 (전환 기간)
  assert.strictEqual(legacy.legacy, true);
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const want = CORE.andmarch(CORE.parseSales(legacy.sales), CORE.parseStock(legacy.stock), CORE.parseCost(legacy.cost), today);
  const got = P(g, { view: 'dashboard' }).calc;
  const strip = (a) => JSON.parse(JSON.stringify(a, (k, v) => (k === 'orderNo' || k === 'row' || k === 'inv' || k === 'orders' ? undefined : v)));
  Object.keys(want).forEach((k) => {
    if (k === 'noStockList') { assert.deepStrictEqual(got[k].map((x) => [x.code, x.n, x.qty]), want[k].map((x) => [x.code, x.n, x.qty]), k); return; }
    assert.deepStrictEqual(strip(got[k]), strip(want[k]), k);
  });
  // 같은 코드가 Code.gs 에도 그대로 들어 있는지 (한쪽만 고치는 것 방지)
  const gs = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  assert.ok(gs.indexOf(m[0].replace('const CORE=(function(){', '')) > 0, 'Code.gs 의 CORE_ 가 index.html CORE 와 다름');
});
test('weekly: 10주 판매 줄, 주문번호는 익명 키로 같은 주문끼리 묶임', () => {
  const g = fresh();
  const w = P(g, { view: 'weekly' });
  const a103 = w.lines.rows.filter((l) => l[2] === 'AM-059WH' && l[5] === '배송준비');
  assert.strictEqual(a103.length, 2); assert.strictEqual(a103[0][6], a103[1][6]); assert.ok(/^o\d+$/.test(a103[0][6]));
  assert.strictEqual(w.lines.names[a103[0][7]], '큐브멍 긴팔티');
});

/* ---------- 8. 복사본 자체 점검 ---------- */
test('runSelfTest 는 운영 시트 이름이면 아무것도 하지 않음', () => {
  const g = fresh();
  const r = g.run('runSelfTest');
  assert.strictEqual(r.error, 'not_a_copy');
  assert.strictEqual(g.ss.getSheetByName('수집큐'), null);
});
test('runSelfTest 를 복사본에서 돌리면 전부 PASS, 테스트 줄은 정리됨', () => {
  const g = load(build(), PROPS, { name: '앤드마치_판매내역 사본' });
  const r = g.run('runSelfTest');
  assert.strictEqual(r.ok, true, r.log.join('\n'));
  assert.ok(!tab(g, '수집큐').data.slice(1).some((x) => x[2] === '테스트채널'));
  assert.ok(!g.x.readTasks_(g.ss, 'Asia/Seoul').some((t) => t.key === 'stock:SELFTEST'));
});
test('rollbackHideV4Tabs: 새 탭은 숨기기만, 지우지 않음', () => {
  const g = fresh(); setup(g);
  g.run('rollbackHideV4Tabs');
  ['SKU원본', '채널코드매핑', '수집큐', '재고원장', '동기화로그', '변경이력'].forEach((n) => { assert.ok(tab(g, n)); assert.strictEqual(tab(g, n).hidden, true); });
});

console.log(results.join('\n'));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
