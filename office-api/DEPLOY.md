# 사무실 API v4 — 배포·검증·롤백 순서

운영 시트에 붙이기 전에 **복사본 시트 + 테스트 배포**에서 먼저 확인합니다. 운영 전환은 대표님 승인 뒤에만 합니다.

## 0. 공개 저장소 노출 점검 결과 (2026-12-15)

| 위치 | 노출된 것 | 조치 |
| --- | --- | --- |
| `office-api/Code.gs` (v3까지, 커밋 abc1fb1·cc88e7f) | 비밀키 `andmarch` 하드코딩 | v4에서 삭제. **키 교체 필요** |
| `po/index.html` (커밋 dc4586f부터) | 사무실 API 주소 + `?key=andmarch` | 이 변경에서 삭제. 사무실 화면의 연결 설정을 같이 씀 |
| AI 인수인계 프롬프트 (GPT·뮤즈·삐끌) | 같은 키 | 새 AI용 키로 교체 |
| `index.html` `LINKS` | 시트 ID, 통합웹앱 주소 | 키는 아님. 통합웹앱 배포의 "액세스 권한"이 "나만"인지 확인 권장 |
| `po/apps-script-Index.html` | 통합웹앱 화면 원본 | 키·비밀번호는 없음 (스마트스토어 엑셀 복호화 기본값 `1234` 문구만) |
| `weekly/snapshot.json`, `po/products.json` | 주간 매출·상품명, 거래처·거래처 단가 | 키는 아님. 공개 저장소라 외부에서 보임 — 빼거나 비공개 저장소로 옮길지 결정 필요 |

git 기록에는 옛 키가 계속 남습니다. 기록을 지우는 대신 **키를 바꿔서 옛 키를 무효로 만드는 것**이 확실한 조치입니다.

## 1. 백업 (운영 시트, 배포 전 1회)

1. 운영 시트 `파일 > 버전 기록 > 현재 버전 이름 지정` → `v4 전`.
2. Apps Script `배포 > 배포 관리`에서 지금 버전 번호를 적어 둡니다.

## 2. 복사본 시트에서 검증

1. 운영 시트 `파일 > 사본 만들기` → 이름에 **`사본`** 또는 **`테스트`** 가 들어가게 둡니다(예: `앤드마치_판매내역 사본`).
   붙어 있는 Apps Script도 함께 복사됩니다.
2. 사본의 `확장 프로그램 > Apps Script`에서 `Code.gs` 내용을 이 저장소의 `office-api/Code.gs`로 바꿉니다.
3. 편집기에서 차례로 실행:
   - `setApiKey('테스트용-관리키-12자이상')`
   - `setReadKey('테스트용-AI키-12자이상')`
   - `runSelfTest` → 실행 로그에 `PASS` 6줄이 나와야 합니다. (시트 이름에 사본/테스트가 없으면 아무것도 하지 않습니다.)
     setupTabs 두 번 실행, 코드 누락·기본코드·결제액0 보류, 같은 주문 두 번 수집 → 중복, 같은 SKU 재고 음수 업무 1건, 원장 재현, summary 크기를 확인하고 테스트 줄은 지웁니다.
   - `checkDeploy` → 판매·재고·수집큐 숫자가 나오는지 확인.
4. `배포 > 새 배포 > 웹 앱`(다음 사용자로 실행: 나, 액세스: 모든 사용자)으로 **테스트 배포**를 만들고 그 URL로:
   - 사무실 화면 연결 설정에 테스트 URL·테스트 관리키 → 화면이 예전처럼 뜨는지
   - `po/` 발주서 페이지가 뜨는지
5. 롤백 연습: 사본에서 `rollbackHideV4Tabs` 실행 → 새 탭 6개가 숨겨지는지, `배포 관리`에서 이전 버전을 골라 화면이 그대로 뜨는지.

## 3. 운영 전환 (승인 후)

1. 운영 시트 Apps Script에 `Code.gs` 붙여넣기.
2. **새 키 저장**: `setApiKey('새-관리키')`, `setReadKey('새-AI키')`. 이 순간부터 옛 키 `andmarch`는 거절됩니다.
3. `setupTabs` 1회 실행 → 새 탭 6개, SKU원본, 재고원장 기초재고(opening balance)가 생깁니다. 기존 탭 값은 바뀌지 않고 `업무` 탭 H1에 `key` 머리글만 붙습니다.
4. `배포 관리 > 수정 > 새 버전` (웹앱 주소 그대로).
5. 사무실 화면 연결 설정에 새 관리키, AI 프롬프트에 새 AI키.
6. 화면 전환이 끝나면 스크립트 속성으로 예전 경로를 끕니다.
   - `ALLOW_ADMIN_GET=off` : 관리 키를 URL(GET)로 보내는 요청 거절
   - `ALLOW_GET_WRITE=off` : GET 쓰기(addTask 등) 거절
   - `LEGACY_FULL=off` : view 없는 전체 원본 응답 끄기. 이 PR의 화면은 v4 서버면 자동으로 `view=dashboard`(원본 행 없음, 약 1/3 크기)를 쓰므로, 화면·발주서가 정상인 것을 확인한 뒤 바로 꺼도 됩니다.

