// テスト用の共通部品：本物の js/logic.js と js/store-firebase.js を、利用者ごとに別々に動かす
const fs = require('fs'); const path = require('path');
const firebase = require('firebase/compat/app'); require('firebase/compat/auth'); require('firebase/compat/firestore'); firebase.firestore.setLogLevel('silent');
// スマホに保存する分（localStorage）を、テストでは1台のスマホとして用意する
const mem = new Map(); global.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() };
// 読み取り件数を数える（Firestoreの課金と同じく、返ってきた文書の数）
const reads = { n: 0 };
{ const FS = firebase.firestore; const qg = FS.Query.prototype.get; FS.Query.prototype.get = async function (...a) { const r = await qg.apply(this, a); reads.n += Math.max(1, r.size); return r; };
  const dg = FS.DocumentReference.prototype.get; FS.DocumentReference.prototype.get = async function (...a) { const r = await dg.apply(this, a); if (!(a[0] && a[0].source === 'cache')) reads.n += 1; return r; };
  const qs = FS.Query.prototype.onSnapshot; FS.Query.prototype.onSnapshot = function (...a) { const i = a.findIndex((x) => typeof x === 'function'); if (i >= 0) { const cb = a[i]; a[i] = (snap) => { reads.n += snap.metadata && snap.metadata.fromCache ? 0 : Math.max(snap.docChanges().length, 0); return cb(snap); }; } return qs.apply(this, a); }; }
const ROOT = path.join(__dirname, '..', '..');
const SRC = { logic: fs.readFileSync(path.join(ROOT, 'js/logic.js'), 'utf8'), store: fs.readFileSync(path.join(ROOT, 'js/store-firebase.js'), 'utf8') };
const CONFIG = { apiKey: 'demo-key', authDomain: 'demo-bento.firebaseapp.com', projectId: 'demo-bento' };
let seq = 0;
async function client({ DateClass } = {}) {
  const name = 'c' + (++seq);
  // 同じJavaScript環境の中で、利用者ごとに別々のアプリを作る（Firestoreが別環境のオブジェクトを受け付けないため）
  const win = { FIREBASE_CONFIG: CONFIG, FIREBASE_APP_NAME: name, FIREBASE_EMULATOR: '127.0.0.1' };
  const make = new Function('window', 'firebase', 'Date', '"use strict"; let Store;\n' + SRC.logic + '\n' + SRC.store + '\n;Store = window.Store; return { L, Store };');
  const got = make(win, firebase, DateClass || Date);
  const c = { name, ctx: win, L: got.L, Store: got.Store, me: null };
  await c.Store.init();
  c.app = firebase.app(name); c.db = c.app.firestore(); c.auth = c.app.auth();
  // ログイン状態の変化を待てるようにする
  c.waiters = [];
  c.Store.onUser((me, err) => { c.me = me; c.err = err; const w = c.waiters; c.waiters = []; w.forEach((f) => f(me)); });
  c.waitUser = (ms = 15000) => new Promise((res) => { const t = setTimeout(() => res(c.me), ms); c.waiters.push((m) => { clearTimeout(t); res(m); }); });
  await c.waitUser(5000); // 起動直後の「未ログイン」の通知を先に受け取っておく
  c.login = async (no, pw) => { const w = c.waitUser(); await c.Store.login(no, pw); return w; };
  c.close = async () => { try { await c.app.delete(); } catch (_) {} };
  return c;
}
// 時刻を固定した Date（画面側の締切判定のテスト用）
function fixedDate(iso) {
  const T = new Date(iso).getTime();
  return class extends Date { constructor(...a) { if (a.length) super(...a); else super(T); } static now() { return T; } };
}
const stats = (arr) => {
  if (!arr.length) return { n: 0 };
  const s = [...arr].sort((a, b) => a - b); const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
  return { n: s.length, avg: Math.round(s.reduce((a, b) => a + b, 0) / s.length), med: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1] };
};
module.exports = { client, fixedDate, stats, firebase, reads, localStorage: global.localStorage };
