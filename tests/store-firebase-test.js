/* store-firebase.js をメモリ版Firestore＋疑似Authで動かす簡易テスト（ルールは検証しない） */
'use strict';
const vm = require('vm'); const fs = require('fs'); const path = require('path');
const { MemStore } = require(process.env.MEMSTORE || path.join(__dirname, 'memstore.js'));
const mem = new MemStore();
const users = new Map(); let authCbs = [];
function makeAuth(isMain) {
  const a = {
    currentUser: null,
    async createUserWithEmailAndPassword(email, pw) { if ([...users.values()].some((u) => u.email === email)) { const e = new Error('dup'); e.code = 'auth/email-already-in-use'; throw e; } const uid = 'u' + users.size; users.set(uid, { uid, email, pw }); a.currentUser = mkUser(uid); if (isMain) authCbs.forEach((cb) => cb(a.currentUser)); return { user: a.currentUser }; },
    async signInWithEmailAndPassword(email, pw) { if (global.__NETDOWN) { const e = new Error('network'); e.code = 'auth/network-request-failed'; throw e; } const u = [...users.values()].find((x) => x.email === email && x.pw === pw); if (!u) { const e = new Error('bad'); e.code = 'auth/wrong-password'; throw e; } a.currentUser = mkUser(u.uid); if (isMain) for (const cb of authCbs) await cb(a.currentUser); },
    async signOut() { a.currentUser = null; if (isMain) authCbs.forEach((cb) => cb(null)); },
    onAuthStateChanged(cb) { authCbs.push(cb); cb(a.currentUser); return () => {}; },
  };
  const mkUser = (uid) => ({ uid, email: users.get(uid).email, async reauthenticateWithCredential(c) { if (c.pw !== users.get(uid).pw) throw new Error('bad'); }, async updatePassword(p) { users.get(uid).pw = p; }, async delete() { users.delete(uid); mainAuth.currentUser = null; } });
  return a;
}
const mainAuth = makeAuth(true); const secAuth = makeAuth(false);
// Firestore compat 風ラッパー
const fsw = {
  doc: (p) => { const [c, id] = p.split('/'); return mem.collection(c).doc(id); },
  collection: (c) => { const col = mem.collection(c); const wrapQ = (q) => ({ where: (...a) => wrapQ(q.where(...a)), get: () => q.get(), onSnapshot: (cb) => { q.get().then(cb); return () => {}; } }); return Object.assign(wrapQ(col), { doc: (id) => col.doc(id) }); },
  batch: () => mem.batch(),
  runTransaction: (fn) => mem.runTransaction(fn),
};
const firebase = { initializeApp: (c, name) => ({ auth: () => (name ? secAuth : mainAuth), firestore: () => fsw }), auth: Object.assign(() => mainAuth, { EmailAuthProvider: { credential: (email, pw) => ({ email, pw }) } }), firestore: Object.assign(() => fsw, { FieldValue: { increment: (n) => ({ __inc: n }) } }) };
const ctx = { window: {}, firebase, console, Intl, Date, Math, JSON, Promise, Map, Set, Number, String, Object, Array, Blob, FileReader: class { readAsDataURL(b) { b.arrayBuffer().then((ab) => { this.result = 'data:x;base64,' + Buffer.from(ab).toString('base64'); this.onload(); }); } }, atob: (s) => Buffer.from(s, 'base64').toString('binary'), Uint8Array, Uint32Array, Error, setTimeout, crypto: require('crypto').webcrypto };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['logic.js', 'store-firebase.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8').replace(/^const L =/m, 'var L ='), ctx);
ctx.window.FIREBASE_CONFIG = { apiKey: 'x' };
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log(c ? '  ✔' : '  ✘', m); };
(async () => {
  const S = ctx.Store; const L = ctx.L;
  await S.init();
  ok(await S.needsSetup(), '初回はセットアップが必要');
  await S.setup({ emp_no: 'A0001', name: '管理 太郎', password: 'admin1234', company: 'テスト' });
  ok(!(await S.needsSetup()), 'セットアップ後は不要');
  let me = null; S.onUser((m) => { me = m; });
  await S.login('A0001', 'admin1234'); await new Promise((r) => setTimeout(r, 10));
  ok(me && me.role === 'admin', '管理者でログイン');
  const M = await S.master(true);
  ok(M.types.length === 3 && M.types[0].price === 450 && M.sites.length === 2, '初期マスタ（価格・届け先）');
  await S.createEmployee({ emp_no: 'E0001', name: '山田 花子', dept_id: '2', site_id: '1', role: 'user' });
  const emps = await S.employees(); ok(emps.length === 2 && emps.find((e) => e.id === 'E0001').pending === true, '従業員登録（パスワード未登録・仮パスワードなし）');
  ok(mainAuth.currentUser && mainAuth.currentUser.email === '_410001@bento.local', '従業員を登録しても管理者のログインは切れない');
  const days = []; let d = L.jst().date; while (days.length < 3) { d = L.addDays(d, 1); if (L.dayInfo(d, {}).orderable) days.push(d); }
  await S.logout();
  let err0 = null; try { await S.login('E0001', '1234'); } catch (e) { err0 = e; } ok(err0 && /まだパスワードが登録/.test(err0.message), '未登録の人は登録画面へ案内');
  await S.register('E0001', '山田　花子', '1234'); await new Promise((r) => setTimeout(r, 10));
  ok(me && me.emp === 'E0001' && !me.must_change && me.pending === false, '本人がパスワード登録（4桁）してそのまま入れる');
  err0 = null; try { await S.register('E0001', '山田 花子', '9999'); } catch (e) { err0 = e; } ok(err0 && /既に/.test(err0.message), '登録済みの人は二重登録できない');
  await S.logout(); global.__NETDOWN = true; err0 = null; try { await S.login('E0001', '1234'); } catch (e) { err0 = e; } global.__NETDOWN = false; ok(err0 && /通信できません/.test(err0.message) && !/正しくありません/.test(err0.message), '電波がない時は「パスワードが違う」ではなく「通信できません」と出る');
  await S.logout(); await S.login('E0001', '1234'); await new Promise((r) => setTimeout(r, 10)); ok(me && me.emp === 'E0001', '4桁パスワードでログイン');
  await S.changePassword('1234', '2468'); ok(!(await S.reloadMe()).must_change, 'パスワード変更');
  const r = await L.placeOrders(me, { emp: me.emp, site_id: '1', items: days.map((x, i) => ({ date: x, type_id: String((i % 3) + 1) })) });
  ok(r.created.length === 3 && r.total === 450 + 380 + 450, `複数日注文（${r.total}円）`);
  let err = null; try { await L.placeOrders(me, { emp: me.emp, site_id: '1', items: [{ date: days[0], type_id: '1' }] }); } catch (e) { err = e; }
  ok(err && /既に注文済み/.test(err.message), '二重注文は拒否');
  let mine = await S.ordersOfEmp(me.emp); const o = mine.find((x) => x.date === days[0]);
  await L.changeOrder(me, o, { type_id: '2', site_id: '2' }); mine = await S.ordersOfEmp(me.emp);
  ok(mine.find((x) => x.date === days[0]).type_id === '2' && mine.find((x) => x.date === days[0]).price === 380, '種類・届け先の変更');
  await L.cancelOrder(me, mine.find((x) => x.date === days[0]), '出張');
  mine = await S.ordersOfEmp(me.emp); ok(mine.find((x) => x.date === days[0]).status === 'cancelled', 'キャンセル');
  await L.placeOrders(me, { emp: me.emp, site_id: '1', items: [{ date: days[0], type_id: '3' }] });
  mine = await S.ordersOfEmp(me.emp); const re = mine.find((x) => x.date === days[0]);
  ok(re.status === 'active' && re.type_id === '3' && re.log.length === 4, 'キャンセル後の再注文（履歴も残る）');
  await S.logout(); await S.login('A0001', 'admin1234'); await new Promise((r) => setTimeout(r, 10));
  const e1 = (await S.employees()).find((e) => e.id === 'E0001');
  await S.resetPassword(e1);
  await S.logout();
  err = null; try { await S.login('E0001', '2468'); } catch (e) { err = e; } ok(err && /まだパスワードが登録/.test(err.message), '再登録にすると古いパスワードで入れない');
  await S.register('E0001', '山田花子', '1357'); await new Promise((r) => setTimeout(r, 10));
  ok(me && me.emp === 'E0001', '本人が再登録して入れる');
  await S.logout(); await S.login('A0001', 'admin1234'); await new Promise((r) => setTimeout(r, 10));
  await S.setCalendarDay(days[1], { day_type: 'company_holiday', orderable: false, note: 'テスト' });
  const cal = await S.calendar(days[1], days[1]); ok(L.dayInfo(days[1], cal).day_type === 'company_holiday', '会社カレンダー設定');
  await S.setCalendarDays([{ date: days[2], day_type: 'temp_closed', orderable: false, note: '' }, { date: '2027-01-09', day_type: 'work', orderable: true, note: '土曜出勤' }]);
  const cal2 = await S.calendar('2027-01-09', '2027-01-09'); ok(L.dayInfo('2027-01-09', cal2).orderable && (await S.calendar(days[2], days[2]))[days[2]].day_type === 'temp_closed', 'カレンダーの一括反映（Excel読み込み）');
  await S.uploadMenu({ date_from: days[0], date_to: days[2], title: 't', name: 'm.png' }, new Blob([Buffer.from('hello')], { type: 'image/png' }));
  const ms = await S.menus(); const blob = await S.menuBlob(ms[0]);
  ok(Buffer.from(await blob.arrayBuffer()).toString() === 'hello', 'メニューファイルの保存と読み出し');
  await S.setPrice('1', 500); ok((await S.master(true)).types[0].price === 500, '価格変更');
  console.log(`\n結果: ${pass} 件成功 / ${fail} 件失敗`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
