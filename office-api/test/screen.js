/**
 * 화면 전환 테스트: 같은 시트로 예전 전체 응답과 v4 view=dashboard 응답을 화면 buildModel 에 넣었을 때
 * 화면이 쓰는 값(calc·재고·주간보고)이 같은지.  실행: node office-api/test/screen.js
 */
'use strict';
const assert = require('assert');
const { load } = require('./gas-mock');
const { build } = require('./fixture');
const screen = require('./screen-probe');

const KEY = 'admin-key-for-test-123';
const g = load(build(), { API_KEY: KEY });
const legacy = JSON.parse(JSON.stringify(g.get({ key: KEY })));
const dash = JSON.parse(JSON.stringify(g.post({ key: KEY, view: 'dashboard', who: '화면' })));
assert.strictEqual(legacy.legacy, true); assert.strictEqual(dash.view, 'dashboard');
assert.ok(!dash.sales && !dash.cost, 'dashboard 에 원본 행이 있음');

const a = screen.buildModel(legacy), b = screen.buildModel(dash);
const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'orderNo' || k === 'inv' || k === 'orders' || k === 'row' ? undefined : v)));
let n = 0;
Object.keys(a.calc).forEach((k) => { assert.deepStrictEqual(strip(b.calc[k]), strip(a.calc[k]), 'calc.' + k); n++; });
assert.deepStrictEqual(Object.keys(b.cost).sort(), Object.keys(a.cost).sort(), 'cost 코드 목록');
Object.keys(a.stock).forEach((c) => ['name', 'cur', 'buying', 'rec'].forEach((f) => assert.strictEqual(b.stock[c][f], a.stock[c][f], c + '.' + f)));
assert.deepStrictEqual(b.orders, a.orders, 'orders');
assert.deepStrictEqual(b.tasks, a.tasks, 'tasks');
const wa = strip(screen.weeklyData(a)), wb = strip(screen.weeklyData(b));
delete wa.generated; delete wb.generated;
assert.deepStrictEqual(wb, wa, 'weeklyData');
// 표에 보이는 주문번호 칸은 시트 행 번호로
assert.ok(b.calc.unshippedList.every((x) => /^\d+행$/.test(x.orderNo) || x.orderNo === ''));
const size = (o) => Math.round(JSON.stringify(o).length / 1024 * 10) / 10;
console.log('PASS 화면 모델 동일 — calc 필드 ' + n + '개 · 재고 · 주간보고 · 업무. 응답 크기 예전 ' + size(legacy) + 'KB → dashboard ' + size(dash) + 'KB');
