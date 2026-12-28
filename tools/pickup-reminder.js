// 受け取り忘れの通知：今日お弁当を頼んでいて（日勤）、まだ「受け取りました」を押していない人の端末にだけ送る。
// 毎日12:25（1回目）と13:30（2回目＋管理者へのまとめ）に cron-job.org が GitHub Actions を起動して動く（GitHub自身の定時実行は遅れるので予備）。ログには件数だけ出し、名前や社員番号は出さない。
const APP_URL = 'https://bento-order-6c2a4.web.app';
const todayJST = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

// 通知を送る相手（社員番号）
async function targets(db, today) {
  const s = await db.collection('orders').where('date', '==', today).get();
  const emps = new Set();
  s.docs.forEach((d) => { const o = d.data(); if (o.status === 'active' && !o.pickup_at && (o.shift || 'day') !== 'night') emps.add(o.emp); });
  return emps;
}
// slot '1' = 1回目（12:25）、slot '2' = 2回目（13:30）。2回目は「まだ押されていない」と少し強めの文にする
const BODY = { '1': '今日のお弁当の「受け取りました」がまだです。受け取ったら押してください。', '2': 'まだ今日のお弁当の「受け取りました」が押されていません。受け取ったら押してください。' };
const message = (token, slot = '1') => ({
  token,
  webpush: {
    notification: { title: 'お弁当の受け取り', body: BODY[slot] || BODY['1'], icon: APP_URL + '/icon-192.png', tag: 'bento-pickup' },
    fcmOptions: { link: APP_URL + '/#/pickup' },
  },
});
// send(tokens) は、宛先ごとの結果 [{ok, gone}] を返す（gone=もう使われていない宛先）
async function run(db, send, today = todayJST()) {
  const emps = await targets(db, today);
  const res = { people: emps.size, devices: 0, sent: 0, failed: 0, removed: 0 };
  if (!emps.size) return res;
  const toks = (await db.collection('push_tokens').get()).docs.filter((d) => emps.has(d.data().emp));
  res.devices = toks.length; if (!toks.length) return res;
  const r = await send(toks.map((d) => d.data().token));
  for (let i = 0; i < toks.length; i++) {
    if (r[i].ok) res.sent++; else { res.failed++; if (r[i].gone) { await toks[i].ref.delete(); res.removed++; } }
  }
  return res;
}
// 管理者向けのまとめ（13:30・slot '2' と一緒に送る。slot '3' はまとめだけを送る時用）：まだ押していない人が何人いるかを、通知をオンにしている管理者にだけ送る。
// 画面を閉じていても見えるので、名前は入れず人数だけ。0人の日は送らない
const adminMessage = (token, n, today) => ({
  token,
  webpush: {
    notification: { title: '受け取り忘れのまとめ', body: `日勤で、まだ${n}人が「受け取りました」を押していません。`, icon: APP_URL + '/icon-192.png', tag: 'bento-admin' },
    fcmOptions: { link: `${APP_URL}/#/admin/daily?date=${today}&shift=day&unpicked=1` },
  },
});
async function adminDevices(db) {
  const ids = new Set((await db.collection('employees').where('role', '==', 'admin').get()).docs.filter((d) => d.data().active !== false).map((d) => d.id));
  return ids.size ? (await db.collection('push_tokens').get()).docs.filter((d) => ids.has(d.data().emp)) : [];
}
async function runAdmin(db, send, today = todayJST()) {
  const n = (await targets(db, today)).size; const res = { people: n, devices: 0, sent: 0, failed: 0, removed: 0 };
  if (!n) return res;
  const toks = await adminDevices(db); res.devices = toks.length; if (!toks.length) return res;
  const r = await send(toks.map((d) => adminMessage(d.data().token, n, today)));
  for (let i = 0; i < toks.length; i++) { if (r[i].ok) res.sent++; else { res.failed++; if (r[i].gone) { await toks[i].ref.delete(); res.removed++; } } }
  return res;
}
module.exports = { targets, run, message, runAdmin, adminMessage };

