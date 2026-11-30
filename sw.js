/* 앤드마치 본부 — 홈 화면 설치(설치형 앱)용 서비스 워커
   화면(HTML)·아이콘·시트 데이터를 캐시하지 않고 모두 네트워크로 그대로 넘깁니다.
   그래서 시트 값은 늘 최신이고, 새 버전을 올리면 다음에 열 때 바로 반영됩니다. */
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function () {
  /* respondWith 를 쓰지 않으므로 브라우저가 평소처럼 네트워크에서 받아옵니다. */
});
