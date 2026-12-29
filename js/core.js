/* お弁当発注・管理（軽量版） 共通処理 */
'use strict';
const App = {
  me: null, M: null, pages: {}, cleanups: [], _h: '/home',

  // ---------- helpers ----------
  esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  yen(n) { return (Number(n) || 0).toLocaleString('ja-JP') + '円'; },
  wd(date) { return '日月火水木金土'[new Date(date + 'T00:00:00').getDay()]; },
  md(date) { const [, m, d] = date.split('-'); return `${Number(m)}/${Number(d)}（${App.wd(date)}）`; },
  ymLabel(ym) { const [y, m] = ym.split('-'); return `${y}年${Number(m)}月`; },
  addMonth(ym, n) { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, '0')}`; },
  $(sel, root = document) { return root.querySelector(sel); },
  $$(sel, root = document) { return [...root.querySelectorAll(sel)]; },
  toast(msg, err) {
    const d = document.createElement('div'); d.textContent = msg; if (err) d.className = err === 'info' ? 'info' : 'err'; // info＝お知らせ（灰色）
    App.$('#toast').appendChild(d); setTimeout(() => d.remove(), err === true ? 5000 : 2600);
  },
  async run(fn, okMsg) {
    try { const r = await fn(); if (okMsg) App.toast(okMsg); return r; }
    catch (e) { App.toast(e.message, true); throw e; }
  },
  site(id) { return (App.M.sites.find((s) => s.id === String(id)) || {}).name || ''; },
  type(id) { return App.M.types.find((t) => t.id === String(id)) || { name: '' }; },
  dept(id) { return (App.M.depts.find((s) => s.id === String(id)) || {}).name || ''; },

  // ---------- 種類ごとの色（ご飯付き=緑、おかずのみ=オレンジ、大盛り=紫） ----------
  TYPE_COLORS: [
    { c: '#1a7f56', l: '#e1f4ea', d: '#145c3f' }, { c: '#ba5600', l: '#fdeedb', d: '#8a4600' }, { c: '#7c4ddb', l: '#efe8fc', d: '#4b2a94' },
    { c: '#0b7fa8', l: '#e0f2f9', d: '#06506a' }, { c: '#c2417a', l: '#fbe6ef', d: '#7d2149' }, { c: '#6b7d1d', l: '#eff3dc', d: '#46520f' },
  ],
  typeColor(id) {
    const types = (App.M && App.M.types) || [];
    const t = types.find((x) => x.id === String(id));
    const fixed = { rice: 0, okazu: 1, oomori: 2 };
    const i = t && fixed[t.code] !== undefined ? fixed[t.code] : Math.max(0, types.findIndex((x) => x.id === String(id)));
    return App.TYPE_COLORS[i % App.TYPE_COLORS.length];
  },
  tcStyle(id) { const c = App.typeColor(id); return `--tc:${c.c};--tcl:${c.l};--tcd:${c.d}`; },
  orderChip(o) {
    if (!o) return '<span class="chip none">未注文</span>';
    if (o.status === 'cancelled') return '<span class="chip cancel">✕ キャンセル済み</span>';
    if (o.pickup_at) return '<span class="chip pick">✔ 受け取り済み</span>';
    return '<span class="chip ok">● 注文済み</span>';
  },

  // ---------- modal ----------
  modal(title, html, { wide = false, onOpen } = {}) {
    return new Promise((resolve) => {
      // ボタンの連打で同じ画面が何枚も開かないように（同じ見出しの画面が開いていれば2枚目は出さない）
      if ([...document.querySelectorAll('.modal-bg')].some((m) => m.dataset.t === String(title))) return resolve(null);
      const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.dataset.t = String(title);
      bg.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="mh"><h2>${title}</h2><button class="x" aria-label="閉じる">×</button></div><div class="mb">${html}</div></div>`;
      document.body.appendChild(bg);
      const close = (v) => { bg.remove(); resolve(v); };
      bg.querySelector('.x').onclick = () => close(null);
      bg.addEventListener('click', (e) => { if (e.target === bg) close(null); });
      if (onOpen) onOpen(bg.querySelector('.modal'), close);
    });
  },
  confirm(title, html, okLabel = 'OK', danger = false) {
    return App.modal(title, `<div>${html}</div><div class="mf"><button class="btn" data-a="no">戻る</button><button class="btn ${danger ? 'danger' : 'pri'}" data-a="ok">${okLabel}</button></div>`, {
      onOpen: (m, close) => { m.querySelector('[data-a=no]').onclick = () => close(false); m.querySelector('[data-a=ok]').onclick = () => close(true); },
    });
  },
  alertBox(title, html) {
    return App.modal(title, `<div>${html}</div><div class="mf"><button class="btn pri" data-a="ok">OK</button></div>`, { onOpen: (m, close) => { m.querySelector('[data-a=ok]').onclick = () => close(true); } });
  },
  prompt(title, label, { placeholder = '', required = false, okLabel = 'OK', danger = false, value = '' } = {}) {
    return App.modal(title, `<div class="field"><label class="f">${label}</label><textarea class="input" placeholder="${App.esc(placeholder)}">${App.esc(value || '')}</textarea></div>
      <div class="mf"><button class="btn" data-a="no">戻る</button><button class="btn ${danger ? 'danger' : 'pri'}" data-a="ok">${okLabel}</button></div>`, {
      onOpen: (m, close) => {
        const ta = m.querySelector('textarea');
        m.querySelector('[data-a=no]').onclick = () => close(null);
        m.querySelector('[data-a=ok]').onclick = () => { if (required && !ta.value.trim()) { App.toast('入力してください', true); return; } close(ta.value.trim()); };
      },
    });
  },
  zoomImage(src) {
    const z = document.createElement('div'); z.className = 'zoomer';
    z.innerHTML = `<div class="zc"><button data-z="-">－</button><button data-z="+">＋</button><button data-z="x">×</button></div><img src="${src}" alt="メニュー">`;
    document.body.appendChild(z);
    const img = z.querySelector('img'); let s = 1;
    const apply = () => { img.style.width = (img.naturalWidth * s) + 'px'; };
    const fit = () => { s = Math.min(1, window.innerWidth / (img.naturalWidth || window.innerWidth)); apply(); };
    img.onload = fit; if (img.complete) fit();
    z.querySelector('.zc').onclick = (e) => { const a = e.target.dataset.z; if (a === 'x') z.remove(); if (a === '+') { s *= 1.4; apply(); } if (a === '-') { s /= 1.4; apply(); } };
  },

  // ---------- ファイル保存・印刷（デモでは差し替え） ----------
  async download(blob, filename) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  printHtml(html) {
    const w = window.open('', '_blank');
    if (!w) return App.toast('ポップアップがブロックされました', true);
    w.document.write(html); w.document.close();
  },

  // ---------- 画面遷移 ----------
  // 線のアイコン（絵文字は機種で絵が変わるので、メニューはこれに揃える）
  ICONS: { home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>', bento: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 12h18M12 12v7"/>', menu: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>', chart: '<path d="M3 21h18M6 17v-6M11 17V5M16 17v-9M21 17v-3"/>', people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c2 .7 3.5 2.3 3.5 5.2"/>', file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h6"/>', calc: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 12h1M12 12h1M16 12h0M8 16h1M12 16h1M16 16h0"/>', idcard: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16.2c.6-1.5 1.8-2.3 3.2-2.3s2.6.8 3.2 2.3M15 10h3M15 13.5h3"/>', building: '<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4"/>', calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-10 9"/>', sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>', key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/>', bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>', pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>', logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>' },
  icon(n) { return `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${App.ICONS[n] || ''}</svg>`; },
  NAV: [['/home', 'home', 'ホーム'], ['/order', 'bento', 'お弁当注文'], ['/menu', 'menu', 'メニュー表'], ['/history', 'clock', '注文履歴'], ['/pickup', 'check', '受け取り確認'], ['/mypage', 'user', 'マイページ']],
  BOTTOM: [['/home', 'home', 'ホーム'], ['/order', 'bento', '注文'], ['/menu', 'menu', 'メニュー表'], ['/mypage', 'user', 'マイページ']],
  ADMIN_NAV: [['/admin', 'chart', 'ダッシュボード'], ['/admin/daily', 'people', '日別注文者一覧'], ['/admin/sheet', 'file', '発注書'], ['/admin/monthly', 'calc', '月別集計（給与）'],
    ['/admin/employees', 'idcard', '従業員'], ['/admin/depts', 'building', '部署・届け先'], ['/admin/calendar', 'calendar', '会社カレンダー'], ['/admin/menus', 'image', 'メニュー表登録'], ['/admin/settings', 'sliders', '設定']],
  route() { const [p, q] = App._h.split('?'); return { path: p, query: Object.fromEntries(new URLSearchParams(q || '')) }; },
  go(p) { App._h = p; if (Store.mode === 'firebase' && location.hash !== '#' + p) history.pushState(null, '', '#' + p); App.render(); },

  VERSION: '12/30 8:30',
  // 開くのにどこで何秒かかったか（☰メニューの一番下に出す。遅い原因を探すため）
  pushInfo() {
    const st = Store.pushState ? Store.pushState() : 'unsupported';
    const note = '<p class="small muted" style="margin:0 0 10px">12:25ごろと13:30ごろに、押し忘れていたら通知が届きます（日勤の注文だけ）。' + (App.me && App.me.role === 'admin' ? '<br>管理者には、13:30ごろに「まだ押していない人が何人いるか」も届きます。' : '') + '</p>';
    if (st === 'on') return note + '<p style="margin:0 0 10px">✔ この端末はオンになっています</p><button class="btn" id="pushOff2">オフにする</button>';
    if (st === 'off') return note + '<button class="btn pri" id="pushOn2">通知をオンにする</button>';
    if (st === 'denied') return note + '<div class="alert">通知がブロックされています。スマホの設定で、このアプリ（またはブラウザ）の通知を許可してください。</div>';
    if (st === 'ios-browser') return note + '<div class="alert info">iPhoneは、ホーム画面に追加したアプリから開くとオンにできます。</div>';
    return note + '<p class="muted" style="margin:0">この端末・ブラウザでは通知を使えません。</p>';
  },
  diag() { const d = document.getElementById('diag'); if (d) d.innerHTML = `版 ${App.VERSION}<br>${(window.__T ? __T.m : []).map(([k, ms]) => `${k} ${(ms / 1000).toFixed(1)}秒`).join('<br>')}`; },
  async start() {
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#/"]'); if (!a) return;
      e.preventDefault(); App.go(a.getAttribute('href').slice(1));
    });
    window.addEventListener('popstate', () => { App._h = location.hash.slice(1) || '/home'; App.render(); });
    App.netWatch();
    if (location.hash.startsWith('#/')) App._h = location.hash.slice(1);
    try { await Store.init(); window.__mark && __mark('準備'); }
    catch (e) { document.getElementById('app').innerHTML = `<div class="login"><div class="alert err">${App.esc(e.message)}</div></div>`; return; }
    // アプリを閉じたら次は必ずパスワード。開いたままでも、5分以上ほかのアプリにいた時・30分操作がなかった時はログアウト
    const LOCK = 30 * 60 * 1000; const AWAY = 5 * 60 * 1000; const KEY = 'bento_last'; let hiddenAt = 0;
    const last = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch (_) { return 0; } };
    let lastSave = 0;
    const touch = (force) => { const n = Date.now(); if (!force && n - lastSave < 20000) return; lastSave = n; try { localStorage.setItem(KEY, String(n)); } catch (_) {} };
    const expired = () => last() && Date.now() - last() > LOCK;
    const lock = (msg) => { App.lockMsg = msg || 'しばらく使われていなかったため、ログアウトしました。もう一度ログインしてください。'; Store.logout(); };
    ['pointerdown', 'keydown', 'scroll'].forEach((ev) => window.addEventListener(ev, () => { if (App.me) touch(); }, { passive: true }));
    document.addEventListener('visibilitychange', () => { if (!App.me) return; if (document.hidden) { hiddenAt = Date.now(); touch(true); } else if (expired() || (hiddenAt && Date.now() - hiddenAt > AWAY)) lock(); hiddenAt = document.hidden ? hiddenAt : 0; });
    setInterval(() => { if (App.me && expired()) lock(); }, 60000);
    Store.onUser(async (me, err) => {
      if (me && !App._fresh && expired()) { App.me = null; lock(); return; }
      App._fresh = false; if (me) touch(true);
      App.me = me;
      window.__mark && __mark(me ? 'ログイン確認' : 'ログイン画面');
      if (!me) {
        err = err || App.lockMsg; App.lockMsg = null;
        // 初期設定が済んでいるかは、1度確かめたらこの端末では聞き直さない（毎回の問い合わせで開くのが遅くなるため）
        let done = false; try { done = localStorage.getItem('bento_setup_done') === '1'; } catch (_) {}
        if (!done && Store.mode === 'firebase') { const need = await Store.needsSetup().catch(() => false); if (need) return App.renderSetup(); try { localStorage.setItem('bento_setup_done', '1'); } catch (_) {} }
        else if (!done && await Store.needsSetup().catch(() => false)) return App.renderSetup();
        return App.renderLogin(err);
      }
      App.M = await Store.master();
      App.render();
    });
  },

  layout() {
    const u = App.me; const admin = u.role === 'admin'; const { path } = App.route();
    const link = ([p, ic, label]) => `<a href="#${p}" class="${path === p ? 'on' : ''}"><span class="ic">${App.icon(ic)}</span><span>${label}</span></a>`;
    const oldSide = document.querySelector('#app .side'); if (oldSide) App._sideTop = oldSide.scrollTop; // 左メニューのスクロール位置を覚えておく
    document.getElementById('app').innerHTML = `
      ${Store.mode === 'demo' ? '<div class="testbar">🧪 テストモード（本番に影響なし）<a href="./">やめる</a></div>' : ''}
      <header class="topbar"><div class="brand"><img src="icon-192.png" alt="" class="bi">お弁当発注</div>
        <span class="tdate">${(() => { const d = L.jst().date; return `${Number(d.slice(5, 7))}月${Number(d.slice(8))}日（${'日月火水木金土'[new Date(d + 'T00:00:00').getDay()]}）`; })()}</span>
        <span class="who">${App.esc(u.name)}${admin ? '<span class="adm">管理者</span>' : ''}</span>
        <button class="iconbtn menubtn" onclick="document.body.classList.toggle('navopen');App.diag()" title="メニュー" aria-label="メニュー"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
      </header>
      <div class="shell">
        <nav class="side">${App.NAV.map(link).join('')}${admin ? `<div class="sec">管理メニュー</div>${App.ADMIN_NAV.map(link).join('')}` : u.menu_editor ? `<div class="sec">担当</div>${link(['/admin/menus', 'image', 'メニュー表登録'])}` : ''}
          <div class="sec">アカウント</div>${Store.mode === 'demo' ? `<a href="./"><span class="ic">${App.icon('logout')}</span>テストモードをやめる</a>` : ''}<a href="#/password"><span class="ic">${App.icon('key')}</span>パスワード変更</a><a href="#" onclick="App.logout();return false"><span class="ic">${App.icon('logout')}</span>ログアウト</a><div class="small muted" id="diag" style="padding:10px 14px;line-height:1.5"></div></nav>
        <main id="main"></main>
      </div>
      <nav class="bottomnav">${App.BOTTOM.map(([p, ic, l]) => `<a href="#${p}" class="${(({ '/history': '/mypage', '/profile': '/mypage', '/password': '/mypage', '/pickup': '/home' })[path] || path) === p ? 'on' : ''}"><span class="ic">${App.icon(ic)}</span>${l.replace('お弁当', '').replace('受け取り確認', '受け取り')}</a>`).join('')}</nav>`;
    const side = document.querySelector('#app .side'); if (side && App._sideTop) side.scrollTop = App._sideTop; // 選んだあとも同じ位置のまま
  },
  async render() {
    App.cleanups.forEach((f) => { try { f(); } catch (_) {} }); App.cleanups = [];
    document.body.classList.remove('navopen'); document.querySelectorAll('.modal-bg').forEach((m) => m.remove());
    if (!App.me) return App.renderLogin();
    const { path, query } = App.route();
    if (App.me.must_change && path !== '/password') { App._h = '/password'; return App.render(); }
    if (App.me.needs_profile && path !== '/profile') { App._h = '/profile'; return App.render(); }
    App.layout();
    const main = App.$('#main');
    let page = App.pages[path];
    if (path.startsWith('/admin') && App.me.role !== 'admin' && !(path === '/admin/menus' && App.me.menu_editor)) { App._h = '/home'; return App.render(); } // 管理者以外はホームへ（メニュー担当はメニュー表登録だけ開ける）
    if (!page) { main.innerHTML = '<div class="card">ページが見つかりません。<a href="#/home">ホームへ</a></div>'; return; }
    // 読み込み中は灰色の仮の形を出す（文字は読み上げ・電波チェック用に残す）
    main.innerHTML = '<div class="skel"><span class="sr">読み込み中…</span><i class="sk h"></i><i class="sk card"></i><i class="sk line"></i><i class="sk line s"></i><i class="sk card2"></i></div>';
    window.scrollTo(0, 0);
    const rt = App._rt = (App._rt || 0) + 1; setTimeout(() => { if (App._rt === rt) App.slowCheck(); }, 8000);
    try { await page(main, query); } catch (e) { console.error(e); main.innerHTML = `<div class="alert err">${App.esc(e.message)}</div>`; }
  },
  watch(unsub) { App.cleanups.push(unsub); },
  // 電波が弱くて「読み込み中…」が長く続く時に、知らせと「もう一度読み込む」ボタンを出す
  slowCheck() {
    const main = App.$('#main'); if (!main || !App.me || main.querySelector('#slowNote')) return;
    if (!/読み込み中/.test(main.innerText || '')) return;
    const d = document.createElement('div'); d.id = 'slowNote'; d.className = 'alert';
    d.innerHTML = '📶 電波が弱いようです。電波の良い場所で、もう一度読み込んでください。 <button class="btn sm" id="slowRetry" style="margin-left:6px">もう一度読み込む</button>';
    main.prepend(d); App.$('#slowRetry').onclick = () => App.render();
  },
  // 電波が切れたら画面の上に知らせを出し、つながったら消す（読み込みが止まっていた画面は読み直す）
  netWatch() {
    const show = (off) => {
      let b = document.getElementById('netBanner');
      if (off) {
        if (!b) { b = document.createElement('div'); b.id = 'netBanner'; b.setAttribute('role', 'status'); b.textContent = '📶 電波がありません。つながったら自動で読み込みます'; document.body.appendChild(b); }
      } else if (b) {
        b.remove(); const main = App.$('#main');
        if (App.me && main && /読み込み中/.test(main.innerText || '')) App.render();
      }
    };
    window.addEventListener('offline', () => show(true)); window.addEventListener('online', () => show(false));
    if (navigator.onLine === false) show(true);
  },

  renderLogin(msg) {
    document.getElementById('app').innerHTML = `
      <div class="login"><div class="logo"><img src="icon-192.png" alt="" class="mk"><h1>お弁当発注</h1><p class="muted small">社員番号と個人パスワードでログインしてください</p></div>
      <form class="card" id="loginForm" autocomplete="on">
        <div class="field"><label class="f" for="le">社員番号</label><input class="input" id="le" name="username" autocomplete="username" inputmode="numeric" placeholder="例：0123" required></div>
        <div class="field"><label class="f" for="lp">パスワード</label><input class="input" id="lp" type="password" autocomplete="current-password" required></div>
        <div id="lerr" class="alert err ${msg ? '' : 'hidden'}">${App.esc(msg || '')}</div>
        <button class="btn pri big" type="submit" style="margin-top:6px">ログイン</button>
        <p class="small muted center" style="margin:12px 0 0">パスワードを忘れた場合は管理者へ連絡してください</p>
      </form>
      ${Store.mode === 'demo' ? `<div class="card center test"><b>🧪 テストモード</b><p class="small" style="margin:4px 0 10px">この端末の中だけで動きます。本番の注文やデータには影響しません。</p>
        <div class="row" style="justify-content:center"><button class="btn pri" id="tA" type="button">管理者で試す</button><button class="btn pri" id="tU" type="button">一般の人で試す</button></div>
        <div class="row" style="justify-content:center;margin-top:8px"><button class="btn sm" id="tR" type="button">テストデータを最初に戻す</button><button class="btn sm" id="tX" type="button">テストをやめる</button></div>
        <p class="small" style="margin:10px 0 0">自分の社員番号でログインするには「テストをやめる」を押してください。</p></div>` : ''}
      <div class="card center"><b>はじめての方・パスワード再登録の方</b><p class="small muted" style="margin:4px 0 10px">自分でパスワードを決めて登録します</p>
        <button class="btn big" id="toReg" type="button">はじめての方はこちら</button></div></div>`;
    App.$('#toReg').onclick = () => App.renderRegister();
    if (Store.mode === 'demo') {
      // テストモードでは本番のアカウントは使えないので、普通のログイン欄は隠す
      App.$('#loginForm').style.display = 'none'; App.$('#toReg').closest('.card').style.display = 'none';
      const go = (no, pw) => { App._fresh = true; Store.login(no, pw).catch((e) => App.toast(e.message, true)); };
      App.$('#tA').onclick = () => go('A0001', 'admin1234'); App.$('#tU').onclick = () => go('E0001', 'user1234');
      App.$('#tR').onclick = () => { Store.reset(); location.reload(); };
      App.$('#tX').onclick = () => { location.href = location.pathname; };
    } // テストモードの入口は画面に出さない（動作確認用に ?test を付けた時だけ使える）
    App.$('#loginForm').onsubmit = async (e) => {
      e.preventDefault();
      const err = App.$('#lerr'); err.classList.add('hidden');
      App._fresh = true;
      try { await Store.login(App.$('#le').value, App.$('#lp').value); }
      catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    };
  },
  renderRegister() {
    document.getElementById('app').innerHTML = `
      <div class="login"><div class="logo"><img src="icon-192.png" alt="" class="mk"><h1>パスワード登録</h1><p class="muted small">社員番号と氏名を入れて、自分のパスワードを決めてください</p></div>
      <form class="card" id="rf" autocomplete="on">
        <div class="field"><label class="f" for="re">社員番号</label><input class="input" id="re" name="username" autocomplete="username" inputmode="latin" required></div>
        <div class="field"><label class="f" for="rn">氏名（会社に登録している名前）</label><input class="input" id="rn" autocomplete="name" placeholder="例：山田 太郎" required></div>
        <p class="small muted" style="margin:-6px 0 12px">会社に登録している書き方で（外国籍の方はカタカナ）。スペースや全角・半角の違いは大丈夫です。</p>
        <div class="field"><label class="f" for="rd">部署</label><select class="input" id="rd" required><option value="">読み込み中…</option></select></div>
        <div class="field"><label class="f" for="rs">いつもの届け先（お弁当を受け取る場所）</label><select class="input" id="rs" required><option value="">読み込み中…</option></select></div>
        <div class="field"><label class="f" for="r1">パスワード（4文字以上・数字4桁でもOK）</label><input class="input" id="r1" type="password" autocomplete="new-password" minlength="4" required></div>
        <div class="field"><label class="f" for="r2">パスワード（確認のためもう一度）</label><input class="input" id="r2" type="password" autocomplete="new-password" required></div>
        <div id="rerr" class="alert err hidden"></div>
        <button class="btn pri big" type="submit">登録してはじめる</button>
        <p class="small muted" style="margin:12px 0 0">誕生日や「1234」など、他の人に当てられやすい番号は避けてください。</p>
      </form>
      <p class="center"><a href="#" id="back">← ログイン画面に戻る</a></p></div>`;
    App.$('#back').onclick = (e) => { e.preventDefault(); App.renderLogin(); };
    Store.publicLists().then(({ sites, depts }) => {
      const o = (l) => '<option value="">選んでください</option>' + l.map((x) => `<option value="${App.esc(x.id)}">${App.esc(x.name)}</option>`).join('');
      if (App.$('#rd')) { App.$('#rd').innerHTML = o(depts); App.$('#rs').innerHTML = o(sites); }
    }).catch(() => { if (App.$('#rd')) { App.$('#rd').closest('.field').remove(); App.$('#rs').closest('.field').remove(); } }); // 読めない時はログイン後に選ぶ
    App.$('#rf').onsubmit = async (e) => {
      e.preventDefault();
      const err = App.$('#rerr'); err.classList.add('hidden');
      const show = (m) => { err.textContent = m; err.classList.remove('hidden'); };
      const p1 = App.$('#r1').value;
      if (p1.length < 4) return show('パスワードは4文字以上にしてください');
      if (p1 !== App.$('#r2').value) return show('確認用のパスワードが一致しません');
      const btn = e.submitter || App.$('#rf button[type=submit]'); btn.disabled = true;
      App._fresh = true;
      const rd = App.$('#rd'); const rs = App.$('#rs');
      if (rs && (!rs.value || !rd.value)) { btn.disabled = false; return show('部署と届け先を選んでください'); }
      try { await Store.register(App.$('#re').value, App.$('#rn').value, p1, rs ? { dept_id: rd.value, site_id: rs.value } : {}); }
      catch (ex) { show(ex.message); btn.disabled = false; }
    };
  },
  renderSetup() {
    document.getElementById('app').innerHTML = `
      <div class="login"><div class="logo"><img src="icon-192.png" alt="" class="mk"><h1>はじめの設定</h1><p class="muted small">最初の管理者アカウントを作ります（この画面は1回だけ表示されます）</p></div>
      <form class="card" id="sf">
        <div class="field"><label class="f">会社名（発注書に記載）</label><input class="input" id="sc"></div>
        <div class="field"><label class="f">あなたの社員番号</label><input class="input" id="se" required></div>
        <div class="field"><label class="f">氏名</label><input class="input" id="sn" required placeholder="例：吉井 蓮"></div>
        <div class="field"><label class="f">パスワード（4文字以上）</label><input class="input" id="sp" type="password" minlength="4" required></div>
        <button class="btn pri big">管理者を作成して始める</button></form></div>`;
    App.$('#sf').onsubmit = async (e) => {
      e.preventDefault();
      await App.run(() => Store.setup({ company: App.$('#sc').value.trim(), emp_no: App.$('#se').value.trim(), name: App.$('#sn').value.trim().replace(/　/g, ' '), password: App.$('#sp').value }), '作成しました');
      location.reload();
    };
  },
  async logout() { // 自分で押した時だけ確認する（しばらく使わず自動でログアウトする時は Store.logout を直接呼ぶので出ない）
    const on = Store.pushState && Store.pushState() === 'on';
    const ok = await App.confirm('ログアウト', on
      ? '<p style="margin:0 0 10px">ログアウトすると、この端末の<b>受け取り忘れの通知もオフ</b>になります。もう一度受け取るには、次にログインした時に通知をオンにしてください。</p><p class="small muted" style="margin:0">アプリを使い終わっただけなら、ログアウトせずに閉じて大丈夫です（通知はオンのままです）。</p>'
      : '<p style="margin:0">ログアウトします。次に使う時は、社員番号とパスワードでログインしてください。</p>', 'ログアウトする', true);
    if (!ok) return;
    document.body.classList.remove('navopen');
    await Store.logout(true); App._h = '/home';
  },
};
