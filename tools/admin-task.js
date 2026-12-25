// 管理用の一回きりの作業（GitHub Actions から手動で実行）。ログに個人名は出さない。
const admin = require('firebase-admin');
const crypto = require('crypto');
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.SA)) });
const db = admin.firestore();
const nameKey = (s) => String(s || '').normalize('NFKC').normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC').toLowerCase()
  .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s　・･.,，、'’\-‐=＝]/g, '');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const jst = new Date(Date.now() + 9 * 3600e3); const today = jst.toISOString().slice(0, 10);
const now = jst.toISOString().slice(0, 19).replace('T', ' ');
(async () => {
  // ① 祝日だが会社が稼働する日を出勤日に
  const days = (process.env.WORK_DAYS || '').split(',').filter(Boolean);
  for (const d of days) await db.doc('calendar/' + d).set({ date: d, day_type: 'work', orderable: true, note: '祝日（会社は稼働）' });
  console.log('出勤日にした日数:', days.length);
  // ② 指定の人の今日の注文を取消（名前はハッシュで照合）
  const h = process.env.CANCEL_NAME_HASH;
  if (h) {
    const emps = (await db.collection('employees').get()).docs.filter((d) => sha(d.data().name_key || nameKey(d.data().name)) === h);
    let n = 0;
    for (const e of emps) {
      const ref = db.doc(`orders/${e.id}_${today}`); const o = await ref.get();
      if (o.exists && o.data().status === 'active') {
        await ref.update({ status: 'cancelled', cancelled_at: now, cancel_reason: '管理者が取消', hidden: true, updated_at: now,
          log: [...(o.data().log || []), { at: now, by: '管理者', action: '管理者がキャンセル', reason: '管理者が取消' }] });
        n++;
      }
    }
    console.log('該当した人:', emps.length, '／取り消した注文:', n, '（', today, '）');
  }
  // ③ メニュー担当にする（社員番号と名前のハッシュが両方合う人だけ）
  const mh = process.env.MENU_EDITOR_HASH, me = process.env.MENU_EDITOR_EMP;
  if (mh && me) {
    const d = await db.doc('employees/' + me).get();
    const ok = d.exists && sha(d.data().name_key || nameKey(d.data().name)) === mh;
    if (ok) await d.ref.update({ menu_editor: true, updated_at: now });
    console.log('メニュー担当にした人数:', ok ? 1 : 0);
  }
  // ④ 今どれだけ入っているか（件数とおおよその大きさだけ。個人名は出さない）
  if (process.env.REPORT) {
    const size = (o) => Buffer.byteLength(JSON.stringify(o));
    for (const c of ['orders', 'employees', 'calendar', 'menus', 'menu_chunks', 'sites', 'depts', 'types', 'config', 'login', 'auth']) {
      const q = await db.collection(c).get(); let b = 0; q.docs.forEach((d) => { b += size(d.data()) + d.id.length + 32; });
      console.log(`${c}: ${q.size}件・約${(b / 1024).toFixed(0)}KB`);
    }
    const o = (await db.collection('orders').get()).docs.map((d) => d.data());
    const act = o.filter((x) => x.status === 'active');
    console.log('注文の内訳: 有効', act.length, '件／取消', o.length - act.length, '件／日付', o.length ? o.map((x) => x.date).sort()[0] + '〜' + o.map((x) => x.date).sort().slice(-1)[0] : '-');
    console.log('今日の注文:', act.filter((x) => x.date === today).length, '件');
    const e = (await db.collection('employees').get()).docs.map((d) => d.data());
    console.log('社員: 全', e.length, '人／パスワード登録済み', e.filter((x) => !x.pending).length, '人／無効', e.filter((x) => x.active === false).length, '人／管理者', e.filter((x) => x.role === 'admin').length, '人／メニュー担当', e.filter((x) => x.menu_editor).length, '人');
  }
  // ⑤ 1人の状態を調べる（名前は出さない）
  if (process.env.INSPECT_EMP) {
    const d = await db.doc('employees/' + process.env.INSPECT_EMP).get(); const x = d.data() || {};
    console.log('調査:', JSON.stringify({ exists: d.exists, active: x.active, pending: x.pending, role: x.role, has_uid: !!x.uid, needs_profile: x.needs_profile, menu_editor: x.menu_editor, created_at: x.created_at, updated_at: x.updated_at, keys: Object.keys(x).sort() }));
    const l = await db.doc('login/' + process.env.INSPECT_EMP).get(); console.log('ログイン情報:', JSON.stringify({ exists: l.exists, pending: (l.data() || {}).pending, has_email: !!(l.data() || {}).email }));
    if (x.uid) { const a = await db.doc('auth/' + x.uid).get(); console.log('本人の鍵:', a.exists ? 'あり' : 'なし'); }
    const os = (await db.collection('orders').where('emp', '==', process.env.INSPECT_EMP).get()).docs.map((o) => o.data());
    console.log('注文:', os.map((o) => `${o.date} ${o.status} 作成${o.created_at || ''} 更新${o.updated_at || ''}`).join(' / '));
    const all = (await db.collection('employees').get()).docs.map((e) => e.data()).filter((e) => e.active !== true);
    console.log('有効でない人の数:', all.length, ' activeの値:', JSON.stringify(all.map((e) => e.active)), ' 更新日時:', JSON.stringify(all.map((e) => e.updated_at)));
  }
  // ⑤-2 会社カレンダーの1か月分と版番号を見る（読むだけ）
  if (/^\d{4}-\d{2}$/.test(process.env.INSPECT_CAL || '')) {
    const m = process.env.INSPECT_CAL; const q = await db.collection('calendar').where('date', '>=', m + '-01').where('date', '<=', m + '-31').get();
    const t = (x) => new Date(x.toMillis() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    q.docs.forEach((d) => console.log('暦:', d.id, d.data().day_type, d.data().orderable, '更新', t(d.updateTime)));
    const s = await db.doc('config/settings').get(); console.log('暦:', m, q.size, '件／cal_rev', s.data().cal_rev, '／設定の更新', t(s.updateTime));
    const os = (await db.collection('orders').where('date', '>=', m + '-01').where('date', '<=', m + '-31').get()).docs.map((d) => d.data()); const off = new Set(q.docs.filter((d) => !d.data().orderable).map((d) => d.id));
    console.log('暦: 休みの日に入っている有効な注文', os.filter((o) => o.status === 'active' && off.has(o.date)).length, '件');
  }
  // ⑥ 前からある注文に名前と部署を書き足す（管理者の画面で名簿を読まずに済むように）
  if (process.env.BACKFILL_NAMES) {
    const emps = new Map((await db.collection('employees').get()).docs.map((d) => [d.id, d.data()]));
    const need = (await db.collection('orders').get()).docs.filter((d) => !d.data().emp_name && emps.has(d.data().emp));
    for (let i = 0; i < need.length; i += 400) { const b = db.batch(); need.slice(i, i + 400).forEach((d) => { const e = emps.get(d.data().emp); b.update(d.ref, { emp_name: e.name, dept_id: e.dept_id || null }); }); await b.commit(); }
    console.log('名前を書き足した注文:', need.length, '件');
  }
  process.exit(0);
})().catch((e) => { console.error('失敗:', e.message); process.exit(1); });
