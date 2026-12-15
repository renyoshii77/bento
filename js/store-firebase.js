/* データ保存（Firebase：Authentication ＋ Cloud Firestore、無料プランで動作） */
'use strict';
window.Store = (() => {
  let auth, db, sec = null, me = null, mc = null, mAt = 0;
  const DOMAIN = '@bento.local'; // ログイン用の内部アドレス（メールは送られない）
  const enc = (s) => String(s).split('').map((c) => (/[a-z0-9]/.test(c) ? c : '_' + c.charCodeAt(0).toString(16))).join('');
  const emailOf = (empNo, suffix = '') => `${enc(empNo)}${suffix}${DOMAIN}`;
  const docs = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const secondary = () => { if (!sec) sec = firebase.initializeApp(window.FIREBASE_CONFIG, 'secondary'); return sec.auth(); };
  const friendly = (e) => {
    if (e && e.user) return e;
    const m = { 'permission-denied': '権限がないか、締切・休日などの条件により保存できませんでした', unavailable: '通信できません。電波の良い場所で再度お試しください', 'auth/email-already-in-use': 'この社員番号は既に登録されています', 'auth/weak-password': 'パスワードは8文字以上にしてください' };
    return L.err(m[e.code] || e.message);
  };
  const wrap = async (fn) => { try { return await fn(); } catch (e) { throw friendly(e); } };

  return {
    mode: 'firebase',
    async init() {
      if (!window.FIREBASE_CONFIG || !window.FIREBASE_CONFIG.apiKey) throw L.err('js/config.js に Firebase の設定が入っていません（導入方法を参照）');
      firebase.initializeApp(window.FIREBASE_CONFIG);
      auth = firebase.auth(); db = firebase.firestore();
    },
    async needsSetup() { return !(await db.doc('config/setup').get()).exists; },
    onUser(cb) {
      return auth.onAuthStateChanged(async (u) => {
        if (!u) { me = null; return cb(null); }
        try {
          const l = await db.doc('auth/' + u.uid).get();
          if (!l.exists) { await auth.signOut(); return cb(null, 'このアカウントは使えません（パスワードがリセットされた可能性があります）'); }
          const e = await db.doc('employees/' + l.data().emp).get();
          if (!e.exists || !e.data().active) { await auth.signOut(); return cb(null, 'このアカウントは無効化されています'); }
          me = { ...e.data(), emp: e.id }; cb(me);
        } catch (err) { cb(null, friendly(err).message); }
      });
    },
    me() { return me; },
    async reloadMe() { const e = await db.doc('employees/' + me.emp).get(); me = { ...e.data(), emp: e.id }; return me; },
    async login(empNo, pw) {
      const l = await db.doc('login/' + String(empNo).trim()).get();
      if (!l.exists) throw L.err('社員番号またはパスワードが正しくありません');
      try { await auth.signInWithEmailAndPassword(l.data().email, pw); }
      catch (e) { throw L.err(e.code === 'auth/too-many-requests' ? 'ログインの失敗が続いたため、しばらく時間をおいてから再度お試しください' : '社員番号またはパスワードが正しくありません'); }
    },
    logout() { return auth.signOut(); },
    async changePassword(cur, next) {
      return wrap(async () => {
        const u = auth.currentUser;
        try { await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, cur)); } catch (_) { throw L.err('現在のパスワードが正しくありません'); }
        await u.updatePassword(next);
        await db.doc('employees/' + me.emp).update({ must_change: false, updated_at: L.jst().datetime });
        me.must_change = false;
      });
    },
    // 最初の管理者と初期データを作る（公開直後に1回だけ）
    async setup({ emp_no, name, password, company }) {
      return wrap(async () => {
        const cred = await auth.createUserWithEmailAndPassword(emailOf(emp_no), password);
        const now = L.jst().datetime; const b = db.batch(); const d = (p) => db.doc(p);
        b.set(d('config/setup'), { at: now });
        b.set(d('config/settings'), { deadline: '08:30', deadline_min: 510, vendor_name: 'お弁当業者', company_name: company || '', close_day: 15 });
        b.set(d('config/prices'), { 1: 450, 2: 380, 3: 450 });
        [['1', 'rice', 'ご飯付き'], ['2', 'okazu', 'おかずのみ'], ['3', 'oomori', 'ご飯大盛り']].forEach(([id, code, n], i) => b.set(d('types/' + id), { code, name: n, sort: i + 1, active: true }));
        [['1', '本社'], ['2', '新庄工場']].forEach(([id, n], i) => b.set(d('sites/' + id), { name: n, sort: i + 1, active: true }));
        ['総務部', '製造部', '品質管理部', '包装課'].forEach((n, i) => b.set(d('depts/' + (i + 1)), { name: n, sort: i + 1, active: true }));
        b.set(d('employees/' + emp_no), { emp_no, name, kana: '', dept_id: '1', site_id: '1', role: 'admin', active: true, must_change: false, uid: cred.user.uid, created_at: now, updated_at: now });
        b.set(d('auth/' + cred.user.uid), { emp: emp_no });
        b.set(d('login/' + emp_no), { email: emailOf(emp_no) });
        await b.commit();
      });
    },

    // ---------- マスタ・設定 ----------
    async master(force) {
      if (!force && mc && Date.now() - mAt < 30000) return mc;
      const [sites, depts, types, st, pr] = await Promise.all([db.collection('sites').get(), db.collection('depts').get(), db.collection('types').get(), db.doc('config/settings').get(), db.doc('config/prices').get()]);
      const sort = (a, b) => (a.sort || 0) - (b.sort || 0) || Number(a.id) - Number(b.id);
      const prices = pr.data() || {};
      mc = { sites: docs(sites).sort(sort), depts: docs(depts).sort(sort), types: docs(types).sort(sort).map((t) => ({ ...t, price: prices[t.id] ?? 0 })), settings: st.data() || { deadline: '08:30', deadline_min: 510 } };
      mAt = Date.now(); return mc;
    },
    async saveMaster(col, id, data) { return wrap(async () => { await db.doc(`${col}/${id}`).set(data, { merge: true }); mc = null; }); },
    async saveSettings(data) { return wrap(async () => { await db.doc('config/settings').set(data, { merge: true }); mc = null; }); },
    async setPrice(typeId, price) { return wrap(async () => { await db.doc('config/prices').set({ [typeId]: price }, { merge: true }); mc = null; }); },

    // ---------- 会社カレンダー ----------
    async calendar(from, to) {
      const s = await db.collection('calendar').where('date', '>=', from).where('date', '<=', to).get();
      return Object.fromEntries(docs(s).map((r) => [r.date, r]));
    },
    async setCalendarDays(list) {
      return wrap(async () => {
        for (let i = 0; i < list.length; i += 400) {
          const b = db.batch();
          list.slice(i, i + 400).forEach((d) => b.set(db.doc('calendar/' + d.date), { date: d.date, day_type: d.day_type, orderable: d.orderable, note: d.note || '' }));
          await b.commit();
        }
      });
    },
    async setCalendarDay(date, data) { return wrap(() => (data ? db.doc('calendar/' + date).set({ date, ...data }) : db.doc('calendar/' + date).delete())); },

    // ---------- 注文 ----------
    async createOrder(id, data) {
      return wrap(() => db.runTransaction(async (t) => {
        const r = db.doc('orders/' + id);
        if ((await t.get(r)).exists) throw L.err('既に注文済みです');
        t.set(r, data);
      }));
    },
    async updateOrder(id, patch) { return wrap(() => db.doc('orders/' + id).update(patch)); },
    async ordersOfEmp(emp) { return docs(await db.collection('orders').where('emp', '==', emp).get()); },
    watchOrdersOfEmp(emp, cb) { return db.collection('orders').where('emp', '==', emp).onSnapshot((s) => cb(docs(s)), () => {}); },
    async ordersRange(from, to) { return docs(await db.collection('orders').where('date', '>=', from).where('date', '<=', to).get()); },
    watchOrdersByDate(date, cb) { return db.collection('orders').where('date', '==', date).onSnapshot((s) => cb(docs(s)), () => {}); },

    // ---------- 従業員（管理者） ----------
    async employees() { return docs(await db.collection('employees').get()); },
    async createEmployee(data, password) {
      return wrap(async () => {
        if ((await db.doc('employees/' + data.emp_no).get()).exists) throw L.err(`社員番号 ${data.emp_no} は既に登録されています`);
        const a2 = secondary();
        const cred = await a2.createUserWithEmailAndPassword(emailOf(data.emp_no), password);
        await a2.signOut();
        const now = L.jst().datetime; const b = db.batch();
        b.set(db.doc('employees/' + data.emp_no), { ...data, active: true, must_change: true, uid: cred.user.uid, created_at: now, updated_at: now });
        b.set(db.doc('auth/' + cred.user.uid), { emp: data.emp_no });
        b.set(db.doc('login/' + data.emp_no), { email: emailOf(data.emp_no) });
        await b.commit();
      });
    },
    async updateEmployee(emp, data) { return wrap(() => db.doc('employees/' + emp).update({ ...data, updated_at: L.jst().datetime })); },
    // パスワードリセット：新しいログイン用アカウントを発行し、古いものは使えなくする
    async resetPassword(e, password) {
      return wrap(async () => {
        const email = emailOf(e.emp_no, '.r' + Date.now().toString(36));
        const a2 = secondary();
        const cred = await a2.createUserWithEmailAndPassword(email, password);
        await a2.signOut();
        const b = db.batch();
        b.set(db.doc('auth/' + cred.user.uid), { emp: e.id });
        if (e.uid) b.delete(db.doc('auth/' + e.uid));
        b.set(db.doc('login/' + e.emp_no), { email });
        b.update(db.doc('employees/' + e.id), { uid: cred.user.uid, must_change: true, updated_at: L.jst().datetime });
        await b.commit();
      });
    },

    // ---------- メニュー表（Firestoreに分割保存。無料プランのため） ----------
    async menus() { return docs(await db.collection('menus').get()); },
    async uploadMenu(meta, blob) {
      return wrap(async () => {
        const id = String(Date.now());
        const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
        const CH = 700000; const chunks = Math.ceil(b64.length / CH);
        for (let i = 0; i < chunks; i++) await db.doc(`menu_chunks/${id}_${i}`).set({ data: b64.slice(i * CH, (i + 1) * CH) });
        await db.doc('menus/' + id).set({ ...meta, mime: blob.type, size: blob.size, chunks, created_at: L.jst().datetime, by: me.name });
      });
    },
    async deleteMenu(m) { return wrap(async () => { for (let i = 0; i < m.chunks; i++) await db.doc(`menu_chunks/${m.id}_${i}`).delete(); await db.doc('menus/' + m.id).delete(); }); },
    async menuBlob(m) {
      let b64 = '';
      for (let i = 0; i < m.chunks; i++) b64 += (await db.doc(`menu_chunks/${m.id}_${i}`).get()).data().data;
      const bin = atob(b64); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return new Blob([u], { type: m.mime });
    },
  };
})();