if (require.main === module) {
  const admin = require('firebase-admin');
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.SA)) });
  const db = admin.firestore(); const m = admin.messaging();
  const GONE = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument'];
  const sendMsgs = async (msgs) => {
    const out = [];
    for (let i = 0; i < msgs.length; i += 500) {
      const b = await m.sendEach(msgs.slice(i, i + 500));
      b.responses.forEach((x) => out.push({ ok: x.success, gone: !x.success && GONE.includes(x.error && x.error.code) }));
    }
    return out;
  };
  const send = (tokens, slot = '1') => sendMsgs(tokens.map((t) => message(t, slot)));
  (async () => {
    if (process.env.CHECK === '1') {
      // 試し：実際には送らない。送る相手の数と、送る仕組みにつながるかだけ確かめる
      const emps = await targets(db, todayJST());
      const devices = (await db.collection('push_tokens').get()).docs.filter((d) => emps.has(d.data().emp)).length;
      let conn = 'OK';
      try { await m.send(message('check-only-not-a-real-device'), true); } catch (e) { conn = GONE.includes(e.code) ? 'OK' : 'NG（' + e.code + '）'; }
      console.log(`試し：送る相手 ${emps.size}人・端末 ${devices}台・送る仕組みへの接続 ${conn}・まとめが届く管理者の端末 ${(await adminDevices(db)).length}台`);
      if (conn !== 'OK') process.exit(1);
      return;
    }
    // テスト：指定した1人の端末にだけ、試しの通知を送る（注文や1日1回の記録には関係しない）
    if (process.env.TEST_EMP) {
      const toks = (await db.collection('push_tokens').where('emp', '==', process.env.TEST_EMP).get()).docs;
      if (!toks.length) return console.log('テスト：その人の端末は登録されていません（通知がオフ）');
      const b = await m.sendEach(toks.map((d) => { const x = message(d.data().token); x.webpush.notification.title = 'お弁当の受け取り（テスト）'; x.webpush.notification.tag = 'bento-test'; return x; }));
      return console.log(`テスト：端末 ${toks.length}台・送信 ${b.successCount}・失敗 ${b.failureCount}${b.failureCount ? '（' + b.responses.filter((r) => !r.success).map((r) => r.error && r.error.code).join(',') + '）' : ''}`);
    }
    // 同じ日に2回送らない（GitHubの自動実行が遅れて、手動で送った後に動いた時など）。遅れすぎた時（14時以降）も送らない
    const flag = db.doc('config/pickup_reminder'); const today = todayJST(); const hour = new Date(Date.now() + 9 * 3600e3).getUTCHours();
    const SLOT = ['2', '3'].includes(process.env.SLOT) ? process.env.SLOT : '1'; const FK = { 1: 'last_date', 2: 'last_date_2', 3: 'last_date_3' }[SLOT]; const SN = { 1: 'お昼', 2: '2回目', 3: '管理者へのまとめ' }[SLOT];
    if (process.env.CHECK === '2') { await flag.set({ [FK]: today }, { merge: true }); return console.log(`今日の${SN}の分は送った扱いにしました`); }
    if (((await flag.get()).data() || {})[FK] === today) return console.log(`今日の${SN}の分はもう送ってあるので送りません`);
    if (process.env.GITHUB_EVENT_NAME === 'schedule' && hour >= 14) return console.log('自動実行が遅れすぎたので送りません');
    // 管理者へのまとめ（同じ日に2回は送らない）
    const sendAdmin = async () => {
      if (((await flag.get()).data() || {}).last_date_3 === today) return console.log('今日の管理者へのまとめはもう送ってあるので送りません');
      const a = await runAdmin(db, sendMsgs, today); await flag.set({ last_date_3: today }, { merge: true });
      console.log(`管理者へのまとめ：まだ押していない人 ${a.people}人・管理者の端末 ${a.devices}台・送信 ${a.sent}・失敗 ${a.failed}`);
    };
    if (SLOT === '3') return sendAdmin();
    const r = await run(db, (tokens) => send(tokens, SLOT));
    await flag.set({ [FK]: today }, { merge: true });
    console.log(`受け取り忘れの通知（${SN}）：対象 ${r.people}人・端末 ${r.devices}台・送信 ${r.sent}・失敗 ${r.failed}（使われていない宛先を ${r.removed}件 削除）`);
    if (SLOT === '2') await sendAdmin().catch((e) => console.log('管理者へのまとめ：失敗', e.code || 'エラー')); // 本人への通知は済んでいるので止めない
  })().catch((e) => { console.error('失敗:', e.code || e.message); process.exit(1); });
}
