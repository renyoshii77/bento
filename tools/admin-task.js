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
  process.exit(0);
})().catch((e) => { console.error('失敗:', e.message); process.exit(1); });
