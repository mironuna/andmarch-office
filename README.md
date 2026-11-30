# Andmarch HQ Office Dashboard

앤드마치 본부 대시보드의 정적 페이지입니다. `index.html` 한 파일로 동작하며, 외부 라이브러리나 빌드 과정이 없습니다.

공개 주소: https://mironuna.github.io/andmarch-office/

## 사용법

1. 아래 주소로 접속합니다.
   `https://mironuna.github.io/andmarch-office/`
2. 처음 열면 `연결 설정`에서 데이터 주소(Apps Script 웹앱 URL)와 키를 한 번 입력합니다.
   입력값은 브라우저(localStorage)에만 저장되며 이 저장소에는 들어 있지 않습니다.
3. 주소에 설정을 미리 실어 보낼 수도 있습니다.
   `?url=<Apps Script 웹앱 URL>&key=<키>`

## 홈 화면에 앱처럼 설치 (PWA)

주소창 없는 앱처럼 쓰려면 크롬에서 위 주소를 연 뒤 **⋮ → 앱 설치**(또는 **홈 화면에 추가**)를 누릅니다.
설치 설정은 `manifest.webmanifest`(이름·아이콘·`display: standalone`)와 `sw.js`(캐시 없이 네트워크로 그대로 넘기는 서비스 워커)가 담당합니다.

- 연결 설정(웹앱 주소·키)은 설치해도 그 기기 브라우저(localStorage)에 그대로 남아 있어, 아이콘으로 열면 바로 현황이 뜹니다.
- `sw.js`는 아무것도 캐시하지 않으므로 시트 값은 늘 최신이고, `index.html`을 고쳐 올리면 다음에 열 때 바로 반영됩니다.

## 구성

- `index.html` — 화면 전체(스타일·스크립트·일러스트 포함, 자체 완결형)
- `manifest.webmanifest` — 설치형 앱 정보(이름·시작 주소·아이콘·테마 색)
- `sw.js` — 설치 조건을 채우는 최소 서비스 워커(캐시 없음)
- `icon-192.png` · `icon-512.png` — 일반 아이콘 / `icon-maskable-192.png` · `icon-maskable-512.png` — 안드로이드 마스크용

## 대표님 지시 · 업무함 (④)

화면 아래 `④ 대표님 지시 · 업무함` 에서 부서(대표실·물류·주문·발주·MD·재고관리·매출·재무)를 고르고 지시를 적으면
구글 시트의 `업무` 탭(`id` `team` `title` `note` `status` `created_at` `done_at`)에 한 줄씩 쌓입니다.
체크박스로 진행 중 ↔ 완료를 바꾸고, 삭제는 확인을 거쳐 그 줄만 지웁니다.

이 기능은 Apps Script 쪽 `Code.gs` **v2** 가 필요합니다. 새 `Code.gs` 를 붙여넣고
`배포 → 배포 관리 → 수정 → 새 버전` 으로 다시 배포한 뒤 화면을 새로고침하면 연결됩니다.
(그 전까지는 화면에 "새 Code.gs 배포 후 연동" 안내가 표시됩니다)
