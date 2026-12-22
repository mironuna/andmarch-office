# 시트 사본 검증 결과 (2026-12-22)

대상: `앤드마치_판매내역의 사본` 에 붙은 Apps Script (운영 시트·운영 배포는 손대지 않음)
코드: 이 브랜치 `office-api/Code.gs` (커밋 e2b713b, v3.1 회의실 기능 포함)

| 단계 | 결과 |
|---|---|
| runSelfTest (편집기) | 6개 모두 PASS — setupTabs 2회 중복 없음 · 코드누락/기본코드/결제액0 보류 · 같은 주문 2회 수집 전부 중복 · 재고음수 업무 1건 · 원장 차이 0 · summary 1KB |
| setupTabs | 새 탭 6개 생성, SKU원본 136개, 기초재고 136줄. 두 번째 실행은 0줄 |
| 테스트 키 | 스크립트 속성에만 저장(채팅·저장소에 없음). 예전 키 `andmarch` → unauthorized |
| 테스트 배포 (웹앱, 모든 사용자) | summary(AI 키) OK · dashboard 43KB(예전 전체 155KB) · po 8KB · action=meeting OK |
| 화면 계산 비교 (실데이터) | 예전 전체 응답 vs dashboard 로 index.html buildModel 결과 비교: calc 30개 · 재고 · 주문탭 · 업무 · 주간보고 모두 동일, dashboard 에 주문번호·송장번호 원문 0건 |
| 브라우저 POST | mironuna.github.io 에서 text/plain POST 로 po·meeting 응답 정상 (CORS 문제 없음) |
| 쓰기 | addOpinion client_id 두 번 → 두 번째 duplicate · AI 키로 deleteTask → forbidden · intakeOrders 2건 → 기재대기1·보류1, 다시 보내면 중복2 |
| 원장 | AM-059WH: 기초 −4, 예약 3, 재고 탭과 차이 0 |
| 롤백 | rollbackHideV4Tabs → 새 탭 숨김(삭제 없음). v3.1 코드를 버전 2로 배포 → 예전 응답 정상(판매 879행·업무 26건·회의 안건). 배포 관리에서 버전 1(v4)로 다시 전환 → v4 응답 확인 |

운영 전환 순서는 DEPLOY.md 그대로. 운영에서는 버전 전환만으로 v3.1 로 돌아갈 수 있음을 사본에서 확인함.
