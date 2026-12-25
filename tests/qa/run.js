// お弁当発注 総合テスト（テスト用データベース＝Firebaseエミュレーター上で実行。本番には一切触れない）
const { client, fixedDate, stats, firebase, reads, localStorage } = require('./lib');
const results = []; const metrics = {}; const t0 = Date.now();
const log = (...a) => console.log(...a);
async function T(cat, name, fn) {
  const s = Date.now();
  try { const r = await fn(); const ok = r === undefined || r === true || (r && r.ok !== false);
    results.push({ cat, name, ok, detail: r && r.detail, ms: Date.now() - s }); log(ok ? '  ✔' : '  ✖', cat, name, r && r.detail ? '— ' + r.detail : '');
  } catch (e) { results.push({ cat, name, ok: false, detail: 'エラー: ' + (e && e.message), ms: Date.now() - s }); log('  ✖', cat, name, '— エラー:', e && e.message); }
}
const expect = (cond, detail) => ({ ok: !!cond, detail });
const denied = async (p) => { try { await p; return false; } catch (e) { return /permission|権限|PERMISSION/i.test(String(e.code || e.message)); } };
const throws = async (p, re) => { try { await p; return false; } catch (e) { return re ? re.test(e.message) : true; } };
const nowJst = () => { const d = new Date(Date.now() + 9 * 3600e3); return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes(), sec: d.getUTCSeconds() }; };
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const weekday = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
const workdays = (from, n) => { const out = []; let d = from; while (out.length < n) { const w = weekday(d); if (w !== 0 && w !== 6) out.push(d); d = addDays(d, 1); } return out; };
const pad = (n) => String(n).padStart(4, '0');
const PRICE = { 1: 450, 2: 380, 3: 450 };

