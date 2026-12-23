/**
 * AI 작업실 화면 모델 테스트 — index.html buildModel·normalizeAiTasks·parseAiSummary.
 * 실행: node office-api/test/screen-ai.js
 */
'use strict';
const assert = require('assert');
const screen = require('./screen-probe');
const J = (v) => JSON.parse(JSON.stringify(v));

/* 1. buildModel: dashboard 응답의 aiTasks → MODEL.aiTasks (없으면 빈 배열) */
const base = { ok: true, version: 5, view: 'dashboard', today: '2026-12-23', calc: { unshipped: 0, unshippedList: [], waitList: [], waitCodes: {}, corruptList: [], noStockList: [], missList: [] },
  stock: {}, costCodes: [], lines: { names: [], rows: [] }, orders: {}, channels: [], queue: {}, tasks: [], taskTeams: [], tabs: {} };
const none = screen.buildModel(Object.assign({}, base));
assert.deepStrictEqual(J(none.aiTasks), []);

const full = Object.assign({}, base, { aiTasks: [
  { id: 'a_old', title: '옛 작업', prompt: 'p1', assignees: ['claude', 'gemini'], collaborate: true, status: 'done', progress: 100, stage: '완료', briefing: 'b', summary: '[클로드] 답', created_at: '2026-12-23 10:00', done_at: '2026-12-23 10:10' },
  { id: 'a_new', title: '새 작업', prompt: '', assignees: ['claude', 'nope', 'claude'], collaborate: false, status: 'weird', progress: 250, stage: '대기 중', briefing: '', summary: '', created_at: '2026-12-23 11:00', done_at: '' }
] });
const m = screen.buildModel(full);
assert.strictEqual(m.aiTasks.length, 2);
assert.strictEqual(m.aiTasks[0].id, 'a_new', 'created_at 내림차순');
assert.strictEqual(m.aiTasks[1].id, 'a_old');
assert.strictEqual(m.aiTasks[0].status, 'pending', '모르는 status → pending');
assert.strictEqual(m.aiTasks[0].progress, 100, 'progress 0~100 로 자름');
assert.deepStrictEqual(J(m.aiTasks[0].assignees), ['claude'], '허용 AI만·중복 제거');
assert.deepStrictEqual(J(m.aiTasks[1].assignees), ['claude', 'gemini']);
assert.strictEqual(m.aiTasks[1].collaborate, true);
assert.strictEqual(m.aiTasks[1].done_at, '2026-12-23 10:10');

/* 2. parseAiSummary: [클로드]/[제미나이]/[챗지피티]/[교차검증] 블록 나누기 */
const blocks = screen.parseAiSummary('[클로드] 첫 줄\n둘째 줄\n[제미나이] 다른 의견\n[챗지피티] 셋째\n[교차검증] 공통 결론\n마무리');
assert.deepStrictEqual(J(blocks.map((b) => b.key)), ['claude', 'gemini', 'chatgpt', 'cross']);
assert.strictEqual(blocks[0].text, '첫 줄\n둘째 줄');
assert.strictEqual(blocks[2].text, '셋째');
assert.strictEqual(blocks[3].text, '공통 결론\n마무리');
// 머리말 없는 글은 그대로 한 블록
assert.deepStrictEqual(J(screen.parseAiSummary('그냥 요약').map((b) => b.key)), ['']);

/* 3. aiItemHtml: 상태 배지·담당 칩·교차검증 배지·진행률·말풍선 클래스 */
const html = screen.aiItemHtml(m.aiTasks[1]);
assert.ok(html.indexOf('ai-st ') >= 0, '상태 배지');
assert.ok(html.indexOf('ai-chip claude') >= 0 && html.indexOf('ai-chip gemini') >= 0, '담당 AI 칩');
assert.ok(html.indexOf('ai-chip cross') >= 0, '교차검증 배지');
assert.ok(html.indexOf('aria-valuenow="100"') >= 0 && html.indexOf('width:100%') >= 0, '진행률 바');
assert.ok(html.indexOf('ai-brief') >= 0, 'briefing 블록');
assert.ok(html.indexOf('bub b-claude') >= 0, '클로드 말풍선');
assert.ok(html.indexOf('data-ai-del=') >= 0, '삭제 버튼');
assert.ok(html.indexOf('ai-item done') >= 0, '완료 카드');
const h2 = screen.aiItemHtml(m.aiTasks[0]);
assert.ok(h2.indexOf('ai-item') >= 0 && h2.indexOf('ai-bubbles') < 0, 'summary 없는 대기 작업');

console.log('PASS AI 작업실 화면 모델 — buildModel.aiTasks · normalize · parseAiSummary · aiItemHtml');
