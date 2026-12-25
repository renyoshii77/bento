/* データ保存（Firebase：Authentication ＋ Cloud Firestore、無料プランで動作） */
'use strict';
window.Store = (() => {
  let auth, db, persistP = Promise.resolve(), me = null, mc = null, mAt = 0, menuList = null, menuAt = 0, empCache = null, empAt = 0; const blobs = new Map(); let registering = false, handleUser = null;
  // ---- 待ち受けが止まった時の読み直し：Firebaseの部品の通り道を使わず、FirestoreのREST（普通のHTTP）で直接読む ----
  const restVal = (v) => {
    if (!v) return null;
    if ('stringValue' in v) return v.stringValue; if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue; if ('nullValue' in v) return null; if ('timestampValue' in v) return v.timestampValue;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(restVal);
    if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, restVal(x)]));
    return null;
  };
  const eq = (f, val) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: { stringValue: val } } });
  const restQuery = async (col, filters) => {
    if (!auth.currentUser) throw new Error('rest unavailable');
    const token = await auth.currentUser.getIdToken();
    const where = !filters.length ? undefined : filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } };
    const base = window.FIREBASE_EMULATOR ? `http://${window.FIREBASE_EMULATOR}:8080` : 'https://firestore.googleapis.com';
    const r = await fetch(`${base}/v1/projects/${window.FIREBASE_CONFIG.projectId}/databases/(default)/documents:runQuery`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId: col }], where } }),
    });
    if (!r.ok) throw new Error('rest ' + r.status);
    return (await r.json()).filter((x) => x.document).map((x) => ({ id: x.document.name.split('/').pop(), ...restVal({ mapValue: { fields: x.document.fields } }) }));
  };
  const restOrders = (filters) => restQuery('orders', filters);
  const cmp = (f, op, val) => ({ fieldFilter: { field: { fieldPath: f }, op, value: { stringValue: val } } });
  // スマホに控えを残すデータは、必ずサーバーから読めた時だけ使う。
  // ふつうの get() は電波が切れていると、エラーではなく「空っぽ」を返すことがある。
  // それを控えに残すと、休みの日が消えたまま（＝注文できてしまう）になるため（12/25に実際に起きた）
  const fromServer = async (q, rest) => {
    try { return docs(await q.get({ source: 'server' })); } catch (e) {
      if (e && e.code === 'permission-denied') throw e;
      if (rest) { try { return await rest(); } catch (_) {} }
      throw e;
    }
  };
  const DOMAIN = '@bento.local'; // ログイン用の内部アドレス（メールは送られない）
  const enc = (s) => String(s).split('').map((c) => (/[a-z0-9]/.test(c) ? c : '_' + c.charCodeAt(0).toString(16))).join('');
  const emailOf = (empNo, suffix = '') => `${enc(empNo)}${suffix}${DOMAIN}`;
  // 4文字のパスワードでも使えるように、Firebaseに渡す時だけ決まった文字を付け足す（Firebaseは6文字以上が必要）
  const toAuth = (pw) => String(pw) + '#bento';
  const randId = () => { const a = new Uint32Array(2); crypto.getRandomValues(a); return [...a].map((x) => x.toString(36)).join(''); };
  const nameKey = (s) => L.nameKey(s);
  const docs = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const NET = '通信できません。電波の良い場所で、もう一度お試しください';
  const friendly = (e) => {
    if (e && e.user) return e;
    const m = { 'permission-denied': '権限がないか、締切・休日などの条件により保存できませんでした', unavailable: '通信できません。電波の良い場所で再度お試しください', 'auth/email-already-in-use': 'この社員番号は既に登録されています', 'auth/weak-password': 'パスワードは4文字以上にしてください' };
    if (e && (e.code === 'auth/network-request-failed' || /offline|network/i.test(e.message || ''))) return L.err(NET);
    return L.err(m[e.code] || e.message);
  };
  const wrap = async (fn) => { try { return await fn(); } catch (e) { throw friendly(e); } };
  // 読み取り回数を減らすため、めったに変わらないデータ（設定・届け先・カレンダー・メニュー一覧）はスマホに保存しておく。
  // 管理者が変更すると設定の「版番号」が上がり、次に開いた人だけが読み直す
  const LS = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} } };
  const pid = () => (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.projectId) || '';
  const bump = (...keys) => db.doc('config/settings').set(Object.fromEntries(keys.map((k) => [k, firebase.firestore.FieldValue.increment(1)])), { merge: true });
  let settingsCache = null, settingsAt = 0;
  const readSettings = async (force) => {
    if (!force && settingsCache && Date.now() - settingsAt < 30000) return settingsCache;
    settingsCache = (await db.doc('config/settings').get()).data() || { deadline: '08:30', deadline_min: 510 }; settingsAt = Date.now(); return settingsCache;
  };

  // ===== 受け取り忘れの通知（プッシュ通知） =====
  let fapp = null, msgP = null;
  const loadMsg = () => msgP || (msgP = new Promise((res, rej) => {
    if (firebase.messaging) return res();
    const sc = document.createElement('script'); sc.src = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js';
    sc.onload = res; sc.onerror = () => { msgP = null; rej(L.err('通知の部品を読み込めませんでした。電波のよいところでもう一度試してください')); }; document.head.appendChild(sc);
  }));
  const hex = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 40);
  const pushToken = async () => { await loadMsg(); return fapp.messaging().getToken({ serviceWorkerRegistration: await navigator.serviceWorker.ready }); };
  const savePush = async (token) => {
    const id = await hex(token);
    await db.doc('push_tokens/' + id).set({ emp: me.emp, token, updated_at: L.jst().datetime });
    try { localStorage.setItem('bento_push', JSON.stringify({ emp: me.emp, id, date: L.jst().date })); } catch (_) {}
  };
  const pushLS = () => LS.get('bento_push');

  return {
    mode: 'firebase',
    // on=この端末で通知オン / off / denied=ブロック中 / ios-browser=ホーム画面のアプリから開けばオンにできる / unsupported
    pushState() {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return ios && !standalone ? 'ios-browser' : 'unsupported';
      if (Notification.permission === 'denied') return 'denied';
      const p = pushLS(); return Notification.permission === 'granted' && p && me && p.emp === me.emp ? 'on' : 'off';
    },
    async pushOn() {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw L.err('通知が許可されませんでした。スマホの設定でこのアプリの通知を許可してください');
      return wrap(async () => savePush(await pushToken()));
    },
    async pushEmps() { const s = await db.collection('push_tokens').get(); return new Set(s.docs.map((d) => d.data().emp)); }, // 管理者用：通知をオンにしている人
    async pushOff() {
      const p = pushLS(); try { localStorage.removeItem('bento_push'); } catch (_) {}
      if (p && p.id) await db.doc('push_tokens/' + p.id).delete().catch(() => {});
    },
    // 1日1回、通知の宛先が変わっていないか確かめる（変わっていれば書き直す）
    async pushRefresh() {
      if (this.pushState() !== 'on') return; const p = pushLS(); if (p.date === L.jst().date) return;
      const t = await pushToken(); const id = await hex(t);
      if (id !== p.id) { await db.doc('push_tokens/' + p.id).delete().catch(() => {}); await savePush(t); } else LS.set('bento_push', { ...p, date: L.jst().date });
    },
    async init() {
      if (!window.FIREBASE_CONFIG || !window.FIREBASE_CONFIG.apiKey) throw L.err('js/config.js に Firebase の設定が入っていません（導入方法を参照）');
      // テストでは名前付きで複数の利用者を同時に動かし、テスト用データベース（エミュレーター）につなぐ
      const app = window.FIREBASE_APP_NAME ? firebase.initializeApp(window.FIREBASE_CONFIG, window.FIREBASE_APP_NAME) : firebase.initializeApp(window.FIREBASE_CONFIG);
      auth = app.auth(); db = app.firestore(); fapp = app;
      // iPhoneのホーム画面アプリでは、Firebaseからの返事が画面をタップするまで届かないことがあるため、確実に届く通信方式にする
      if (!window.FIREBASE_EMULATOR) { try { db.settings({ experimentalForceLongPolling: true, merge: true }); } catch (_) {} }
      if (window.FIREBASE_EMULATOR) { auth.useEmulator(`http://${window.FIREBASE_EMULATOR}:9099`, { disableWarnings: true }); db.useEmulator(window.FIREBASE_EMULATOR, 8080); }
      // ログインはアプリ（タブ）を閉じるまで。次に開いた時は必ずパスワードを聞く
      try { persistP = auth.setPersistence(firebase.auth.Auth.Persistence.SESSION).catch(() => {}); } catch (_) {} // ログイン画面を待たせない（ログインする直前に終わっていればよい）
      // 注文・従業員などのデータはスマホに残さない（アプリを閉じたら消える）。前の版で残した分は、表示を待たせずに裏で1回だけ消す
      try {
        if (!localStorage.getItem('bento_idb_cleared') && window.indexedDB) {
          setTimeout(async () => {
            try {
              const list = indexedDB.databases ? await indexedDB.databases() : [];
              list.filter((d) => d.name && d.name.startsWith('firestore/')).forEach((d) => { try { indexedDB.deleteDatabase(d.name); } catch (_) {} });
              localStorage.setItem('bento_idb_cleared', '1');
            } catch (_) {}
          }, 3000);
        }
      } catch (_) {}
    },
    async needsSetup() { return !(await db.doc('config/setup').get()).exists; },
    onUser(cb) {
      handleUser = async (u) => {
        if (!u) { me = null; return cb(null); }
        try {
          const l = await db.doc('auth/' + u.uid).get();
          if (!l.exists) { await auth.signOut(); return cb(null, 'このアカウントは使えません（パスワードがリセットされた可能性があります）'); }
          mc = null; const pre = this.master(true).catch(() => null); // 自分の情報と同時に、メニューの種類・届け先なども読み込み始める
          const e = await db.doc('employees/' + l.data().emp).get();
          await pre;
          if (!e.exists || !e.data().active) { await auth.signOut(); return cb(null, 'このアカウントは無効化されています'); }
          me = { ...e.data(), emp: e.id }; cb(me);
        } catch (err) { cb(null, friendly(err).message); }
      };
      return auth.onAuthStateChanged((u) => { if (!registering) handleUser(u); }); // 登録の途中は、登録が終わってから読み込む
    },
    me() { return me; },
    async reloadMe() { const e = await db.doc('employees/' + me.emp).get(); me = { ...e.data(), emp: e.id }; return me; },
    async login(empNo, pw) {
      let l = null;
      try { for (const k of L.empNoAlts(empNo)) { l = await db.doc('login/' + k).get(); if (l.exists) { empNo = k; break; } } } catch (e) { throw friendly(e); } // 電波がない時は「通信できません」と出す
      if (!l.exists) throw L.err('社員番号またはパスワードが正しくありません');
      if (l.data().pending || !l.data().email) throw L.err('まだパスワードが登録されていません。下の「はじめての方はこちら」から登録してください');
      const tries = [toAuth(pw)]; if (String(pw).length >= 8) tries.push(pw); // 以前の形式のパスワードにも対応
      let last;
      for (const p of tries) {
        try { await (await persistP, auth).signInWithEmailAndPassword(l.data().email, p); return; } catch (e) { last = e; if (e.code === 'auth/network-request-failed') throw L.err(NET); if (e.code === 'auth/too-many-requests') break; }
      }
      throw L.err(last && last.code === 'auth/too-many-requests' ? 'ログインの失敗が続いたため、しばらく時間をおいてから再度お試しください' : '社員番号またはパスワードが正しくありません');
    },
    // 本人によるパスワード登録（はじめて・再登録）：社員番号＋氏名が管理者の登録内容と一致すれば登録できる
    // 登録画面用：部署と届け先の一覧（ログイン前でも読める）
    async publicLists() {
      const [s, d] = await Promise.all([db.collection('sites').get(), db.collection('depts').get()]);
      const f = (q) => docs(q).filter((x) => x.active).sort((a, b) => (a.sort || 0) - (b.sort || 0));
      return { sites: f(s), depts: f(d) };
    },
    async register(empNo, name, pw, prof = {}) {
      let l = null;
      for (const k of L.empNoAlts(empNo)) { l = await db.doc('login/' + k).get(); if (l.exists) { empNo = k; break; } }
      if (!l.exists) throw L.err('この社員番号は登録されていません。管理者に確認してください');
      if (!l.data().pending) throw L.err('この社員番号は既にパスワード登録済みです。忘れた場合は管理者に「パスワード再登録」を頼んでください');
      let cred; registering = true;
      try { cred = await (await persistP, auth).createUserWithEmailAndPassword(`${enc(empNo)}.${randId()}${DOMAIN}`, toAuth(pw)); } catch (e) { setTimeout(() => { registering = false; }, 2000); throw friendly(e); }
      try {
        const u = cred.user; const b = db.batch(); const now = L.jst().datetime;
        b.set(db.doc('auth/' + u.uid), { emp: empNo, name: nameKey(name) });
        b.update(db.doc('employees/' + empNo), { pending: false, must_change: false, uid: u.uid, updated_at: now, ...(prof.site_id ? { dept_id: prof.dept_id || null, site_id: prof.site_id, needs_profile: false } : {}) });
        b.set(db.doc('login/' + empNo), { email: u.email });
        await b.commit();
        registering = false; await handleUser(auth.currentUser);
      } catch (e) {
        try { await cred.user.delete(); } catch (_) { await auth.signOut(); }
        setTimeout(() => { registering = false; }, 2000); // ログアウトの通知で登録画面が消えないように少し待つ
        throw L.err(e.code === 'permission-denied' ? '社員番号と氏名が登録内容と一致しません（会社に登録している名前で入れてください）' : friendly(e).message);
      }
    },
    async logout(byUser) { if (byUser) { try { const p = pushLS(); if (p && me && p.emp === me.emp) await this.pushOff(); } catch (_) {} } return auth.signOut(); }, // 自分でログアウトした時だけ通知を止める（しばらく使わず自動でログアウトした時は届くまま）
    async changePassword(cur, next) {
      return wrap(async () => {
        const u = auth.currentUser;
        let ok = false;
        for (const p of [toAuth(cur), cur]) {
          if (ok || String(p).length < 6) continue;
          try { await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, p)); ok = true; } catch (_) {}
        }
        if (!ok) throw L.err('現在のパスワードが正しくありません');
        await u.updatePassword(toAuth(next));
        await db.doc('employees/' + me.emp).update({ must_change: false, updated_at: L.jst().datetime });
        me.must_change = false;
      });
    },
    // 最初の管理者と初期データを作る（公開直後に1回だけ）
    async setup({ emp_no, name, password, company }) {
      return wrap(async () => {
        const cred = await (await persistP, auth).createUserWithEmailAndPassword(emailOf(emp_no), toAuth(password));
        const now = L.jst().datetime; const b = db.batch(); const d = (p) => db.doc(p);
        b.set(d('config/setup'), { at: now });
        b.set(d('config/settings'), { deadline: '08:30', deadline_min: 510, night_deadline: '13:00', night_deadline_min: 780, vendor_name: 'お弁当業者', company_name: company || '', close_day: 15 });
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
      const settings = await readSettings(true); const rev = settings.rev || 0;
      const key = 'bento_master2_' + pid(); let c = LS.get(key);
      if (!c || c.rev !== rev) {
        const col = (n) => fromServer(db.collection(n), () => restQuery(n, []));
        const [sites, depts, types, pr] = await Promise.all([col('sites'), col('depts'), col('types'), db.doc('config/prices').get({ source: 'server' })]);
        c = { rev, sites, depts, types, prices: pr.data() || {} }; LS.set(key, c);
      }
      const sort = (a, b) => (a.sort || 0) - (b.sort || 0) || Number(a.id) - Number(b.id);
      mc = { sites: [...c.sites].sort(sort), depts: [...c.depts].sort(sort), types: [...c.types].sort(sort).map((t) => ({ ...t, price: c.prices[t.id] ?? 0 })), settings };
      mAt = Date.now(); return mc;
    },
    async deleteMaster(col, id) { return wrap(async () => { await db.doc(`${col}/${id}`).delete(); await bump('rev'); mc = null; }); },
    async saveMaster(col, id, data) { return wrap(async () => { await db.doc(`${col}/${id}`).set(data, { merge: true }); await bump('rev'); mc = null; }); },
    async saveSettings(data) { return wrap(async () => { await db.doc('config/settings').set(data, { merge: true }); mc = null; settingsCache = null; }); },
    async setPrice(typeId, price) { return wrap(async () => { await db.doc('config/prices').set({ [typeId]: price }, { merge: true }); await bump('rev'); mc = null; }); },

    // ---------- 会社カレンダー ----------
    async calendar(from, to) {
      const months = L.monthsBetween(from, to);
      const all = async () => Object.fromEntries((await wrap(() => fromServer(db.collection('calendar').where('date', '>=', from).where('date', '<=', to)))).map((r) => [r.date, r]));
      if (months.length > 24) return all(); // バックアップなど全期間は、その都度読む
      const rev = (await readSettings()).cal_rev || 0; const key = 'bento_cal2_' + pid();
      const old = LS.get(key); let c = old; if (!c || c.rev !== rev) c = { rev, m: {} };
      const miss = months.filter((m) => !c.m[m]);
      if (miss.length) {
        const s0 = L.monthRange(miss[0]).start, s1 = L.monthRange(miss[miss.length - 1]).end;
        let got;
        try { got = await fromServer(db.collection('calendar').where('date', '>=', s0).where('date', '<=', s1), () => restQuery('calendar', [cmp('date', 'GREATER_THAN_OR_EQUAL', s0), cmp('date', 'LESS_THAN_OR_EQUAL', s1)])); } catch (e) {
          // 読めなかった時：前の控えがあればそれを使う（保存はしない）。無ければ「休みなし」と見せずにエラーにする
          if (old && old.m && months.every((m) => old.m[m])) return Object.fromEntries(months.flatMap((m) => old.m[m]).filter((r) => r.date >= from && r.date <= to).map((r) => [r.date, r]));
          throw friendly(e);
        }
        miss.forEach((m) => { c.m[m] = got.filter((r) => r.date.slice(0, 7) === m); });
        const keep = Object.keys(c.m).sort().slice(-12); c.m = Object.fromEntries(keep.map((k) => [k, c.m[k]])); LS.set(key, c);
      }
      return Object.fromEntries(months.flatMap((m) => c.m[m] || []).filter((r) => r.date >= from && r.date <= to).map((r) => [r.date, r]));
    },
    async setCalendarDays(list) {
      return wrap(async () => {
        for (let i = 0; i < list.length; i += 400) {
          const b = db.batch();
          list.slice(i, i + 400).forEach((d) => b.set(db.doc('calendar/' + d.date), { date: d.date, day_type: d.day_type, orderable: d.orderable, note: d.note || '' }));
          await b.commit();
        }
        await bump('cal_rev'); settingsCache = null;
      });
    },
    // 登録されている一番先の日付（年度のカレンダーの入れ忘れに気づくため。1件だけ読む）
    async calendarLastDate() { const s = await db.collection('calendar').orderBy('date', 'desc').limit(1).get(); return s.empty ? null : s.docs[0].id; },
    async setCalendarDay(date, data) { return wrap(async () => { await (data ? db.doc('calendar/' + date).set({ date, ...data }) : db.doc('calendar/' + date).delete()); await bump('cal_rev'); settingsCache = null; }); },

    // ---------- 注文 ----------
    async createOrder(id, data) {
      return wrap(async () => {
        const r = db.doc('orders/' + id);
        let exists = false;
        try { exists = (await r.get()).exists; } catch (_) { /* まだ無い注文は一般の人には読めない＝未注文 */ }
        if (exists) throw L.err('既に注文済みです');
        await r.set(data); // 新規作成はルールで「締切前・営業日・正しい価格」を確認
      });
    },
    async updateOrder(id, patch) { return wrap(() => db.doc('orders/' + id).update(patch)); },
    // 自分の注文は「必要な月だけ」読む（全部読むと、使うほど遅く・読み取り回数も増えるため）
    async ordersOfEmp(emp, months) {
      const q = db.collection('orders').where('emp', '==', emp);
      if (!months) return docs(await q.get());
      try { return docs(await q.where('ym', 'in', months.slice(0, 30)).get()); }
      catch (_) { return docs(await q.get()).filter((o) => months.includes(o.date.slice(0, 7))); }
    },
    // 自分の注文。待ち受けの最初の返事が1.5秒来なければ「その場で1回読む」で出す（iPhoneのホーム画面アプリでは、変化の待ち受けの最初の返事が
    // 画面をタップするまで届かないことがあるため）。そのあとの変化は待ち受けで反映する
    watchOrdersOfEmp(emp, cb, months) {
      const q = db.collection('orders').where('emp', '==', emp); let stop = false, live = false;
      const keep = (list) => (months ? list.filter((o) => months.includes(o.date.slice(0, 7))) : list);
      const viaRest = () => (months ? restOrders([eq('emp', emp), { fieldFilter: { field: { fieldPath: 'ym' }, op: 'IN', value: { arrayValue: { values: months.slice(0, 30).map((m) => ({ stringValue: m })) } } } }]) : restOrders([eq('emp', emp)]));
      const fb = setTimeout(() => { if (!stop && !live) viaRest().catch(() => { if (window.SIMULATE_STALL) throw new Error('stalled'); return this.ordersOfEmp(emp, months); }).then((o) => { if (!stop && !live) cb(keep(o)); }).catch(() => {}); }, 1500); // 1.5秒返事がなければ別の道で1回読む
      const onSnap = (s) => { if (stop || window.SIMULATE_STALL || (s.metadata.fromCache && !s.metadata.hasPendingWrites)) return; live = true; cb(keep(docs(s))); };
      let un = (months ? q.where('ym', 'in', months.slice(0, 30)) : q).onSnapshot({ includeMetadataChanges: true }, onSnap, () => {
        if (months) un = q.onSnapshot({ includeMetadataChanges: true }, onSnap, () => {});
      });
      return () => { stop = true; clearTimeout(fb); un(); };
    },
    // 登録済みの社員に名前の照合キーを付ける（管理者が開いた時に1回だけ）
    async fixNameKeys() {
      const s = await db.collection('employees').get(); const b = db.batch(); let n = 0;
      s.docs.forEach((d) => { const k = nameKey(d.data().name); const a = nameKey(d.data().alias || ''); if (d.data().name_key !== k || d.data().alias_key !== a) { b.update(d.ref, { name_key: k, alias_key: a }); n++; } });
      if (n) await b.commit(); empCache = null; return n;
    },
    // 古い注文に「月」の印を付ける（管理者が開いた時に1回だけ）
    async fixOrderMonths() {
      const s = await db.collection('orders').where('date', '>=', '2026-01-01').get();
      const need = s.docs.filter((d) => !d.data().ym);
      for (let i = 0; i < need.length; i += 400) { const b = db.batch(); need.slice(i, i + 400).forEach((d) => b.update(d.ref, { ym: d.data().date.slice(0, 7) })); await b.commit(); }
      return need.length;
    },
    async ordersRange(from, to) { return wrap(() => fromServer(db.collection('orders').where('date', '>=', from).where('date', '<=', to), () => restQuery('orders', [cmp('date', 'GREATER_THAN_OR_EQUAL', from), cmp('date', 'LESS_THAN_OR_EQUAL', to)]))); },
    // その日の全員の注文。待ち受けの返事が1.5秒来なければ「その場で1回読む」で全員分を出し、そのあとの変化は待ち受けで反映する
    // （手元に残っている一部だけの結果は出さない）
    watchOrdersByDate(date, cb) {
      const q = db.collection('orders').where('date', '==', date); let stop = false, live = false;
      const fb = setTimeout(() => { if (!stop && !live) restOrders([eq('date', date)]).catch(async () => { if (window.SIMULATE_STALL) throw new Error('stalled'); return docs(await q.get()); }).then((o) => { if (!stop && !live) cb(o); }).catch(() => {}); }, 1500); // 1.5秒返事がなければ別の道で1回読む
      const un = q.onSnapshot({ includeMetadataChanges: true }, (s) => {
        if (stop || window.SIMULATE_STALL || (s.metadata.fromCache && !s.metadata.hasPendingWrites)) return; live = true; cb(docs(s));
      }, () => {});
      return () => { stop = true; clearTimeout(fb); un(); };
    },

    // ---------- 従業員（管理者） ----------
    async employees(force) {
      if (!force && empCache && Date.now() - empAt < 60000) return empCache;
      empCache = await wrap(() => fromServer(db.collection('employees'), () => restQuery('employees', []))); empAt = Date.now(); return empCache;
    },
    // 管理者は社員番号・氏名などを登録するだけ。パスワードは本人が「はじめての方」から決める
    async createEmployee(data) {
      return wrap(async () => {
        empCache = null;
        if ((await db.doc('employees/' + data.emp_no).get()).exists) throw L.err(`社員番号 ${data.emp_no} は既に登録されています`);
        const now = L.jst().datetime; const b = db.batch();
        b.set(db.doc('employees/' + data.emp_no), { ...data, name_key: nameKey(data.name), alias_key: nameKey(data.alias || ''), active: true, pending: true, must_change: false, uid: null, created_at: now, updated_at: now });
        b.set(db.doc('login/' + data.emp_no), { pending: true });
        await b.commit();
      });
    },
    // 本人が部署・いつもの届け先を選ぶ
    async saveMyProfile(data) { return wrap(async () => { await db.doc('employees/' + me.emp).update({ dept_id: data.dept_id || null, site_id: data.site_id, needs_profile: false, updated_at: L.jst().datetime }); Object.assign(me, data, { needs_profile: false }); }); },
    async updateEmployee(emp, data) { empCache = null; if (data.name) data = { ...data, name_key: nameKey(data.name), alias_key: nameKey(data.alias || '') }; return wrap(() => db.doc('employees/' + emp).update({ ...data, updated_at: L.jst().datetime })); },
    // 名簿から一括登録（既にある社員番号は飛ばす）
    async createEmployees(list) {
      return wrap(async () => {
        const exist = new Set((await this.employees(true)).map((e) => e.id)); const now = L.jst().datetime; let n = 0;
        const todo = list.filter((x) => !exist.has(x.emp_no));
        for (let i = 0; i < todo.length; i += 200) {
          const b = db.batch();
          todo.slice(i, i + 200).forEach((x) => {
            b.set(db.doc('employees/' + x.emp_no), { emp_no: x.emp_no, name: x.name, alias: x.alias || '', name_key: nameKey(x.name), alias_key: nameKey(x.alias || ''), role: x.role, dept_id: x.dept_id || null, site_id: (mc && mc.sites[0] && mc.sites[0].id) || '1', needs_profile: true, active: true, pending: true, must_change: false, uid: null, created_at: now, updated_at: now });
            b.set(db.doc('login/' + x.emp_no), { pending: true }); n++;
          });
          await b.commit();
        }
        empCache = null; return { added: n, skipped: list.length - n };
      });
    },
    // 部署をまとめて変更 [{ id, dept_id }]
    async setDepts(list) {
      return wrap(async () => {
        const now = L.jst().datetime;
        for (let i = 0; i < list.length; i += 400) { const b = db.batch(); list.slice(i, i + 400).forEach((x) => b.update(db.doc('employees/' + x.id), { dept_id: x.dept_id || null, updated_at: now })); await b.commit(); }
        empCache = null;
      });
    },
    // 退職者などの削除（過去の注文は残る）
    async deleteEmployee(e) {
      return wrap(async () => { const b = db.batch(); b.delete(db.doc('employees/' + e.id)); b.delete(db.doc('login/' + e.id)); if (e.uid) b.delete(db.doc('auth/' + e.uid)); await b.commit(); empCache = null; });
    },
    async allOrders() { return wrap(() => fromServer(db.collection('orders'))); },
    // 終わってから日がたったメニュー表を消す（画像がたまり続けないように）
    async cleanupMenus(keepDays = 14) {
      const limit = L.addDays(L.jst().date, -keepDays); const old = (await this.menus()).filter((m) => m.date_to && m.date_to < limit);
      for (const m of old) await this.deleteMenu(m);
      return old.length;
    },
    // パスワード再登録：今のパスワードを使えなくして、本人が「はじめての方」から登録し直せる状態に戻す
    async resetPassword(e) {
      return wrap(async () => {
        empCache = null;
        const b = db.batch();
        if (e.uid) b.delete(db.doc('auth/' + e.uid));
        b.set(db.doc('login/' + e.id), { pending: true });
        b.update(db.doc('employees/' + e.id), { pending: true, uid: null, must_change: false, updated_at: L.jst().datetime });
        await b.commit();
      });
    },

    // ---------- メニュー表（Firestoreに分割保存。無料プランのため） ----------
    // メニュー一覧は1分間使い回す。画像は一度読んだら端末に残して、2回目からはすぐ表示
    async menus() {
      if (menuList && Date.now() - menuAt < 60000) return menuList;
      const rev = (await readSettings()).menu_rev || 0; const key = 'bento_menus2_' + pid(); const c = LS.get(key);
      if (c && c.rev === rev) menuList = c.list; else {
        let got; try { got = await fromServer(db.collection('menus'), () => restQuery('menus', [])); } catch (e) { return (c && c.list) || []; } // メニュー表が読めなくても注文はできるように。控えには残さない
        menuList = got; LS.set(key, { rev, list: menuList });
      }
      menuAt = Date.now(); return menuList;
    },
    async uploadMenu(meta, blob) {
      return wrap(async () => {
        const id = String(Date.now());
        const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
        const CH = 700000; const chunks = Math.ceil(b64.length / CH);
        await Promise.all([...Array(chunks).keys()].map((i) => db.doc(`menu_chunks/${id}_${i}`).set({ data: b64.slice(i * CH, (i + 1) * CH) })));
        await db.doc('menus/' + id).set({ ...meta, mime: blob.type, size: blob.size, chunks, created_at: L.jst().datetime, by: me.name });
        await bump('menu_rev'); settingsCache = null; menuList = null;
      });
    },
    async deleteMenu(m) { return wrap(async () => { await Promise.all([...Array(m.chunks).keys()].map((i) => db.doc(`menu_chunks/${m.id}_${i}`).delete())); await db.doc('menus/' + m.id).delete(); await bump('menu_rev'); settingsCache = null; menuList = null; blobs.delete(m.id); }); },
    async menuBlob(m) {
      if (blobs.has(m.id)) return blobs.get(m.id);
      // メニュー表の画像（個人の情報ではない）はスマホに保存して、2回目からはダウンロードしない
      const key = `/__menu_cache/${pid()}/${m.id}`; const store = async () => { try { return await caches.open('bento-menu-img'); } catch (_) { return null; } };
      const p = (async () => {
        const cs = await store();
        if (cs) { try { const hit = await cs.match(key); if (hit) return await hit.blob(); } catch (_) {} }
        const part = async (i) => (await db.doc(`menu_chunks/${m.id}_${i}`).get()).data().data;
        const b64 = (await Promise.all([...Array(m.chunks).keys()].map(part))).join('');
        const bin = atob(b64); const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        const blob = new Blob([u], { type: m.mime });
        if (cs) {
          try {
            await cs.put(key, new Response(blob, { headers: { 'content-type': m.mime || 'application/octet-stream' } }));
            // もう一覧にない（消された・古い）メニューの画像は消す
            const live = new Set((menuList || []).map((x) => `/__menu_cache/${pid()}/${x.id}`)); live.add(key);
            for (const r of await cs.keys()) { const path = new URL(r.url).pathname; if (!live.has(path)) await cs.delete(r); }
          } catch (_) {}
        }
        return blob;
      })();
      blobs.set(m.id, p); p.catch(() => blobs.delete(m.id));
      return p;
    },
  };
})();