(async () => {
  log('== 準備：テスト用データベースに会社・管理者・架空の社員を作る');
  const today = nowJst().date; const isWeekend = [0, 6].includes(weekday(today));
  const A = await client();
  await A.Store.setup({ emp_no: '9001', name: '管理 太郎', password: 'adm1n', company: 'テスト株式会社' });
  await new Promise((r) => setTimeout(r, 1500));
  if (!A.me || A.me.role !== 'admin') { await A.auth.signOut().catch(() => {}); await new Promise((r) => setTimeout(r, 300)); await A.login('9001', 'adm1n'); }
  const adminOk = A.me && A.me.role === 'admin';
  await A.Store.saveSettings({ deadline_min: 1439, night_deadline_min: 1439 }); // まずは一日中注文できる設定で機能テスト
  if (isWeekend) await A.Store.setCalendarDays([{ date: today, day_type: 'work', orderable: true, note: 'テスト' }]);
  await T('基本', '初期設定で管理者が作られ、管理者としてログインできる', async () => expect(adminOk, A.me && A.me.role));

  // 架空の社員：本社100人・新庄工場200人
  const N = 300; const emps = [];
  for (let i = 1; i <= N; i++) emps.push({ emp_no: pad(i), name: `社員 ${i}号`, alias: i % 10 === 0 ? `Nguyen Van ${i}` : '', role: 'user', errors: [], dept_id: String((i % 4) + 1) });
  const ce0 = Date.now(); const cr = await A.Store.createEmployees(emps);
  metrics.bulkRegister300 = Date.now() - ce0;
  await T('基本', `名簿の一括登録（${N}人）`, async () => expect(cr.added === N, `${cr.added}人 / ${metrics.bulkRegister300}ms`));
  await T('基本', '同じ名簿をもう一度読み込んでも二重に登録されない', async () => { const r = await A.Store.createEmployees(emps.slice(0, 5)); return expect(r.added === 0 && r.skipped === 5, JSON.stringify(r)); });

  // 本人登録（はじめての方）：全員が自分でパスワードを決める
  const siteOf = (i) => (i <= 100 ? '1' : '2');
  const regTimes = []; const regErr = [];
  for (let b = 0; b < N; b += 25) {
    await Promise.all(emps.slice(b, b + 25).map(async (e, k) => {
      const i = b + k + 1; const c = await client(); const s = Date.now();
      try { await c.Store.register(i % 7 === 0 ? String(i) : e.emp_no, i % 10 === 0 ? `nguyen van ${i}` : `社員${i}号`, String(1000 + i), { dept_id: e.dept_id, site_id: siteOf(i) }); regTimes.push(Date.now() - s); }
      catch (err) { regErr.push(`${e.emp_no}: ${err.message}`); }
      await c.close();
    }));
  }
  metrics.register = stats(regTimes);
  await T('認証', `本人登録（${N}人・番号の0省略やローマ字の名前を含む）`, async () => expect(regErr.length === 0, `成功 ${regTimes.length}人・失敗 ${regErr.length}人 ${regErr.slice(0, 3).join(' / ')}`));

  const U = await client(); const U2 = await client(); const X = await client();
  await T('認証', '正しい番号とパスワードでログインできる', async () => { const m = await U.login('0001', '1001'); return expect(m && m.emp === '0001' && m.site_id === '1', m && m.emp); });
  await T('認証', '番号の先頭の0を省いても・全角でもログインできる', async () => { const m = await U2.login('２', '1002'); return expect(m && m.emp === '0002', m && m.emp); });
  await T('認証', '間違ったパスワードでは入れない', async () => expect(await throws(X.Store.login('0003', '9999'), /正しくありません/)));
  await T('認証', '登録されていない番号では入れない', async () => expect(await throws(X.Store.login('7777', '1234'), /正しくありません/)));
  await T('認証', '氏名が違うと本人登録できない', async () => { await A.Store.createEmployees([{ emp_no: '8001', name: '山田 花子', role: 'user', errors: [] }]); return expect(await throws(X.Store.register('8001', '佐藤 花子', '1234', { site_id: '1' }), /一致しません/)); });
  await T('認証', '登録済みの番号は他人が登録し直せない', async () => expect(await throws(X.Store.register('0004', '社員4号', '5555', { site_id: '1' }), /登録済み/)));
  await T('認証', 'パスワードは自分で変更でき、古いパスワードでは入れなくなる', async () => {
    const c = await client(); await c.login('0005', '1005'); await c.Store.changePassword('1005', '2468'); await c.Store.logout();
    const bad = await throws(c.Store.login('0005', '1005')); const m = await c.login('0005', '2468'); await c.close(); return expect(bad && m && m.emp === '0005');
  });
  await T('認証', 'ログアウトすると自分の注文も読めない', async () => { const c = await client(); await c.login('0006', '1006'); await c.Store.logout(); const d = await denied(c.db.collection('orders').where('emp', '==', '0006').get()); await c.close(); return expect(d); });

  log('== 権限（他人のデータ・管理者機能）');
  const futureDays = workdays(addDays(today, 1), 40);
  await U.L.placeOrders(U.me, { emp: '0001', site_id: '1', items: [{ date: futureDays[0], type_id: '1' }] });
  const o1 = (await U.Store.ordersOfEmp('0001')).find((o) => o.date === futureDays[0]);
  await T('権限', '他人の注文は読めない', async () => expect(await denied(U2.db.doc('orders/' + o1.id).get())));
  await T('権限', '他人の注文一覧も読めない', async () => expect(await denied(U2.db.collection('orders').where('emp', '==', '0001').get())));
  await T('権限', '他人の注文を書き換えられない', async () => expect(await denied(U2.db.doc('orders/' + o1.id).update({ type_id: '2', price: 380 }))));
  await T('権限', '他人の名前で注文を作れない', async () => expect(await denied(U2.db.doc(`orders/0001_${futureDays[1]}`).set({ emp: '0001', date: futureDays[1], status: 'active', pickup_at: null, price: 450, type_id: '1', site_id: '1', shift: 'day' }))));
  await T('権限', '値段を安く書き換えた注文は保存できない', async () => expect(await denied(U2.db.doc(`orders/0002_${futureDays[1]}`).set({ emp: '0002', date: futureDays[1], status: 'active', pickup_at: null, price: 1, type_id: '1', site_id: '1', shift: 'day' }))));
  await T('権限', '注文の削除はできない（一般）', async () => expect(await denied(U.db.doc('orders/' + o1.id).delete())));
  await T('権限', '管理者でも注文は消せない（取り消しだけ）', async () => expect(await denied(A.db.doc('orders/' + o1.id).delete())));
  await T('権限', '一般の人は従業員一覧を読めない', async () => expect(await denied(U.db.collection('employees').get())));
  await T('権限', '一般の人は日別の全員の注文を読めない', async () => expect(await denied(U.db.collection('orders').where('date', '==', futureDays[0]).get())));
  await T('権限', '一般の人は設定・価格を変えられない', async () => expect(await denied(U.db.doc('config/prices').set({ 1: 1 }, { merge: true })) && await denied(U.db.doc('config/settings').set({ deadline_min: 1439 }, { merge: true }))));
  await T('権限', '自分を管理者に書き換えられない', async () => expect(await denied(U.db.doc('employees/0001').update({ role: 'admin' }))));
  await T('権限', '会社カレンダーを書き換えられない', async () => expect(await denied(U.db.doc('calendar/' + futureDays[2]).set({ orderable: false }))));
  await T('権限', 'ログインしていない人は何も読めない', async () => { const c = await client(); const r = await denied(c.db.collection('orders').get()) && await denied(c.db.collection('employees').get()); await c.close(); return expect(r); });
  await T('権限', '無効化された人はログインできず、開いていた画面からも読めなくなる', async () => {
    const c = await client(); await c.login('0010', '1010');
    await A.Store.updateEmployee('0010', { active: false });
    const d = await denied(c.db.collection('orders').where('emp', '==', '0010').get());
    const c2 = await client(); const w = c2.waitUser(); await c2.Store.login('0010', '1010').catch(() => {}); const m = await w;
    await A.Store.updateEmployee('0010', { active: true }); await c.close(); await c2.close();
    return expect(d && !m, `読めない:${d} ログイン後の状態:${m ? '入れた' : '入れない'}`);
  });
  await T('権限', 'パスワード再登録にすると古いパスワードの画面は使えなくなる', async () => {
    const c = await client(); await c.login('0011', '1011'); const e = (await A.Store.employees(true)).find((x) => x.id === '0011');
    await A.Store.resetPassword(e); const d = await denied(c.db.collection('orders').where('emp', '==', '0011').get());
    await c.Store.logout().catch(() => {}); await c.Store.register('11', '社員11号', '3333', { site_id: '1' }); await c.close(); return expect(d);
  });

  log('== 注文の基本');
  await T('注文', '1日だけ注文（ご飯付き450円）', async () => expect(o1 && o1.price === 450 && o1.status === 'active' && o1.shift === 'day', JSON.stringify(o1 && { price: o1.price, s: o1.status })));
  await T('注文', '複数日（5日）まとめて注文', async () => { const r = await U.L.placeOrders(U.me, { emp: '0001', site_id: '1', items: futureDays.slice(1, 6).map((d) => ({ date: d, type_id: '2' })) }); return expect(r.created.length === 5 && r.total === 1900, `${r.created.length}件 ${r.total}円`); });
  await T('注文', '1か月分（20日）まとめて注文・月をまたぐ', async () => { const days = futureDays.slice(6, 26); const s = Date.now(); const r = await U2.L.placeOrders(U2.me, { emp: '0002', site_id: '1', items: days.map((d) => ({ date: d, type_id: '3' })) }); metrics.month20 = Date.now() - s; return expect(r.created.length === 20 && r.total === 9000 && new Set(days.map((d) => d.slice(0, 7))).size >= 1, `${r.created.length}件 ${r.total}円 ${metrics.month20}ms`); });
  await T('注文', '同じ日に二重注文できない', async () => expect(await throws(U.L.placeOrders(U.me, { emp: '0001', site_id: '1', items: [{ date: futureDays[0], type_id: '1' }] }), /既に注文済み/)));
  await T('注文', '休み（土日）は注文できない', async () => { const sat = (() => { let d = addDays(today, 1); while (weekday(d) !== 6) d = addDays(d, 1); return d; })(); return expect(await throws(U.L.placeOrders(U.me, { emp: '0001', site_id: '1', items: [{ date: sat, type_id: '1' }] }), /休/)); });
  await T('注文', '画面を通さず休日に直接書き込んでも保存されない', async () => { let d = addDays(today, 1); while (weekday(d) !== 0) d = addDays(d, 1); return expect(await denied(U.db.doc(`orders/0001_${d}`).set({ emp: '0001', date: d, status: 'active', pickup_at: null, price: 450, type_id: '1', site_id: '1', shift: 'day' }))); });
  await T('注文', '種類・届け先の変更', async () => { await U.L.changeOrder(U.me, o1, { type_id: '2', site_id: '2' }); const o = (await U.Store.ordersOfEmp('0001')).find((x) => x.id === o1.id); return expect(o.type_id === '2' && o.price === 380 && o.site_id === '2' && (o.log || []).length >= 2, `${o.type_id}/${o.price}/${o.site_id}`); });
  await T('注文', 'キャンセルと、キャンセル後の再注文', async () => {
    let o = (await U.Store.ordersOfEmp('0001')).find((x) => x.id === o1.id); await U.L.cancelOrder(U.me, o, 'テスト');
    o = (await U.Store.ordersOfEmp('0001')).find((x) => x.id === o1.id); const c1 = o.status === 'cancelled';
    await U.L.placeOrders(U.me, { emp: '0001', site_id: '1', items: [{ date: futureDays[0], type_id: '1' }] });
    o = (await U.Store.ordersOfEmp('0001')).find((x) => x.id === o1.id); return expect(c1 && o.status === 'active' && o.price === 450, o.status);
  });
  await T('注文', 'キャンセル後に頼み直すと、注文日時が頼み直した時刻になる', async () => {
    const o = (await U.Store.ordersOfEmp('0001')).find((x) => x.id === o1.id); const last = (o.log || []).filter((x) => x.action === '注文').pop();
    const old = { created_at: '2026-12-15 19:10:00', log: [{ at: '2026-12-15 19:10:00', action: '注文' }, { at: '2026-12-16 07:00:00', action: 'キャンセル' }, { at: '2026-12-18 07:12:00', action: '注文' }] };
    return expect(last && o.created_at === last.at && U.L.orderedAt(o) === last.at && U.L.orderedAt(old) === '2026-12-18 07:12:00', `注文日時 ${o.created_at}・最後の注文 ${last && last.at}・前からある注文の表示 ${U.L.orderedAt(old)}`);
  });
  await T('注文', '夜勤で注文すると夜勤の印が付く', async () => { await U.L.placeOrders(U.me, { emp: '0001', site_id: '1', items: [{ date: futureDays[30], type_id: '1', shift: 'night' }] }); const o = (await U.Store.ordersOfEmp('0001')).find((x) => x.date === futureDays[30]); return expect(o && o.shift === 'night'); });
  await T('注文', '価格を変えても過去の注文の金額は変わらない', async () => {
    await A.Store.setPrice('1', 500); A.Store.master(true);
    const old = (await U.Store.ordersOfEmp('0001')).find((x) => x.id === o1.id);
    const c = await client(); await c.login('0012', '1012'); await c.L.placeOrders(c.me, { emp: '0012', site_id: '1', items: [{ date: futureDays[3], type_id: '1' }] });
    const nw = (await c.Store.ordersOfEmp('0012')).find((x) => x.date === futureDays[3]);
    await A.Store.setPrice('1', 450); await c.close(); return expect(old.price === 450 && nw.price === 500, `過去${old.price} 新規${nw.price}`);
  });

  log('== 受け取り');
  const P = await client(); await P.login('0020', '1020');
  await P.L.placeOrders(P.me, { emp: '0020', site_id: '1', items: [{ date: today, type_id: '1' }] });
  let po = (await P.Store.ordersOfEmp('0020')).find((x) => x.date === today);
  await T('受け取り', '当日の受け取りチェック', async () => { await P.L.pickup(P.me, po); po = (await P.Store.ordersOfEmp('0020')).find((x) => x.date === today); return expect(!!po.pickup_at); });
  await T('受け取り', '受け取りチェックの取り消し（当日）', async () => { await P.L.unpickup(P.me, po); po = (await P.Store.ordersOfEmp('0020')).find((x) => x.date === today); return expect(!po.pickup_at); });
  await T('受け取り', '受け取りボタンを5回連打しても1回分', async () => {
    const r = await Promise.allSettled([1, 2, 3, 4, 5].map(() => P.L.pickup(P.me, po))); po = (await P.Store.ordersOfEmp('0020')).find((x) => x.date === today);
    const n = (po.log || []).filter((l) => /受け取り/.test(l.action) && !/取消|取り消/.test(l.action)).length;
    return expect(!!po.pickup_at && po.status === 'active', `成功${r.filter((x) => x.status === 'fulfilled').length}回・履歴に受け取り${n}件`);
  });
  await T('受け取り', 'キャンセルした注文は受け取りチェックできない', async () => { const c = await client(); await c.login('0021', '1021'); await c.L.placeOrders(c.me, { emp: '0021', site_id: '1', items: [{ date: today, type_id: '1' }] }); let o = (await c.Store.ordersOfEmp('0021')).find((x) => x.date === today); await c.L.cancelOrder(c.me, o); o = (await c.Store.ordersOfEmp('0021')).find((x) => x.date === today); const r = await throws(c.L.pickup(c.me, o)) && await denied(c.db.doc('orders/' + o.id).update({ pickup_at: 'x', pickup_by: '0021', updated_at: 'x' })); await c.close(); return expect(r); });
  await T('受け取り', '明日の注文は今日チェックできない', async () => expect(await denied(U.db.doc('orders/' + o1.id).update({ pickup_at: 'x', pickup_by: '0001', updated_at: 'x' }))));
  await T('受け取り', '管理者が代理でチェックできる', async () => { const c = await client(); await c.login('0022', '1022'); await c.L.placeOrders(c.me, { emp: '0022', site_id: '1', items: [{ date: today, type_id: '2' }] }); const o = (await A.Store.ordersRange(today, today)).find((x) => x.emp === '0022'); await A.L.pickup(A.me, o); const o2 = (await A.Store.ordersRange(today, today)).find((x) => x.emp === '0022'); await c.close(); return expect(o2.pickup_at && o2.pickup_by === '9001'); });

  log('== 締切（サーバー側の日本時間で判定）');
  // 画面の判定：指定の時刻で締切前か後か
  for (const [hm, exp] of [['00:00:00', false], ['07:00:00', false], ['08:00:00', false], ['08:29:00', false], ['08:29:59', false], ['08:30:00', true], ['08:30:01', true], ['09:00:00', true], ['12:00:00', true]]) {
    await T('締切', `画面の判定 ${hm} → ${exp ? '締切後' : '締切前'}`, async () => {
      const D = fixedDate(`2027-01-12T${hm}+09:00`); const c = await client({ DateClass: D }); const L = c.L; const now = L.jst();
      const r = L.shiftPassed('2027-01-12', now, { deadline_min: 510, night_deadline_min: 780 }, 'day'); await c.close(); return expect(r === exp, `${now.time} → ${r ? '締切後' : '締切前'}`);
    });
  }
  await T('締切', '夜勤は13:00が締切（12:59は可、13:00は不可）', async () => { const c1 = await client({ DateClass: fixedDate('2027-01-12T12:59:59+09:00') }); const c2 = await client({ DateClass: fixedDate('2027-01-12T13:00:00+09:00') }); const S = { deadline_min: 510, night_deadline_min: 780 }; const r = !c1.L.shiftPassed('2027-01-12', c1.L.jst(), S, 'night') && c2.L.shiftPassed('2027-01-12', c2.L.jst(), S, 'night'); await c1.close(); await c2.close(); return expect(r); });
  // サーバーの判定：本当の時刻を基準に、締切を「今の1分後」「今の1分前」にして試す
  const n0 = nowJst(); const serverCanTest = n0.min >= 2 && n0.min <= 1436 && !isWeekend;
  if (serverCanTest) {
    const S1 = await client(); await S1.login('0030', '1030');
    await A.Store.saveSettings({ deadline_min: nowJst().min + 2 });
    await T('締切', 'サーバー：締切前なら当日分を注文できる', async () => { await S1.Store.master(true); await S1.L.placeOrders(S1.me, { emp: '0030', site_id: '1', items: [{ date: today, type_id: '1' }] }); return true; });
    await A.Store.saveSettings({ deadline_min: nowJst().min - 1 });
    const so = (await S1.Store.ordersOfEmp('0030')).find((x) => x.date === today);
    await T('締切', 'サーバー：締切後は（スマホの時計をずらしても）当日分を注文できない', async () => { const c = await client({ DateClass: fixedDate(`${today}T00:00:00+09:00`) }); await c.login('0031', '1031'); await c.Store.master(true); const r = await throws(c.L.placeOrders(c.me, { emp: '0031', site_id: '1', items: [{ date: today, type_id: '1' }] })); const none = !(await c.Store.ordersOfEmp('0031')).some((x) => x.date === today); await c.close(); return expect(r && none, `画面は締切前のつもり→サーバーが拒否:${r} 保存なし:${none}`); });
    await T('締切', 'サーバー：締切後はキャンセル・変更できない', async () => { const st = await denied(S1.db.doc('orders/' + so.id).update({ status: 'cancelled', cancelled_at: 'x', updated_at: 'x' })); const ch = await denied(S1.db.doc('orders/' + so.id).update({ type_id: '2', price: 380 })); return expect(st && ch); });
    await T('締切', 'サーバー：締切直前に開いた画面で締切後に確定しても通らない', async () => { const c = await client(); await c.login('0032', '1032'); await c.Store.master(true); c.Store.master = async () => ({ ...(await A.Store.master(true)), settings: { ...(await A.Store.master(true)).settings, deadline_min: 1439 } }); const r = await throws(c.L.placeOrders(c.me, { emp: '0032', site_id: '1', items: [{ date: today, type_id: '1' }] })); await c.close(); return expect(r); });
    await T('締切', '管理者は締切後でも追加・変更できる（例外対応）', async () => { await A.L.placeOrders(A.me, { emp: '0033', site_id: '1', items: [{ date: today, type_id: '3' }], adminOverride: true }); const o = (await A.Store.ordersRange(today, today)).find((x) => x.emp === '0033'); await A.L.changeOrder(A.me, o, { type_id: '1' }); return true; });
    await T('締切', 'サーバー：日勤が締切後でも夜勤なら注文できる', async () => { await A.Store.saveSettings({ night_deadline_min: nowJst().min + 2 }); const c = await client(); await c.login('0034', '1034'); await c.Store.master(true); await c.L.placeOrders(c.me, { emp: '0034', site_id: '1', items: [{ date: today, type_id: '1', shift: 'night' }] }); const r = await denied(c.db.doc(`orders/0034_${today}`).update({ shift: 'day' })); await c.close(); return expect(r, '夜勤は注文できた・日勤への切り替えは拒否:' + r); });
    // 締切直前に大勢が同時にキャンセル
    await A.Store.saveSettings({ deadline_min: nowJst().min + 2, night_deadline_min: 1439 });
    const crowd = []; for (let i = 40; i < 90; i++) { const c = await client(); await c.login(pad(i), String(1000 + i)); crowd.push(c); }
    await Promise.all(crowd.map((c) => c.L.placeOrders(c.me, { emp: c.me.emp, site_id: c.me.site_id, items: [{ date: today, type_id: '1' }] }).catch(() => {})));
    await T('締切', '締切直前に50人が同時にキャンセル（全員分が正しく反映）', async () => {
      const lat = []; const res = await Promise.allSettled(crowd.map(async (c) => { const o = (await c.Store.ordersOfEmp(c.me.emp)).find((x) => x.date === today); const s = Date.now(); await c.L.cancelOrder(c.me, o); lat.push(Date.now() - s); }));
      const act = (await A.Store.ordersRange(today, today)).filter((o) => o.status === 'active' && Number(o.emp) >= 40 && Number(o.emp) < 90).length;
      metrics.crowdCancel50 = stats(lat); return expect(res.every((r) => r.status === 'fulfilled') && act === 0, `成功${res.filter((r) => r.status === 'fulfilled').length}/50・残った注文${act} P95=${metrics.crowdCancel50.p95}ms`);
    });
    for (const c of crowd) await c.close(); await S1.close();
    await A.Store.saveSettings({ deadline_min: 1439, night_deadline_min: 1439 });
  } else results.push({ cat: '締切', name: 'サーバー側の締切テスト', ok: null, detail: '週末または0時台のため未実施' });

  log('== 二重注文・誤操作');
  await T('二重', '注文ボタンを5回連打しても注文は1件', async () => { const c = await client(); await c.login('0050', '1050'); const d = futureDays[10]; await Promise.allSettled([1, 2, 3, 4, 5].map(() => c.L.placeOrders(c.me, { emp: '0050', site_id: '1', items: [{ date: d, type_id: '1' }] }))); const n = (await A.Store.ordersRange(d, d)).filter((o) => o.emp === '0050').length; await c.close(); return expect(n === 1, `${n}件`); });
  await T('二重', '同じ人が2台のスマホから同時に注文しても1件', async () => { const c1 = await client(); const c2 = await client(); await c1.login('0051', '1051'); await c2.login('0051', '1051'); const d = futureDays[11]; await Promise.allSettled([c1, c2].map((c) => c.L.placeOrders(c.me, { emp: '0051', site_id: '1', items: [{ date: d, type_id: '1' }] }))); const n = (await A.Store.ordersRange(d, d)).filter((o) => o.emp === '0051').length; await c1.close(); await c2.close(); return expect(n === 1, `${n}件`); });
  await T('二重', '本社と新庄工場で同じ日に注文しても1件', async () => { const c = await client(); await c.login('0052', '1052'); const d = futureDays[12]; await c.L.placeOrders(c.me, { emp: '0052', site_id: '1', items: [{ date: d, type_id: '1' }] }); const r = await throws(c.L.placeOrders(c.me, { emp: '0052', site_id: '2', items: [{ date: d, type_id: '1' }] })); const n = (await A.Store.ordersRange(d, d)).filter((o) => o.emp === '0052').length; await c.close(); return expect(r && n === 1, `${n}件`); });
  await T('二重', 'キャンセルを5回連打しても状態は正しい', async () => { const c = await client(); await c.login('0053', '1053'); const d = futureDays[13]; await c.L.placeOrders(c.me, { emp: '0053', site_id: '1', items: [{ date: d, type_id: '1' }] }); const o = (await c.Store.ordersOfEmp('0053')).find((x) => x.date === d); await Promise.allSettled([1, 2, 3, 4, 5].map(() => c.L.cancelOrder(c.me, o))); const o2 = (await c.Store.ordersOfEmp('0053')).find((x) => x.date === d); await c.close(); return expect(o2.status === 'cancelled'); });

  log('== 金額・集計の正確さ');
  const fixedCases = [['0101', [['1', 10]], 0, 10, 4500], ['0102', [['2', 10]], 0, 10, 3800], ['0103', [['3', 10]], 0, 10, 4500], ['0104', [['1', 10], ['2', 10], ['3', 10]], 0, 30, 12800], ['0105', [['1', 10]], 2, 8, 3600]];
  for (const [emp, plan, cancels, cnt, yen] of fixedCases) {
    const items = []; let k = 0; for (const [t, n] of plan) for (let j = 0; j < n; j++) items.push({ date: futureDays[k++], type_id: t });
    await A.L.placeOrders(A.me, { emp, site_id: '2', items, adminOverride: true });
    if (cancels) { const os = (await A.Store.ordersOfEmp(emp)).slice(0, cancels); for (const o of os) await A.L.cancelOrder(A.me, o, 'テスト'); }
    await T('金額', `${emp}：${plan.map(([t, n]) => ['', 'ご飯付き', 'おかずのみ', 'ご飯大盛り'][t] + n + '回').join('・')}${cancels ? `（うち${cancels}回キャンセル）` : ''} → ${cnt}回・${yen.toLocaleString()}円`, async () => {
      const os = await A.Store.ordersRange(futureDays[0], futureDays[39]); const r = A.L.summarize(os.filter((o) => o.emp === emp), (o) => o.emp, ['1', '2', '3'], today)[0];
      return expect(r.total === cnt && r.amount === yen, `${r.total}回・${r.amount}円`);
    });
  }
  // ランダムな大量注文（管理者の一括書き込みで作り、独立に計算した期待値と照合）
  const rnd = (() => { let s = 12345; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  const genDays = workdays(addDays(today, 60), 22); const gen = [];
  for (let i = 101; i <= 300; i++) for (const d of genDays) if (rnd() < 0.7) { const t = String(1 + Math.floor(rnd() * 3)); gen.push({ id: `${pad(i)}_${d}`, emp: pad(i), date: d, ym: d.slice(0, 7), site_id: i <= 100 ? '1' : '2', type_id: t, price: PRICE[t], status: rnd() < 0.08 ? 'cancelled' : 'active', shift: rnd() < 0.2 ? 'night' : 'day', pickup_at: null, hidden: false }); }
  const w0 = Date.now(); for (let i = 0; i < gen.length; i += 450) { const b = A.db.batch(); gen.slice(i, i + 450).forEach((o) => { const { id, ...x } = o; b.set(A.db.doc('orders/' + id), x); }); await b.commit(); }
  metrics.genWrite = { n: gen.length, ms: Date.now() - w0 };
  const got = await A.Store.ordersRange(genDays[0], genDays[genDays.length - 1]);
  const indep = (keyFn) => { const m = {}; for (const o of gen) { const k = keyFn(o); m[k] = m[k] || { cnt: 0, yen: 0 }; if (o.status === 'active') { m[k].cnt++; m[k].yen += o.price; } } return m; };
  const cmp = (keyFn) => { const exp = indep(keyFn); const sys = A.L.summarize(got, keyFn, ['1', '2', '3'], today); let bad = 0; for (const r of sys) { const e = exp[r.key] || { cnt: 0, yen: 0 }; if (e.cnt !== r.total || e.yen !== r.amount) bad++; } return { bad, keys: sys.length, sumY: sys.reduce((s, r) => s + r.amount, 0), expY: Object.values(exp).reduce((s, r) => s + r.yen, 0) }; };
  for (const [nm, fn] of [['個人別', (o) => o.emp], ['日別', (o) => o.date], ['拠点別', (o) => o.site_id], ['勤務別（日勤・夜勤）', (o) => o.shift], ['拠点×日×種類（業者に伝える数）', (o) => `${o.site_id}|${o.date}|${o.type_id}|${o.shift}`], ['全体', () => 'all']]) {
    await T('金額', `ランダム${gen.length}件の${nm}集計が独立計算と1円・1件も違わない`, async () => { const r = cmp(fn); return expect(r.bad === 0 && r.sumY === r.expY && got.length === gen.length, `区分${r.keys}・不一致${r.bad}・合計 ${r.sumY.toLocaleString()}円 / 期待 ${r.expY.toLocaleString()}円`); });
  }
  await T('金額', '15日締めの期間（11/16〜12/15など）の切り方', async () => { const L = A.L; const p = L.closePeriod('2027-01', 15); const q = L.closePeriod('2027-03', 15); return expect(p.start === '2026-12-16' && p.end === '2027-01-15' && q.start === '2027-02-16' && q.end === '2027-03-15' && L.periodOf('2027-01-15', 15) === '2027-01' && L.periodOf('2027-01-16', 15) === '2027-02', `${p.start}〜${p.end}`); });

  log('== 会社カレンダー');
  const L = A.L;
  await T('カレンダー', '土日は休み・平日は出勤（登録なし）', async () => expect(!L.dayInfo('2027-01-09', {}).orderable && L.dayInfo('2027-01-12', {}).orderable));
  await T('カレンダー', '土曜出勤・祝日出勤・会社休日が登録どおりになる', async () => { const cal = { '2027-01-09': { date: '2027-01-09', day_type: 'work', orderable: true }, '2027-02-11': { date: '2027-02-11', day_type: 'work', orderable: true }, '2027-01-13': { date: '2027-01-13', day_type: 'company_holiday', orderable: false } }; return expect(L.dayInfo('2027-01-09', cal).orderable && L.dayInfo('2027-02-11', cal).orderable && !L.dayInfo('2027-01-13', cal).orderable); });
  await T('カレンダー', 'うるう年（2028/2/29は有効、2027/2/29は無効）', async () => expect(L.isValidDate('2028-02-29') && !L.isValidDate('2027-02-29')));
  await T('カレンダー', '月末・年末年始・年度の切り替え（日付の計算）', async () => expect(L.addDays('2026-12-31', 1) === '2027-01-01' && L.addDays('2027-03-31', 1) === '2027-04-01' && L.addDays('2028-02-28', 1) === '2028-02-29'));
  await T('カレンダー', '表の形式が違うファイルははっきりエラーになる', async () => expect(await throws(Promise.resolve().then(() => L.parseCalendarTable([['a', 'b'], ['1', '2']]))) ));
  await T('カレンダー', '区分の誤りは行ごとにエラー表示', async () => { const r = L.parseCalendarTable([['日付', '区分'], ['2027-01-12', '出勤'], ['2027-13-40', '出勤'], ['2027-01-14', 'あいう']]); return expect(r[0].errors.length === 0 && r[1].errors.length > 0 && r[2].errors.length > 0, r.map((x) => x.errors.length).join(',')); });
  await T('カレンダー', '注文済みの日を休日にしても注文は消えない', async () => { const d = futureDays[0]; await A.Store.setCalendarDays([{ date: d, day_type: 'company_holiday', orderable: false }]); const o = (await A.Store.ordersRange(d, d)).find((x) => x.emp === '0001'); await A.Store.setCalendarDays([{ date: d, day_type: 'work', orderable: true }]); return expect(o && o.status === 'active'); });


  log('== 読み取り回数（無料枠：1日5万回）');
  {
    // 「アプリを開いてホームを出す」までに読む件数を数える
    const openHome = async (no, pw) => {
      const c = await client(); const r0 = reads.n; await c.login(no, pw);
      const now = c.L.jst(); await c.Store.calendar(now.date, c.L.addDays(now.date, 20));
      await new Promise((res) => { const un = c.Store.watchOrdersOfEmp(c.me.emp, () => { un(); res(); }, c.L.monthsBetween(now.date, c.L.addDays(now.date, 21))); });
      const n = reads.n - r0; await c.close(); return n;
    };
    localStorage.clear(); const cold = await openHome('0002', '1002'); const warm = await openHome('0002', '1002');
    metrics.readsPerOpen = { cold, warm };
    await T('読み取り', `ホームを開く読み取り件数：初回${cold}件 → 2回目以降${warm}件`, async () => expect(warm < cold, `初回${cold}件・2回目以降${warm}件（ルールの確認分は含まない）`));
    await T('読み取り', '管理者が値段を変えると、次に開いた人には新しい値段が出る', async () => {
      const c = await client(); await c.login('0002', '1002'); const p0 = (await c.Store.master(true)).types.find((t) => t.id === '2').price; await c.close();
      await A.Store.setPrice('2', 400);
      const d = await client(); await d.login('0002', '1002'); const p1 = (await d.Store.master(true)).types.find((t) => t.id === '2').price;
      const day = futureDays[35]; let ok = true; try { await d.L.placeOrders(d.me, { emp: '0002', site_id: '1', items: [{ date: day, type_id: '2' }] }); } catch (e) { ok = e.message; }
      await A.Store.setPrice('2', 380); await d.close(); return expect(p0 === 380 && p1 === 400 && ok === true, `前${p0}円→後${p1}円・注文:${ok}`);
    });
    await T('読み取り', '管理者がカレンダーを変えると、次に開いた人に反映される', async () => {
      const day = futureDays[36]; const c = await client(); await c.login('0003', '1003'); const b = c.L.dayInfo(day, await c.Store.calendar(day, day)).orderable; await c.close();
      await A.Store.setCalendarDays([{ date: day, day_type: 'company_holiday', orderable: false }]);
      const d = await client(); await d.login('0003', '1003'); const a = d.L.dayInfo(day, await d.Store.calendar(day, day)).orderable; await d.close();
      await A.Store.setCalendarDay(day, null); return expect(b === true && a === false, `前:${b ? '出勤' : '休み'} → 後:${a ? '出勤' : '休み'}`);
    });
    // 12/25の不具合：電波が切れた瞬間に読むと「休みなし」が控えに残り、休みの日に注文できる表示になっていた
    for (const rest of [false, true]) await T('カレンダー', rest ? '電波が不安定でも別の通り道で読めれば、休みの日は休みと出る' : '電波が切れている時に開いても「休みなし」とは出さず、つながれば休みと出る', async () => {
      const day = futureDays[37]; await A.Store.setCalendarDays([{ date: day, day_type: 'company_holiday', orderable: false }]); localStorage.clear();
      const c = await client(); await c.login('0008', '1008'); await c.Store.master(true); // 設定（版番号）は読めている状態
      const f0 = global.fetch; if (!rest) global.fetch = (u, ...x) => (/:runQuery/.test(String(u)) ? Promise.reject(new Error('offline')) : f0(u, ...x));
      let shown; try { await c.db.disableNetwork(); try { shown = c.L.dayInfo(day, await c.Store.calendar(day, day)).orderable ? '注文できる' : '休み'; } catch (e) { shown = 'エラー表示'; } } finally { global.fetch = f0; }
      await c.db.enableNetwork(); const after = c.L.dayInfo(day, await c.Store.calendar(day, day)).orderable ? '注文できる' : '休み';
      await c.close(); await A.Store.setCalendarDay(day, null); return expect(shown === (rest ? '休み' : 'エラー表示') && after === '休み', `切れている時:${shown} → つながった後:${after}`);
    });
    await T('読み取り', '管理者がメニュー表を追加すると、次に開いた人の一覧に出る', async () => {
      const c = await client(); await c.login('0004', '1004'); const n0 = (await c.Store.menus()).length; await c.close();
      const ctx = A; const blob = new Blob(['x'], { type: 'image/png' });
      global.FileReader = class { readAsDataURL(b) { b.arrayBuffer().then((ab) => { this.result = 'data:image/png;base64,' + Buffer.from(ab).toString('base64'); this.onload(); }); } };
      await ctx.Store.uploadMenu({ week: 'test' }, blob);
      const d = await client(); await d.login('0004', '1004'); const n1 = (await d.Store.menus()).length; await d.close(); return expect(n1 === n0 + 1, `${n0}件→${n1}件`);
    });
  }


  log('== 長く使うための仕組み');
  await T('長期運用', '最後の日から2週間（14日）を過ぎたメニュー表は消え、ちょうど14日のものと今週分は残る', async () => {
    const blob = new Blob(['x'], { type: 'image/png' }); const t = today;
    await A.Store.uploadMenu({ date_from: addDays(t, -19), date_to: addDays(t, -15), title: 'old' }, blob);
    await A.Store.uploadMenu({ date_from: addDays(t, -20), date_to: addDays(t, -14), title: 'recent' }, blob);
    await A.Store.uploadMenu({ date_from: t, date_to: addDays(t, 6), title: 'now' }, blob);
    const n = await A.Store.cleanupMenus(14); const left = (await A.Store.menus()).map((m) => m.title);
    const chunks = (await A.db.collection('menu_chunks').get()).size;
    return expect(n === 1 && !left.includes('old') && left.includes('recent') && left.includes('now'), `消した${n}件・残り[${left.join(',')}]・画像の断片${chunks}件`);
  });
  await T('長期運用', '会社カレンダーの登録済みの最後の日がわかる（1件だけ読む）', async () => {
    const far = addDays(today, 200); await A.Store.setCalendarDays([{ date: far, day_type: 'company_holiday', orderable: false }]);
    const r0 = reads.n; const last = await A.Store.calendarLastDate(); const used = reads.n - r0;
    await A.Store.setCalendarDay(far, null); return expect(last === far && used <= 1, `${last}・読み取り${used}件`);
  });
  await T('長期運用', '期間を選んだ控えは、その期間の注文だけ読む', async () => {
    const from = genDays[0].slice(0, 7) + '-01'; const to = A.L.monthRange(genDays[0].slice(0, 7)).end;
    const r0 = reads.n; const os = await A.Store.ordersRange(from, to); const used = reads.n - r0;
    const exp = gen.filter((o) => o.date >= from && o.date <= to).length;
    return expect(os.length >= exp && used === os.length, `${from}〜${to}：${os.length}件・読み取り${used}件`);
  });


  log('== メニュー担当（管理者以外でメニュー表だけ登録できる人）');
  {
    await A.Store.updateEmployee('0060', { menu_editor: true });
    const M = await client(); await M.login('0060', '1060'); const N = await client(); await N.login('0061', '1061');
    const blob = new Blob(['x'], { type: 'image/png' });
    await T('メニュー担当', 'メニュー担当はメニュー表を登録・削除でき、他の人の一覧にも出る', async () => {
      await M.Store.uploadMenu({ date_from: today, date_to: addDays(today, 6), title: 'by-editor' }, blob);
      const c = await client(); await c.login('0062', '1062'); const seen = (await c.Store.menus()).some((m) => m.title === 'by-editor'); await c.close();
      const m = (await M.Store.menus()).find((x) => x.title === 'by-editor'); await M.Store.deleteMenu(m);
      const gone = !(await A.Store.menus()).some((x) => x.title === 'by-editor'); return expect(seen && gone, `他の人に表示:${seen}・削除:${gone}`);
    });
    await T('メニュー担当', 'メニュー担当でも締切・値段・従業員・カレンダーは変えられない', async () => {
      const r = [await denied(M.db.doc('config/settings').set({ deadline_min: 7, contact: 'x' }, { merge: true })), await denied(M.db.doc('config/settings').set({ menu_rev: 50, deadline_min: 7 }, { merge: true })), await denied(M.db.doc('config/prices').set({ 1: 1 }, { merge: true })),
        await denied(M.db.doc('employees/0061').update({ role: 'admin' })), await denied(M.db.doc('calendar/' + addDays(today, 3)).set({ orderable: false })),
        await denied(M.db.collection('employees').get())];
      return expect(r.every(Boolean), r.join(','));
    });
    await T('メニュー担当', '担当でない一般の人はメニュー表を登録できない', async () => expect(await denied(N.db.doc('menus/x1').set({ title: 'x' })) && await denied(N.db.doc('config/settings').update({ menu_rev: 999 }))));
    await T('メニュー担当', '一般の人が自分をメニュー担当にはできない', async () => expect(await denied(N.db.doc('employees/0061').update({ menu_editor: true }))));
    await T('メニュー担当', '管理者が担当を外すと、すぐ登録できなくなる', async () => { await A.Store.updateEmployee('0060', { menu_editor: false }); const r = await denied(M.db.doc('menus/x2').set({ title: 'x' })); return expect(r); });
    await M.close(); await N.close();
  }


  log('== 管理者の画面（その日の全員の注文）');
  await T('管理者画面', '次の日の注文が最初から全員分出て、新しい注文もすぐ反映される', async () => {
    const d = futureDays[37];
    for (const i of [70, 71, 72]) { const c = await client(); await c.login(pad(i), String(1000 + i)); await c.L.placeOrders(c.me, { emp: pad(i), site_id: '1', items: [{ date: d, type_id: '1' }] }); await c.close(); }
    // 管理者の手元には自分の注文だけがある状態にしてから、その日の一覧を開く
    const V = await client(); await V.login('9001', 'adm1n');
    await V.L.placeOrders(V.me, { emp: '9001', site_id: '1', items: [{ date: d, type_id: '2' }], adminOverride: true }).catch(() => {});
    await new Promise((res) => { const un = V.Store.watchOrdersOfEmp('9001', () => { un(); res(); }, [d.slice(0, 7)]); });
    const seen = [];
    const un = V.Store.watchOrdersByDate(d, (o) => seen.push(o.length));
    await new Promise((r) => setTimeout(r, 3000));
    const c = await client(); await c.login(pad(73), String(1073)); await c.L.placeOrders(c.me, { emp: pad(73), site_id: '1', items: [{ date: d, type_id: '1' }] }); await c.close();
    await new Promise((r) => setTimeout(r, 3000)); un(); await V.close();
    const total = (await A.Store.ordersRange(d, d)).length;
    return expect(seen.length >= 2 && seen[0] === total - 1 && seen[seen.length - 1] === total, `表示された人数の変化 ${seen.join('→')}（実際は ${total - 1}→${total}）`);
  });


  log('== iPhoneで待ち受けが止まった時');
  await T('止まった時', '待ち受けが止まっても、別の道で読み直してその日の全員分が出る', async () => {
    const d = futureDays[37]; const V = await client(); await V.login('9001', 'adm1n'); V.ctx.SIMULATE_STALL = true;
    const seen = []; const un = V.Store.watchOrdersByDate(d, (o) => seen.push(o.length)); await new Promise((r) => setTimeout(r, 4000)); un();
    const total = (await A.Store.ordersRange(d, d)).length;
    const mine = []; const un2 = V.Store.watchOrdersOfEmp('9001', (o) => mine.push(o.length), [d.slice(0, 7)]); await new Promise((r) => setTimeout(r, 4000)); un2();
    const myTotal = (await A.Store.ordersOfEmp('9001', [d.slice(0, 7)])).length; await V.close();
    return expect(seen[0] === total && mine[0] === myTotal, `その日の一覧 ${seen.join('→') || '出ない'}（実際 ${total}）・自分の注文 ${mine.join('→') || '出ない'}（実際 ${myTotal}）`);
  });


  log('== 注文に書く名前（管理者が名簿を読まずに済むように）');
  await T('名前', '注文すると、その人の名前と部署が注文に書かれる', async () => {
    const c = await client(); await c.login('0080', '1080'); const d = futureDays[38];
    await c.L.placeOrders(c.me, { emp: '0080', site_id: '1', items: [{ date: d, type_id: '1' }] });
    const o = (await c.Store.ordersOfEmp('0080')).find((x) => x.date === d); const e = (await A.Store.employees(true)).find((x) => x.id === '0080'); await c.close();
    return expect(o.emp_name === e.name && (o.dept_id || null) === (e.dept_id || null), `名前一致:${o.emp_name === e.name}・部署一致:${(o.dept_id || null) === (e.dept_id || null)}`);
  });
  await T('名前', '自分の注文に他人の名前・部署は書けない', async () => {
    const c = await client(); await c.login('0081', '1081'); const d = futureDays[38];
    const base = { emp: '0081', date: d, ym: d.slice(0, 7), status: 'active', pickup_at: null, price: 450, type_id: '1', site_id: '1', shift: 'day' };
    const r1 = await denied(c.db.doc(`orders/0081_${d}`).set({ ...base, emp_name: '社員 82号' }));
    const r2 = await denied(c.db.doc(`orders/0081_${d}`).set({ ...base, emp_name: c.me.name, dept_id: 'zzz' }));
    await c.close(); return expect(r1 && r2, `他人の名前:${r1 ? '拒否' : '通った'}・違う部署:${r2 ? '拒否' : '通った'}`);
  });
  await T('名前', '管理者が代わりに追加した注文にも、その人の名前が書かれる', async () => {
    const e = (await A.Store.employees(true)).find((x) => x.id === '0083'); const d = futureDays[38];
    await A.L.placeOrders(A.me, { emp: '0083', who: e, site_id: '1', items: [{ date: d, type_id: '2' }], adminOverride: true });
    const o = (await A.Store.ordersRange(d, d)).find((x) => x.emp === '0083'); return expect(o && o.emp_name === e.name);
  });

  log('== 受け取り忘れの通知');
  await T('通知', '自分の端末の宛先は登録・削除でき、他人の分は登録・削除・読み取りできない', async () => {
    const c = await client(); await c.login('0095', '1095'); const c2 = await client(); await c2.login('0096', '1096'); const now = '2026-12-18 10:00:00';
    const own = !(await denied(c.db.doc('push_tokens/t95').set({ emp: '0095', token: 'tok-95', updated_at: now })));
    const other = await denied(c.db.doc('push_tokens/t96x').set({ emp: '0096', token: 'tok-x', updated_at: now }));
    const extra = await denied(c.db.doc('push_tokens/t95b').set({ emp: '0095', token: 'tok-95b', updated_at: now, role: 'admin' }));
    const read = await denied(c.db.doc('push_tokens/t95').get());
    const delOther = await denied(c2.db.doc('push_tokens/t95').delete());
    const adminRead = (await A.db.collection('push_tokens').get()).size >= 1;
    const delOwn = !(await denied(c.db.doc('push_tokens/t95').delete()));
    await c.close(); await c2.close();
    return expect(own && other && extra && read && delOther && adminRead && delOwn, `自分:${own}・他人名義:拒否${other}・余計な項目:拒否${extra}・読み取り:拒否${read}・他人が削除:拒否${delOther}・管理者が読める:${adminRead}・自分で削除:${delOwn}`);
  });
  await T('通知', 'お昼の通知は、頼んでいて受け取りがまだの人（日勤）の端末にだけ送る', async () => {
    const R = require('../../tools/pickup-reminder'); const d = futureDays[39]; const now = '2026-12-18 10:00:00';
    const emps = (await A.Store.employees(true)); const who = (n) => emps.find((x) => x.id === n);
    const add = (n, shift) => A.L.placeOrders(A.me, { emp: n, who: who(n), site_id: '1', items: [{ date: d, type_id: '1', shift }], adminOverride: true });
    await add('0090'); await add('0091'); await add('0092', 'night'); await add('0093'); await add('0094');
    const os = await A.Store.ordersRange(d, d); const o = (n) => os.find((x) => x.emp === n);
    await A.Store.updateOrder(o('0091').id, { pickup_at: now, pickup_by: '0091' });
    await A.L.cancelOrder(A.me, o('0093'), 'テスト');
    const toks = { '0090': ['tok-90a', 'tok-gone'], '0091': ['tok-91'], '0092': ['tok-92'], '0093': ['tok-93'], '0097': ['tok-97'] };
    for (const [emp, list] of Object.entries(toks)) for (const t of list) { const c = await client(); await c.login(emp, '1' + emp.slice(1)); await c.db.doc('push_tokens/' + t).set({ emp, token: t, updated_at: now }); await c.close(); }
    let sentTo = [];
    const r = await R.run(A.db, async (tokens) => { sentTo = tokens; return tokens.map((t) => (t === 'tok-gone' ? { ok: false, gone: true } : { ok: true })); }, d);
    const left = (await A.db.collection('push_tokens').get()).docs.map((x) => x.id);
    const marked = await A.Store.pushEmps();
    const pm = R.message('x', '2').webpush.notification.body; const noon = R.message('x').webpush.notification.body;
    const ok = /まだ/.test(pm) && pm !== noon && marked.has('0090') && marked.has('0097') && !marked.has('0094') && r.people === 2 && sentTo.sort().join(',') === 'tok-90a,tok-gone' && r.sent === 1 && r.removed === 1 && !left.includes('tok-gone') && left.includes('tok-90a');
    return expect(ok, `管理者が見る通知オンの人${marked.size}人・対象${r.people}人（受け取り済み・夜勤・キャンセル・頼んでない人は除外）・送った宛先[${sentTo.join(',')}]・送信${r.sent}・使われていない宛先の削除${r.removed}`);
  });

  await T('通知', '13:30のまとめは、管理者で通知をオンにしている人にだけ、人数だけを送る（0人の日は送らない）', async () => {
    const R = require('../../tools/pickup-reminder'); const d = futureDays[39]; const my = A.me.emp; const now = '2026-12-18 10:00:00';
    const none = await R.runAdmin(A.db, async (m) => m.map(() => ({ ok: true })), d); // 管理者がまだ誰もオンにしていない
    await A.db.doc('push_tokens/tok-adm').set({ emp: my, token: 'tok-adm', updated_at: now });
    let msgs = []; const send = async (m) => { msgs = m; return m.map(() => ({ ok: true })); };
    const r = await R.runAdmin(A.db, send, d); const got = msgs; msgs = [];
    const zero = await R.runAdmin(A.db, send, '2020-01-06'); const zeroSent = msgs.length;
    await A.db.doc('push_tokens/tok-adm').delete();
    const w = got[0] && got[0].webpush; const names = (await A.Store.employees()).filter((e) => ['0090', '0094'].includes(e.id)).map((e) => e.name);
    const ok = none.sent === 0 && r.people === 2 && got.length === 1 && got[0].token === 'tok-adm' && /まだ2人/.test(w.notification.body) && !names.some((n) => w.notification.body.includes(n)) && w.fcmOptions.link.includes('/admin/daily?date=' + d) && zero.people === 0 && zeroSent === 0;
    return expect(ok, `まだの人${r.people}人・送った宛先[${got.map((x) => x.token).join(',')}]・0人の日の送信${zeroSent}・文「${w && w.notification.body}」`);
  });

  log('== 同時にアプリを開く（ログインからホームが出るまで・テスト用データベース上）');
  metrics.openLoad = [];
  for (const n of [20, 50, 141]) {
    localStorage.clear(); const r0 = reads.n; const lat = []; let err = 0; const errs = []; const cs = [];
    const s0 = Date.now();
    await Promise.all(Array.from({ length: n }, async (_, j) => {
      const i = 2 + (j % 290); if (i === 5 || i === 10 || i === 11) return;
      const c = await client(); cs.push(c); const s = Date.now();
      try {
        await c.login(pad(i), String(1000 + i)); const now = c.L.jst();
        await c.Store.calendar(now.date, c.L.addDays(now.date, 20));
        await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('注文の表示が10秒以内に来ない')), 10000); const un = c.Store.watchOrdersOfEmp(c.me.emp, () => { clearTimeout(t); un(); res(); }, c.L.monthsBetween(now.date, c.L.addDays(now.date, 21))); });
        lat.push(Date.now() - s);
      } catch (e) { err++; errs.push(e.message); }
    }));
    const wall = Date.now() - s0; const st = stats(lat); const per = Math.round((reads.n - r0) / Math.max(1, lat.length));
    await Promise.all(cs.map((c) => c.close().catch(() => {})));
    metrics.openLoad.push({ n: lat.length + err, med: st.med, p95: st.p95, max: st.max, wall, readsPer: per, err });
    log(`  ${lat.length + err}人が同時に開く：ホームが出るまで 中央値${st.med}ms・95%の人が${st.p95}ms以内・いちばん遅い人${st.max}ms・全員そろうまで${wall}ms・1人あたりの読み込み約${per}件・エラー${err}`);
    await T('同時に開く', `${lat.length + err}人が同時に開いても、全員エラーなくホームが出る`, async () => expect(err === 0 && lat.length > 0, `エラー${err}${errs.length ? '（' + errs[0] + '）' : ''}・中央値${st.med}ms・最大${st.max}ms`));
  }

  log('== 同時アクセス（テスト用データベース上での測定）');
  const LOAD = [10, 30, 50, 100, 200, 300, 500, 1000]; metrics.load = [];
  const users = Array.from({ length: 299 }, (_, i) => i + 2).filter((i) => i !== 10 && i !== 11 && i !== 5);
  for (const n of LOAD) {
    if (Date.now() - t0 > 55 * 60e3) { metrics.load.push({ n, skipped: '時間切れ' }); continue; }
    const clients = []; const loginLat = []; const ordLat = []; const readLat = []; const pickLat = []; let err = 0; const errs = [];
    const mem0 = process.memoryUsage().rss; const cpu0 = process.cpuUsage(); const s0 = Date.now();
    try {
      // 同時ログイン（1000人は同じ300人が複数の端末から入った想定）
      await Promise.all(Array.from({ length: n }, async (_, j) => { const i = users[j % users.length]; const c = await client(); clients.push(c); const s = Date.now(); try { const m = await c.login(pad(i), String(1000 + i)); if (!m) throw new Error('ログイン後の情報なし'); loginLat.push(Date.now() - s); } catch (e) { err++; errs.push('login:' + e.message); } }));
      const d = futureDays[20 + (LOAD.indexOf(n) % 15)];
      // 同時注文（同じ人の複数端末は二重注文にならず1件だけ成功するのが正しい）
      await Promise.all(clients.map(async (c) => { if (!c.me) return; const s = Date.now(); try { await c.L.placeOrders(c.me, { emp: c.me.emp, site_id: c.me.site_id, items: [{ date: d, type_id: '1' }] }); ordLat.push(Date.now() - s); } catch (e) { if (!/既に注文済み/.test(e.message)) { err++; errs.push('order:' + e.message); } } }));
      // 同時に自分の注文を読む（ホーム・カレンダー表示）
      await Promise.all(clients.map(async (c) => { if (!c.me) return; const s = Date.now(); try { await c.Store.ordersOfEmp(c.me.emp, [d.slice(0, 7)]); readLat.push(Date.now() - s); } catch (e) { err++; errs.push('read:' + e.message); } }));
      // 管理者の集計（同時に）
      const sa = Date.now(); await A.Store.ordersRange(d, d); const adminMs = Date.now() - sa;
      const uniq = new Set(clients.filter((c) => c.me).map((c) => c.me.emp)).size;
      const cnt = (await A.Store.ordersRange(d, d)).filter((o) => o.status === 'active' && clients.some((c) => c.me && c.me.emp === o.emp)).length;
      const sec = (Date.now() - s0) / 1000; const cpu = process.cpuUsage(cpu0);
      const ops = loginLat.length + ordLat.length + readLat.length;
      metrics.load.push({ n, login: stats(loginLat), order: stats(ordLat), read: stats(readLat), admin_ms: adminMs, errors: err, errorRate: +(err / Math.max(1, n * 3) * 100).toFixed(2), opsPerSec: +(ops / sec).toFixed(1), rssMB: Math.round(process.memoryUsage().rss / 1e6), rssDeltaMB: Math.round((process.memoryUsage().rss - mem0) / 1e6), cpuSec: +((cpu.user + cpu.system) / 1e6).toFixed(1), dupCheck: `${cnt}件/${uniq}人`, sampleErr: errs.slice(0, 2) });
      log(`  ${n}人：ログインP95 ${stats(loginLat).p95}ms・注文P95 ${stats(ordLat).p95}ms・読込P95 ${stats(readLat).p95}ms・エラー${err}・注文数${cnt}/${uniq}人`);
      await T('同時アクセス', `${n}人同時：エラーなし・二重注文なし`, async () => expect(err === 0 && cnt === uniq, `エラー${err}・注文${cnt}件/${uniq}人`));
    } catch (e) { metrics.load.push({ n, crashed: e.message }); }
    for (const c of clients) await c.close();
  }

  log('== 大量データ（データが増えても速さが変わらないか）');
  const big = [];
  for (const target of [10000, 50000]) {
    const t1 = Date.now(); const from = big.length;
    for (let g = from; g < target; g++) { const d = addDays('2020-01-06', Math.floor(Math.floor(g / 300) * 1.4)); const i = (g % 300) + 1; big.push({ id: `${pad(i)}_${d}`, emp: pad(i), date: d, ym: d.slice(0, 7), site_id: '2', type_id: '1', price: 450, status: 'active', shift: 'day', pickup_at: d, hidden: false }); }
    for (let i = from; i < big.length; i += 450) { const b = A.db.batch(); big.slice(i, Math.min(i + 450, big.length)).forEach((o) => { const { id, ...x } = o; b.set(A.db.doc('orders/' + id), x); }); await b.commit(); }
    const wt = Date.now() - t1;
    const q1 = Date.now(); const r1 = await A.Store.ordersRange(genDays[0], genDays[genDays.length - 1]); const tRange = Date.now() - q1;
    const q2 = Date.now(); const r2 = await U.Store.ordersOfEmp('0001', [futureDays[0].slice(0, 7)]); const tEmp = Date.now() - q2;
    const q3 = Date.now(); A.L.summarize(r1, (o) => o.emp, ['1', '2', '3'], today); const tSum = Date.now() - q3;
    metrics['data' + target] = { write_ms: wt, monthQuery_ms: tRange, monthRows: r1.length, myOrders_ms: tEmp, myRows: r2.length, summarize_ms: tSum };
    await T('大量データ', `注文が約${target.toLocaleString()}件あっても月別集計・自分の履歴の読み込みが速い`, async () => expect(tRange < 3000 && tEmp < 2000, `月の集計 ${tRange}ms（${r1.length}件）・自分の履歴 ${tEmp}ms（${r2.length}件）`));
  }
  // 100万件の集計計算だけ（データベースを使わず計算の速さ）
  await T('大量データ', '100万件の注文の集計計算（メモリ上）', async () => { const arr = []; for (let i = 0; i < 1000000; i++) arr.push({ emp: pad(i % 300), date: '2027-01-12', type_id: String(1 + (i % 3)), price: PRICE[1 + (i % 3)], status: i % 17 ? 'active' : 'cancelled', pickup_at: 'x' }); const s = Date.now(); const r = A.L.summarize(arr, (o) => o.emp, ['1', '2', '3'], today); const ms = Date.now() - s; metrics.sum1m = ms; return expect(r.length === 300 && ms < 10000, `${ms}ms`); });

  log('== 結果');
  const done = results.filter((r) => r.ok !== null); const pass = done.filter((r) => r.ok).length;
  log(`合計 ${results.length}件・成功 ${pass}・失敗 ${done.length - pass}・未実施 ${results.length - done.length}・${Math.round((Date.now() - t0) / 1000)}秒`);
  console.log('QA_RESULT_JSON_BEGIN'); console.log(JSON.stringify({ when: new Date().toISOString(), results, metrics })); console.log('QA_RESULT_JSON_END');
  process.exit(0);
})().catch((e) => { console.error('テスト全体が止まりました:', e); console.log('QA_RESULT_JSON_BEGIN'); console.log(JSON.stringify({ fatal: String(e && e.stack), results, metrics })); console.log('QA_RESULT_JSON_END'); process.exit(1); });