## 4. 롤백

| 되돌릴 것 | 방법 |
| --- | --- |
| API | `배포 관리 > 수정 > 버전`에서 1번에 적어 둔 번호 |
| 새 탭 | `rollbackHideV4Tabs` (숨기기만, 지우지 않음). 예전 코드는 새 탭을 읽지 않음 |
| 키 | 스크립트 속성 `API_KEY`를 이전 값으로. 단, 옛 키는 공개돼 있으므로 되돌리지 않는 것을 권장 |
| 화면·발주서 | 이 PR revert |
| 시트 전체 | 버전 기록 `v4 전` 복원 |

## 5. AI·루틴이 쓰는 방법 (v4)

읽기 (AI용 키, GET 가능):

```
GET {웹앱}?key={AI키}&view=summary
GET {웹앱}?key={AI키}&view=tasks | meeting | stock_exceptions | holds | sync
GET {웹앱}?key={AI키}&view=ledger&sku=AM-059WH
```

쓰기 (POST, 본문 JSON, `who` 필수):

```
POST {웹앱}  {"key":"…","action":"addOpinion","id":"t_…","who":"클로드","text":"의견"}
POST {웹앱}  {"key":"…","action":"upsertTask","who":"주문관리","team":"재고관리","title":"[재고 음수] 상품명(AM-059WH)","note":"현재고 -6"}
POST {웹앱}  {"key":"…","action":"scanStock","who":"주문관리"}
POST {웹앱}  {"key":"…","action":"intakeOrders","who":"주문관리","channel":"쿠팡",
              "orders":[{"orderNo":"…","itemNo":"…","code":"AM-059WH","opt":"화이트","name":"…","qty":1,"pay":26900,"status":"결제완료","date":"2026-12-15"}]}
```

- `intakeOrders`는 판매내역에 쓰지 않습니다(12/10 결정). 통과 → 수집큐 `기재대기`, 실패 → `보류`. 판매내역에 들어오면 `reconcileQueue`가 `기재됨`으로 바꿉니다.
- 관리 키만: `resolveHold`, `addMapping`, `addAdjust`(실사조정·매입중), `rebuildLedger`, `toggleTask`, `deleteTask`.

## 6. 통합웹앱 `addSale` 변경안 (배포 금지 파일 — 참고용)

통합웹앱은 같은 시트에 붙어 있으므로, 판매 등록 직전에 아래 확인을 넣으면 같은 주문상품의 두 번 등록을 막을 수 있습니다. 반영 여부와 시점은 대표님이 정합니다.

```js
// addSale(row) 안, 판매내역에 쓰기 전에
var dup = UrlFetchApp.fetch(OFFICE_API + '?key=' + READ_KEY + '&view=checkorder'
  + '&channel=' + encodeURIComponent(row.channel) + '&orderNo=' + encodeURIComponent(row.orderNo)
  + '&code=' + encodeURIComponent(row.code) + '&opt=' + encodeURIComponent(row.option));
if (JSON.parse(dup.getContentText()).salesRow) throw new Error('이미 판매내역에 있는 주문상품입니다.');
```

## 7. 결론 승인 버튼 (v6)

- 결론(`who=결론`) 본문 끝에 `결정할 일:` 칸을 두고 한 줄에 하나씩, 승인/승인 안 함으로 답할 수 있게 적습니다. 결정할 것이 없으면 `결정할 일: 없음`.
  칸이 없으면 결론 전체가 한 항목이 됩니다.
- 읽기(AI용 키): `view=meeting` 의 안건마다 `decisions`(지금 결론)·`pastDecisions`(바뀌기 전 결론에서 고른 것). `choice` 가 `approve`·`reject`, 빈 값이면 아직 안 고름.
- 쓰기: `setDecision {id, decision, choice}` 는 관리 키(화면)만. AI용 키는 `forbidden`.
- 메모에 `[대표님]` 이라고 적힌 글은 AI용 키로도 쓸 수 있으므로 승인으로 보지 않습니다. `decisions` 만 봅니다.
- 결론을 새로 올리면 버튼이 다시 '안 고름'이 됩니다. 이미 고른 결론은 바꿀 일이 있을 때만 다시 올립니다.
- 기록은 `결재` 탭에 한 줄씩 쌓입니다. 되돌리기는 배포 관리에서 이전 버전 선택(탭은 남아도 무해).
