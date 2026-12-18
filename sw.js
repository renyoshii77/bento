/* 表示を速くするための仕組み：アプリ本体とFirebaseの部品をスマホに保存しておく */
/* 受け取り忘れの通知を受け取る仕組み（届いた通知はFirebaseの部品が表示し、押すとアプリの「受け取り」を開く） */
try {
  self.window = self;
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js', 'js/config.js');
  firebase.initializeApp(self.FIREBASE_CONFIG); firebase.messaging();
} catch (_) {}
const CACHE = 'bento-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const u = new URL(req.url);
  const sdk = u.host === 'www.gstatic.com' && u.pathname.startsWith('/firebasejs/');
  const own = u.origin === self.location.origin && !u.pathname.startsWith('/__/');
  if (!sdk && !own) return; // データ（Firestore）は通さない
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(req, { ignoreSearch: own });
    const net = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; });
    if (sdk) return hit || net; // Firebaseの部品はバージョン固定なので保存したものを使う
    // アプリ本体は最新を取りに行き、3秒で返ってこなければ保存したものを使う
    if (!hit) return net;
    return Promise.race([net.catch(() => hit), new Promise((res) => setTimeout(() => res(hit), 3000))]);
  }));
});
