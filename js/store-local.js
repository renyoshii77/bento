/* デモ用データ保存（このブラウザの中だけ。本番は store-firebase.js） */
'use strict';
window.Store = (() => {
  const KEY = 'bento_lite_demo';
  let D; let me = null; const userCbs = []; const watchers = [];
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (_) {} watchers.forEach((w) => w()); };
  const h = (s) => { let x = 5381; for (const c of String(s)) x = ((x << 5) + x + c.charCodeAt(0)) >>> 0; return 'd' + x.toString(36); };
  const list = (col) => Object.entries(D[col] || {}).map(([id, v]) => ({ id, ...clone(v) }));
  function seed() {
    const now = L.jst().datetime;
    D = {
      config: { setup: true, settings: { deadline: '08:30', deadline_min: 510, night_deadline: '13:00', night_deadline_min: 780, vendor_name: 'お弁当業者', company_name: '', close_day: 15 }, prices: { 1: 450, 2: 380, 3: 450 } },
      types: { 1: { code: 'rice', name: 'ご飯付き', sort: 1, active: true }, 2: { code: 'okazu', name: 'おかずのみ', sort: 2, active: true }, 3: { code: 'oomori', name: 'ご飯大盛り', sort: 3, active: true } },
      sites: { 1: { name: '本社', sort: 1, active: true }, 2: { name: '新庄工場', sort: 2, active: true } },
      depts: { 1: { name: '総務部', sort: 1, active: true }, 2: { name: '製造部', sort: 2, active: true }, 3: { name: '品質管理部', sort: 3, active: true }, 4: { name: '包装課', sort: 4, active: true } },
      employees: {}, pw: {}, calendar: {}, orders: {}, menus: {}, files: {},
    };
    const emps = [['A0001', '管理 太郎', '1', '1', 'admin', 'admin1234'], ['E0001', '山田 花子', '2', '1', 'user', 'user1234'], ['E0002', '佐藤 一郎', '4', '2', 'user', 'user1234'], ['E0003', '鈴木 次郎', '3', '2', 'user', 'user1234']];
    for (const [no, name, dept, site, role, pw] of emps) { D.employees[no] = { emp_no: no, name, kana: '', dept_id: dept, site_id: site, role, active: true, must_change: false, created_at: now, updated_at: now }; D.pw[no] = h(pw); }
    // サンプル注文
    const now2 = L.jst(); let d = now2.date; const days = [];
    while (days.length < 6) { d = L.addDays(d, 1); if (L.dayInfo(d, {}).orderable) days.push(d); }
    const today = L.dayInfo(now2.date, {}).orderable ? [now2.date] : [];
    [['E0001', '1'], ['E0002', '2'], ['E0003', '2']].forEach(([emp, site], k) => {
      [...today, ...days].forEach((date, i) => {
        if ((i + k) % 4 === 3) return;
        const t = String(((i + k) % 3) + 1);
        D.orders[`${emp}_${date}`] = { emp, date, ym: date.slice(0, 7), site_id: site, type_id: t, price: D.config.prices[t], status: 'active', created_at: now, created_by: emp, updated_at: now, cancel_reason: null, cancelled_at: null, pickup_at: date === now2.date && emp === 'E0002' ? now : null, pickup_by: null, log: [{ at: now, by: D.employees[emp].name, action: '注文' }] };
      });
    });
  }
  return {
    mode: 'demo',
    async init() { try { D = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { D = null; } if (!D) { seed(); save(); } },
    reset() { try { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '_me'); } catch (_) {} },
    async needsSetup() { return false; },
    onUser(cb) {
      userCbs.push(cb);
      let emp = null; try { emp = localStorage.getItem(KEY + '_me'); } catch (_) {}
      const e = emp && D.employees[emp];
      me = e && e.active ? { ...clone(e), emp } : null;
      setTimeout(() => cb(me), 0);
      return () => {};
    },
    me() { return me; },
    async reloadMe() { me = { ...clone(D.employees[me.emp]), emp: me.emp }; return me; },
    async login(empNo, pw) {
      const e = D.employees[L.empNoAlts(empNo).find((k) => D.employees[k])];
      if (e && e.pending) throw L.err('まだパスワードが登録されていません。下の「はじめての方はこちら」から登録してください');
      if (!e || D.pw[e.emp_no] !== h(pw)) throw L.err('社員番号またはパスワードが正しくありません');
      if (!e.active) throw L.err('このアカウントは無効化されています');
      try { localStorage.setItem(KEY + '_me', e.emp_no); } catch (_) {}
      me = { ...clone(e), emp: e.emp_no }; userCbs.forEach((cb) => cb(me));
    },
    // テストモードの通知：本物の通知は送らず、オン・オフの記録だけ
    pushState() { const p = (D.push || {})[me && me.emp]; return p ? 'on' : 'off'; },
    async pushOn() { D.push = D.push || {}; D.push[me.emp] = { emp: me.emp, token: 'demo', updated_at: L.jst().datetime }; save(); },
    async pushEmps() { return new Set(Object.keys(D.push || {})); },
    async pushOff() { if (D.push && me) delete D.push[me.emp]; save(); },
    async pushRefresh() {},
    async logout(byUser) { try { if (byUser && D.push && me) { delete D.push[me.emp]; save(); } } catch (_) {} try { localStorage.removeItem(KEY + '_me'); } catch (_) {} me = null; userCbs.forEach((cb) => cb(null)); },
    async publicLists() { const f = (c) => list(c).filter((x) => x.active); return { sites: f('sites'), depts: f('depts') }; },
    async register(empNo, name, pw, prof = {}) {
      const e = D.employees[L.empNoAlts(empNo).find((k) => D.employees[k])];
      if (!e) throw L.err('この社員番号は登録されていません。管理者に確認してください');
      if (!e.pending) throw L.err('この社員番号は既にパスワード登録済みです。忘れた場合は管理者に「パスワード再登録」を頼んでください');
      const k = (s) => L.nameKey(s);
      if (k(e.name) !== k(name) && !(e.alias && k(e.alias) === k(name))) throw L.err('社員番号と氏名が登録内容と一致しません（会社に登録している名前で入れてください）');
      D.pw[e.emp_no] = h(pw); e.pending = false; if (prof.site_id) Object.assign(e, { dept_id: prof.dept_id || null, site_id: prof.site_id, needs_profile: false }); save();
      return this.login(e.emp_no, pw);
    },
    async createEmployees(list) { let n = 0; const now = L.jst().datetime; for (const x of list) { if (D.employees[x.emp_no]) continue; D.employees[x.emp_no] = { emp_no: x.emp_no, name: x.name, role: x.role, dept_id: x.dept_id || null, site_id: '1', needs_profile: true, active: true, pending: true, must_change: false, created_at: now, updated_at: now }; n++; } save(); return { added: n, skipped: list.length - n }; },
    async setDepts(list) { list.forEach((x) => { if (D.employees[x.id]) D.employees[x.id].dept_id = x.dept_id || null; }); save(); },
    async deleteEmployee(e) { delete D.employees[e.id]; delete D.pw[e.id]; save(); },
    async allOrders() { return list('orders'); },
    async saveMyProfile(data) { Object.assign(D.employees[me.emp], { dept_id: data.dept_id || null, site_id: data.site_id, needs_profile: false }); Object.assign(me, data, { needs_profile: false }); save(); },
    async changePassword(cur, next) {
      if (D.pw[me.emp] !== h(cur)) throw L.err('現在のパスワードが正しくありません');
      D.pw[me.emp] = h(next); D.employees[me.emp].must_change = false; me.must_change = false; save();
    },
    async setup() {},
    async master() {
      const sort = (a, b) => (a.sort || 0) - (b.sort || 0) || Number(a.id) - Number(b.id);
      return { sites: list('sites').sort(sort), depts: list('depts').sort(sort), types: list('types').sort(sort).map((t) => ({ ...t, price: D.config.prices[t.id] ?? 0 })), settings: clone(D.config.settings) };
    },
    async deleteMaster(col, id) { delete D[col][id]; save(); },
    async saveMaster(col, id, data) { D[col][id] = { ...(D[col][id] || {}), ...clone(data) }; save(); },
    async saveSettings(data) { Object.assign(D.config.settings, data); save(); },
    async setPrice(id, price) { D.config.prices[id] = price; save(); },
    async calendar(from, to) { return Object.fromEntries(Object.entries(clone(D.calendar)).filter(([k]) => k >= from && k <= to)); },
    async setCalendarDays(list) { list.forEach((d) => { D.calendar[d.date] = { date: d.date, day_type: d.day_type, orderable: d.orderable, note: d.note || '' }; }); save(); },
    async setCalendarDay(date, data) { if (data) D.calendar[date] = { date, ...data }; else delete D.calendar[date]; save(); },
    async createOrder(id, data) { if (D.orders[id]) throw L.err('既に注文済みです'); D.orders[id] = clone(data); save(); },
    async updateOrder(id, patch) { D.orders[id] = { ...D.orders[id], ...clone(patch) }; save(); },
    async ordersOfEmp(emp, months) { return list('orders').filter((o) => o.emp === emp && (!months || months.includes(o.date.slice(0, 7)))); },
    watchOrdersOfEmp(emp, cb, months) { const w = () => cb(list('orders').filter((o) => o.emp === emp && (!months || months.includes(o.date.slice(0, 7))))); watchers.push(w); w(); return () => watchers.splice(watchers.indexOf(w), 1); },
    async fixOrderMonths() { return 0; },
    async fixNameKeys() { return 0; },
    async ordersRange(from, to) { return list('orders').filter((o) => o.date >= from && o.date <= to); },
    watchOrdersByDate(date, cb) { const w = () => cb(list('orders').filter((o) => o.date === date)); watchers.push(w); w(); return () => watchers.splice(watchers.indexOf(w), 1); },
    async employees() { return list('employees'); },
    async createEmployee(data, password) {
      if (D.employees[data.emp_no]) throw L.err(`社員番号 ${data.emp_no} は既に登録されています`);
      const now = L.jst().datetime; D.employees[data.emp_no] = { ...clone(data), active: true, pending: true, must_change: false, created_at: now, updated_at: now }; delete D.pw[data.emp_no]; save();
    },
    async updateEmployee(emp, data) { D.employees[emp] = { ...D.employees[emp], ...clone(data), updated_at: L.jst().datetime }; save(); },
    async resetPassword(e) { delete D.pw[e.id]; D.employees[e.id].pending = true; save(); },
    async menus() { return list('menus'); },
    async cleanupMenus(keepDays = 14) { const limit = L.addDays(L.jst().date, -keepDays); const old = list('menus').filter((m) => m.date_to && m.date_to < limit); for (const m of old) await this.deleteMenu(m); return old.length; },
    async calendarLastDate() { const k = Object.keys(D.calendar).sort(); return k.length ? k[k.length - 1] : null; },
    async uploadMenu(meta, blob) {
      const id = String(Date.now());
      const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
      D.files[id] = b64; D.menus[id] = { ...meta, mime: blob.type, size: blob.size, chunks: 1, created_at: L.jst().datetime, by: me.name }; save();
    },
    async deleteMenu(m) { delete D.files[m.id]; delete D.menus[m.id]; save(); },
    async menuBlob(m) { const bin = atob(D.files[m.id] || ''); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: m.mime }); },
  };
})();
