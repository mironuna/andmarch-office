/**
 * office-api/Code.gs v5 — AI 작업실(AI작업 탭·view=ai_tasks·addAiTask·updateAiTask·deleteAiTask) 테스트.
 * 실행: node office-api/test/ai-tasks.js  (실제 시트 없이 gas-mock.js 의 가짜 시트로 돌린다)
 */
'use strict';
const assert = require('assert');
const { load } = require('./gas-mock');
const { build } = require('./fixture');

const ADMIN = 'admin-key-for-test-123';
const READER = 'reader-key-for-test-456';
const PROPS = { API_KEY: ADMIN, READ_KEY: READER };
let pass = 0, fail = 0;
const results = [];
function test(name, fn) {
  try { fn(); pass++; results.push('PASS ' + name); }
  catch (e) { fail++; results.push('FAIL ' + name + '\n     ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e)); }
}
const fresh = (opts) => load(build(), PROPS, opts);
const P = (g, body, key) => g.post(Object.assign({ key: key || ADMIN, who: '화면' }, body));
const tab = (g, name) => g.ss.getSheetByName(name);

test('v5: view=ai_tasks — 탭이 없어도 ok, 빈 목록 (version 6)', () => {
  const g = fresh();
  const r = P(g, { view: 'ai_tasks' }, READER);
  assert.strictEqual(r.ok, true); assert.strictEqual(r.version, 6); assert.strictEqual(r.view, 'ai_tasks');
  assert.strictEqual(r.count, 0); assert.deepStrictEqual(r.items, []);
  assert.strictEqual(tab(g, 'AI작업'), null); // 읽기만으로는 탭을 만들지 않는다
});

test('v5: addAiTask — 탭 생성·헤더·기본값(전부 선택, collaborate false)', () => {
  const g = fresh();
  const r = P(g, { action: 'addAiTask', title: '겨울 니트 재고 실사 방법', prompt: '매입 기준을 정리해줘' });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.action, 'addAiTask');
  const t = r.task;
  assert.match(t.id, /^a_\d{6}-\d{6}-[a-z0-9]{3}$/);
  assert.deepStrictEqual(t.assignees, ['claude', 'gemini', 'chatgpt']);
  assert.strictEqual(t.collaborate, false);
  assert.strictEqual(t.status, 'pending'); assert.strictEqual(t.progress, 0); assert.strictEqual(t.stage, '대기 중');
  assert.strictEqual(t.briefing, ''); assert.strictEqual(t.summary, ''); assert.strictEqual(t.done_at, '');
  assert.ok(t.created_at);
  const sh = tab(g, 'AI작업');
  assert.deepStrictEqual(sh.data[0].slice(0, 12), ['id', 'title', 'prompt', 'assignees', 'collaborate', 'status', 'progress', 'stage', 'briefing', 'summary', 'created_at', 'done_at']);
  assert.strictEqual(r.aiTasks.length, 1);
  assert.strictEqual(tab(g, '변경이력').data.slice(-1)[0][2], 'addAiTask');
});

test('v5: addAiTask — 담당 AI 지정(배열·콤마 문자열)·교차검증·1개 이하면 false', () => {
  const g = fresh();
  const a = P(g, { action: 'addAiTask', title: 'A', assignees: ['claude', 'gemini'], collaborate: true });
  assert.deepStrictEqual(a.task.assignees, ['claude', 'gemini']); assert.strictEqual(a.task.collaborate, true);
  const b = P(g, { action: 'addAiTask', title: 'B', assignees: 'chatgpt, claude', collaborate: 'true' });
  assert.deepStrictEqual(b.task.assignees, ['chatgpt', 'claude']); assert.strictEqual(b.task.collaborate, true);
  const c = P(g, { action: 'addAiTask', title: 'C', assignees: ['claude'], collaborate: true });
  assert.deepStrictEqual(c.task.assignees, ['claude']); assert.strictEqual(c.task.collaborate, false);
  const d = P(g, { action: 'addAiTask', title: 'D', assignees: 'gpt' });
  assert.strictEqual(d.error, 'invalid_input');
  const e = P(g, { action: 'addAiTask', title: '' });
  assert.strictEqual(e.error, 'invalid_input');
});

test('v5: reader(AI 키)도 addAiTask·updateAiTask 가능', () => {
  const g = fresh();
  const a = P(g, { action: 'addAiTask', title: '감시가 맡음' }, READER);
  assert.strictEqual(a.ok, true);
  const u = P(g, { action: 'updateAiTask', id: a.task.id, status: 'doing', progress: 30, stage: '클로드 답변 수집' }, READER);
  assert.strictEqual(u.ok, true); assert.strictEqual(u.task.status, 'doing'); assert.strictEqual(u.task.progress, 30);
});

test('v5: updateAiTask — done 이면 done_at 기록, 되돌리면 비움, summary·briefing 저장', () => {
  const g = fresh();
  const a = P(g, { action: 'addAiTask', title: '마켓 분석' }).task;
  const summary = '[클로드] 첫째 줄\n둘째 줄\n[제미나이] 다른 의견\n[챗지피티] 셋째';
  const u = P(g, { action: 'updateAiTask', id: a.id, status: 'done', progress: 100, stage: '교차 검증 완료',
    briefing: '한 줄 브리핑', summary: summary });
  assert.strictEqual(u.ok, true);
  assert.strictEqual(u.task.status, 'done'); assert.strictEqual(u.task.progress, 100);
  assert.strictEqual(u.task.stage, '교차 검증 완료'); assert.strictEqual(u.task.briefing, '한 줄 브리핑');
  assert.strictEqual(u.task.summary, summary); assert.ok(u.task.done_at);
  // view 로 다시 읽어도 그대로
  const v = P(g, { view: 'ai_tasks' }, READER);
  assert.strictEqual(v.items[0].summary, summary); assert.strictEqual(v.items[0].status, 'done');
  // 되돌리기 → done_at 비움
  const back = P(g, { action: 'updateAiTask', id: a.id, status: 'doing', progress: 50 });
  assert.strictEqual(back.task.status, 'doing'); assert.strictEqual(back.task.done_at, '');
  // 다시 done → done_at 새로 기록
  const again = P(g, { action: 'updateAiTask', id: a.id, status: 'done' });
  assert.ok(again.task.done_at);
});

test('v5: updateAiTask — 검증(범위·모르는 status·없는 id·바꿀 필드 없음)', () => {
  const g = fresh();
  const a = P(g, { action: 'addAiTask', title: '검증' }).task;
  assert.strictEqual(P(g, { action: 'updateAiTask', id: a.id, progress: 101 }).error, 'invalid_input');
  assert.strictEqual(P(g, { action: 'updateAiTask', id: a.id, progress: -1 }).error, 'invalid_input');
  assert.strictEqual(P(g, { action: 'updateAiTask', id: a.id, status: 'wait' }).error, 'invalid_input');
  assert.strictEqual(P(g, { action: 'updateAiTask', id: a.id }).error, 'invalid_input');
  assert.strictEqual(P(g, { action: 'updateAiTask', id: 'a_nope', status: 'done' }).error, 'not_found');
  assert.strictEqual(P(g, { action: 'updateAiTask', id: a.id, summary: 'x'.repeat(20001) }).error, 'too_long');
  assert.strictEqual(P(g, { action: 'updateAiTask', id: a.id, stage: 's'.repeat(201) }).error, 'too_long');
});

test('v5: deleteAiTask 는 관리 키만, 삭제 전 내용이 변경이력에 남고 목록 원복', () => {
  const g = fresh();
  const a = P(g, { action: 'addAiTask', title: '지울 작업' }).task;
  const f = P(g, { action: 'deleteAiTask', id: a.id }, READER);
  assert.strictEqual(f.error, 'forbidden');
  const d = P(g, { action: 'deleteAiTask', id: a.id });
  assert.strictEqual(d.ok, true); assert.strictEqual(d.deleted, a.id);
  assert.strictEqual(d.aiTasks.length, 0);
  assert.strictEqual(P(g, { view: 'ai_tasks' }).count, 0);
  const last = tab(g, '변경이력').data.slice(-1)[0];
  assert.strictEqual(last[2], 'deleteAiTask'); assert.ok(String(last[4]).indexOf('지울 작업') >= 0);
  assert.strictEqual(P(g, { action: 'deleteAiTask', id: a.id }).error, 'not_found');
});

test('v5: 최신순 정렬·dashboard 에 aiTasks 포함·캐시 무효화·summary 회귀 없음', () => {
  const g = fresh({ cache: true });
  // 캐시를 채운 뒤
  const d0 = P(g, { view: 'dashboard' });
  assert.deepStrictEqual(d0.aiTasks, []);
  assert.strictEqual(P(g, { view: 'summary' }).ok, true);
  // 쓰고 나서 dashboard 를 다시 부르면 새 작업이 보여야 한다 (bustCache_)
  const a = P(g, { action: 'addAiTask', title: '첫 작업' }).task;
  const d1 = P(g, { view: 'dashboard' });
  assert.strictEqual(d1.aiTasks.length, 1); assert.strictEqual(d1.aiTasks[0].id, a.id);
  // 기존 필드 그대로 (회귀)
  ['calc', 'stock', 'lines', 'orders', 'channels', 'queue', 'tasks', 'taskTeams', 'tabs'].forEach((k) => assert.ok(k in d1, k));
  // reader 도 dashboard·summary·tasks 정상
  assert.strictEqual(P(g, { view: 'dashboard' }, READER).ok, true);
  assert.strictEqual(P(g, { view: 'tasks' }, READER).ok, true);
  // 두 번째 작업 추가 → 최신순 목록(2건)과 dashboard 반영
  const b = P(g, { action: 'addAiTask', title: '둘째 작업' }).task;
  const d2 = P(g, { view: 'dashboard' }, READER);
  assert.strictEqual(d2.aiTasks.length, 2);
  assert.ok(d2.aiTasks.some((x) => x.id === b.id) && d2.aiTasks.some((x) => x.id === a.id));
});

console.log(results.join('\n'));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
