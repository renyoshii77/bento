// テスト用の共通部品：本物の js/logic.js と js/store-firebase.js を、利用者ごとに別々に動かす
const vm = require('vm'); const fs = require('fs'); const path = require('path');
const firebase = require('firebase/compat/app'); require('firebase/compat/auth'); require('firebase/compat/firestore');
const ROOT = path.join(__dirname, '..', '..');
const SRC = { logic: fs.readFileSync(path.join(ROOT, 'js/logic.js'), 'utf8'), store: fs.readFileSync(path.join(ROOT, 'js/store-firebase.js'), 'utf8') };
const CONFIG = { apiKey: 'demo-key', authDomain: 'demo-bento.firebaseapp.com', projectId: 'demo-bento' };
let seq = 0;
async function client({ DateClass } = {}) {
  const name = 'c' + (++seq);
  const ctx = { console, Intl, Math, JSON, Promise, Map, Set, Number, String, Object, Array, Error, Uint8Array, Uint32Array, setTimeout, clearTimeout,
    crypto: require('crypto').webcrypto, atob: (s) => Buffer.from(s, 'base64').toString('binary'), Blob, firebase, Date: DateClass || Date };
  ctx.window = ctx; ctx.FIREBASE_CONFIG = CONFIG; ctx.FIREBASE_APP_NAME = name; ctx.FIREBASE_EMULATOR = '127.0.0.1';
  vm.createContext(ctx); vm.runInContext(SRC.logic, ctx); vm.runInContext(SRC.store, ctx);
  const c = { name, ctx, L: vm.runInContext('L', ctx), Store: ctx.Store, me: null };
  await c.Store.init();
  c.app = firebase.app(name); c.db = c.app.firestore(); c.auth = c.app.auth();
  // ログイン状態の変化を待てるようにする
  c.waiters = [];
  c.Store.onUser((me, err) => { c.me = me; c.err = err; const w = c.waiters; c.waiters = []; w.forEach((f) => f(me)); });
  c.waitUser = (ms = 15000) => new Promise((res) => { const t = setTimeout(() => res(c.me), ms); c.waiters.push((m) => { clearTimeout(t); res(m); }); });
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
module.exports = { client, fixedDate, stats, firebase };
