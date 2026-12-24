/** 결론 승인 버튼(v6) 테스트.  실행: node office-api/test/decisions.js */
'use strict';
const assert = require('assert');
const { load } = require('./gas-mock');
const { build } = require('./fixture');

const ADMIN = 'admin-key-for-test-123', READER = 'reader-key-for-test-456';
let pass = 0, fail = 0;
function test(name, fn) { try { fn(); pass++; console.log('PASS ' + name); } catch (e) { fail++; console.log('FAIL ' + name + '\n' + e.stack); } }
const fresh = () => load(build(), { API_KEY: ADMIN, READ_KEY: READER });
const conclude = (g, text) => assert.ok(g.post({ key: READER, action: 'addOpinion', id: 't_2', who: '결론', text }).ok);
const item = (g) => g.post({ key: READER, view: 'meeting' }).items.filter((t) => t.id === 't_2')[0];
const set = (g, decision, choice, over) => g.post(Object.assign({ key: ADMIN, who: '화면', action: 'setDecision', id: 't_2', decision, choice }, over));
const BODY = '【결론】 결론: 광고는 꺼 둡니다\n담당: 클로드\n결정할 일:\n1) 광고를 계속 꺼 둔다\n2) 쿠폰을 1만원까지 쓴다\n완료 기준: 확인';

test('결론이 없으면 결정할 일도 없음', () => assert.deepStrictEqual(item(fresh()).decisions, []));
test("'결정할 일' 칸은 줄마다 한 항목, 다른 칸은 섞이지 않음", () => {
  const g = fresh(); conclude(g, BODY);
  assert.deepStrictEqual(item(g).decisions.map((d) => d.text), ['광고를 계속 꺼 둔다', '쿠폰을 1만원까지 쓴다']);
});
test('한 줄에 ① ② 로 적어도 나뉘고, 없음이면 비어 있음', () => {
  const g = fresh(); conclude(g, '결론: 가\n결정할 일: ① 하나 한다 ② 둘 한다(12/26)');
  assert.deepStrictEqual(item(g).decisions.map((d) => d.text), ['하나 한다', '둘 한다(12/26)']);
  conclude(g, '결론: 나\n결정할 일: 없음'); assert.deepStrictEqual(item(g).decisions, []);
});
test('칸이 없는 예전 결론은 결론 전체가 한 항목, 이미 승인 적힌 결론은 제외', () => {
  const g = fresh(); conclude(g, '【결론】 결론: (대표님 승인 대기) 광고를 끕니다.\n다음 행동: ① 끄기');
  const d = item(g).decisions; assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].text, '광고를 끕니다.'); assert.strictEqual(d[0].detail, '① 끄기'); assert.strictEqual(d[0].whole, true);
  conclude(g, '【결론】 결론: 대표님 승인(12/22)으로 진행.'); assert.deepStrictEqual(item(g).decisions, []);
});
test('AI용 키·AI 이름으로는 승인 불가, GET 도 불가', () => {
  const g = fresh(); conclude(g, BODY); const k = item(g).decisions[0].key;
  assert.strictEqual(set(g, k, 'approve', { key: READER, who: '대표님' }).error, 'forbidden');
  assert.strictEqual(set(g, k, 'approve', { who: '클로드' }).error, 'forbidden');
  assert.strictEqual(g.get({ key: ADMIN, who: '화면', action: 'setDecision', id: 't_2', decision: k, choice: 'approve' }).error, 'post_required');
  assert.strictEqual(g.ss.getSheetByName('결재'), null); assert.strictEqual(item(g).decisions[0].choice, '');
});
test('승인·승인 안 함·다시 고르기가 저장되고 AI 가 읽음', () => {
  const g = fresh(); conclude(g, BODY); const [a, b] = item(g).decisions;
  assert.strictEqual(set(g, a.key, 'approve').ok, true); set(g, a.key, 'approve'); set(g, b.key, 'reject');
  assert.deepStrictEqual(item(g).decisions.map((d) => d.choice), ['approve', 'reject']); assert.ok(item(g).decisions[0].at);
  assert.strictEqual(g.ss.getSheetByName('결재').getLastRow(), 3, '같은 선택은 두 번 쌓지 않음');
  set(g, a.key, 'clear'); assert.strictEqual(item(g).decisions[0].choice, '');
  assert.strictEqual(set(g, a.key, 'nope').error, 'invalid_input');
});
test('결론이 바뀌면 예전 승인은 옮겨 가지 않고 pastDecisions 로 남음', () => {
  const g = fresh(); conclude(g, BODY); const a = item(g).decisions[0]; set(g, a.key, 'approve');
  conclude(g, BODY.replace('1만원', '9만원'));
  assert.ok(item(g).decisions.every((d) => !d.choice)); assert.strictEqual(item(g).pastDecisions[0].text, a.text);
  assert.strictEqual(set(g, a.key, 'approve').error, 'changed');
});
test('완료된 안건은 승인 불가, 수식으로 시작하는 글은 글자로 저장', () => {
  const g = fresh(); conclude(g, '결론: 가\n결정할 일: =IMPORTXML("x")'); const k = item(g).decisions[0].key;
  set(g, k, 'approve'); assert.strictEqual(g.ss.getSheetByName('결재').data[1][3][0], "'");
  g.post({ key: ADMIN, who: '화면', action: 'toggleTask', id: 't_2' });
  assert.strictEqual(set(g, k, 'reject').error, 'closed');
});
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
