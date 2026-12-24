/* 従業員向け画面 */
'use strict';
(() => {
  const { esc, yen, md, $, $$ } = App;
  const P = App.pages;
  const SHORT = { rice: 'ご飯', okazu: 'おかず', oomori: '大盛' };
  const short = (id) => { const t = App.type(id); return SHORT[t.code] || (t.name || '').slice(0, 3); };
  const dl = () => App.M.settings.deadline_min;

  // ================= メニュー表示（共通） =================
  async function menusFor(date) { return (await Store.menus()).filter((m) => m.date_from <= date && m.date_to >= date).sort((a, b) => (a.date_to < b.date_to ? -1 : 1)); }
  async function menuHtml(date, root) {
    const list = await menusFor(date);
    if (!list.length) return `<div class="empty"><span class="ic">${App.icon('menu')}</span><b>この日のメニューはまだです</b></div>`;
    return list.map((m) => `<div class="menuview" data-mid="${esc(m.id)}"><div class="row between" style="margin:8px 0"><b>${esc(m.title || m.name)}</b><span class="small muted">${m.date_from === m.date_to ? md(m.date_from) : `${md(m.date_from)}〜${md(m.date_to)}`}</span></div><div class="mbody muted small">読み込み中…</div></div>`).join('<hr style="border:0;border-top:1px solid var(--line);margin:16px 0">');
  }
  // メニューのファイル本体を読み込んで表示（画像はタップで拡大、PDFは別画面で拡大）
  async function fillMenus(root) {
    const all = await Store.menus();
    await Promise.all($$('[data-mid]', root).map(async (box) => {
      const m = all.find((x) => x.id === box.dataset.mid); if (!m) return;
      const blob = await Store.menuBlob(m); const url = URL.createObjectURL(blob);
      const body = $('.mbody', box);
      if (/^image\//.test(m.mime)) { body.className = 'mbody'; body.innerHTML = `<img src="${url}" alt="メニュー"><p class="small muted center">画像をタップすると拡大できます</p>`; $('img', body).onclick = () => App.zoomImage(url); }
      else if (m.mime === 'application/pdf') { body.className = 'mbody'; body.innerHTML = `<iframe src="${url}" style="width:100%;height:65vh;border:1px solid var(--line);border-radius:8px" title="メニューPDF"></iframe><button class="btn block" style="margin-top:8px">🔍 PDFを保存して大きく見る</button>`; $('button', body).onclick = () => App.download(blob, m.name || 'menu.pdf'); }
    }));
  }
  App.showMenuModal = async (date) => {
    App.modal(`${md(date)} のメニュー`, await menuHtml(date), { wide: true, onOpen: (m) => fillMenus(m) });
  };

  // ================= ホーム =================
  P['/home'] = async (el) => {
    const now = L.jst();
    const cal = await Store.calendar(now.date, L.addDays(now.date, 20));
    const today = L.dayInfo(now.date, cal);
    let next = null; for (let i = 1; i <= 20; i++) { const d = L.addDays(now.date, i); if (L.dayInfo(d, cal).orderable) { next = d; break; } }
    // 管理者はホームの一番上に「業者に伝える数」と「注文した人・受け取り」を表示（日付を切り替えられる）
    const isAdmin = App.me.role === 'admin';
    let calWarn = ''; let aDate = now.date; let phoneOrders = null; let aUnsub = null; let em = new Map(); let emP = null; const openSites = new Set();
    const drawPhone = () => {
      const b = $('#phoneBox', el); if (!b || !App.phoneCard) return;
      if (phoneOrders && window.__mark) __mark('注文した人の一覧');
      const btn = (d, label) => `<button data-ad="${d}" class="${aDate === d ? 'on' : ''}">${label}<br><small>${md(d)}</small></button>`;
      const head = `<div class="card adbar"><div class="seg block2">${btn(now.date, '今日')}${next ? btn(next, '次の出勤日') : ''}</div>
        <div class="row" style="margin-top:8px;justify-content:center"><button class="btn sm" data-mv="-1">‹ 前の日</button><b style="min-width:110px;text-align:center">${md(aDate)}</b><button class="btn sm" data-mv="1">次の日 ›</button></div></div>`;
      if (!phoneOrders) { b.innerHTML = head + '<p class="muted">読み込み中…</p>'; }
      else {
        const act = phoneOrders.filter((o) => o.status === 'active');
        const isToday = aDate <= now.date; /* 今日と過去の日は受け取りの印を出す（先の日は出さない） */ const picked = act.filter((o) => o.pickup_at).length;
        const sorted = (list) => list.slice().sort((x, y) => (x.pickup_at ? 1 : 0) - (y.pickup_at ? 1 : 0) || String(x.type_id).localeCompare(String(y.type_id)) || String(x.emp).localeCompare(String(y.emp)));
        const row = (o) => { const c = App.typeColor(o.type_id); return `<div class="it"><span class="tdot" style="background:${c.c}"></span><b class="grow one">${esc(App.personOf(em, o).name)}${L.shiftOf(o) === 'night' ? ' <span class="chip night">夜勤</span>' : ''}</b><span class="small" style="color:${c.d}">${esc(App.type(o.type_id).name)}</span>
          ${isToday ? (o.pickup_at ? `<span class="chip pick">✔ ${esc(o.pickup_at.slice(11, 16))}</span>` : '<span class="chip warn">未受け取り</span>') : ''}</div>`; };
        const people = `<div class="card"><div class="row between"><h2 style="margin:0">👥 注文した人（${act.length}人）</h2><a class="small" href="#/admin/daily?date=${aDate}">一覧・追加 ›</a>
            ${isToday && act.length ? `<span class="chip ${picked === act.length ? 'pick' : 'warn'}">受け取り ${picked}/${act.length}人</span>` : ''}</div>
          ${act.length ? App.M.sites.filter((x) => x.active || act.some((o) => o.site_id === x.id)).map((x) => { const l = act.filter((o) => o.site_id === x.id); const un = l.filter((o) => !o.pickup_at).length; return l.length ? `<details class="site" data-site="${x.id}" ${openSites.has(x.id) ? 'open' : ''}><summary>${esc(x.name)}（${l.length}人${isToday ? `・<span style="color:${un ? 'var(--cancel)' : 'var(--ok)'}">未受け取り ${un}人</span>` : ''}）</summary><div class="list">${sorted(l).map(row).join('')}</div></details>` : ''; }).join('')
            : '<p class="muted">この日の注文はまだありません。</p>'}</div>`;
        b.innerHTML = head + App.phoneCard(phoneOrders, aDate) + people; App.bindCopy(b);
      }
      $$('details.site', b).forEach((d) => d.ontoggle = () => { if (d.open) openSites.add(d.dataset.site); else openSites.delete(d.dataset.site); });
      $$('[data-ad]', b).forEach((x) => x.onclick = () => setADate(x.dataset.ad));
      $$('[data-mv]', b).forEach((x) => x.onclick = () => setADate(L.addDays(aDate, Number(x.dataset.mv))));
    };
    const setADate = (d) => {
      aDate = d; phoneOrders = null; if (aUnsub) aUnsub();
      aUnsub = Store.watchOrdersByDate(aDate, (o) => { if (d === aDate) { phoneOrders = o; drawPhone(); if (App.needEmp(o) && !em.size && !emP) emP = Store.employees().then((l) => { em = new Map(l.map((e) => [e.id, e])); drawPhone(); }).catch(() => {}); } });
      drawPhone();
    };
    if (isAdmin) {
      try { if (!localStorage.getItem('bento_nk_fix3')) Store.fixNameKeys().then(() => localStorage.setItem('bento_nk_fix3', '1')).catch(() => {}); } catch (_) {}
      // 古い注文への「月」の印付けは完了済み。新しい端末で全件を読み直さないよう、自動実行はやめた
      // 1日1回：古いメニュー表を消す
      try { if (localStorage.getItem('bento_menu_clean') !== now.date) Store.cleanupMenus(14).then(() => localStorage.setItem('bento_menu_clean', now.date)).catch(() => {}); } catch (_) {}
      // 会社カレンダーが2か月先まで入っていなければ知らせる
      Store.calendarLastDate().then((last) => {
        if (last && last >= L.addDays(now.date, 60)) return;
        calWarn = `<a class="calwarn" href="#/admin/calendar" title="この先の休み（祝日・会社休日）を入れないと、休みの日にも注文できてしまいます">📅 会社カレンダーが${last ? ` ${md(last)} まで` : 'まだ'}しか入っていません <b>入れる ›</b></a>`;
        const b = $('#calWarn', el); if (b) b.innerHTML = calWarn;
      }).catch(() => {});
      // 今日が休みの日は、最初から次の出勤日を表示
      if (next && !today.orderable) aDate = next;
      App.watch(() => { if (aUnsub) aUnsub(); });
    }
    window.__mark && __mark('カレンダー');
    App.watch(Store.watchOrdersOfEmp(App.me.emp, (orders) => {
      const act = orders.filter((o) => o.status === 'active');
      const t = act.find((o) => o.date === now.date);
      const upcoming = act.filter((o) => o.date > now.date).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, 7);
      let myShift = 'day'; try { myShift = localStorage.getItem('bento_shift') === 'night' ? 'night' : 'day'; } catch (_) {}
      const S0 = App.M.settings; const passed = L.shiftPassed(now.date, now, S0, myShift);
      const sTag = (o) => (L.shiftOf(o) === 'night' ? '<span class="chip night">🌙 夜勤</span>' : '');
      const banners = [];
      let later = ''; try { later = localStorage.getItem('bento_push_later') || ''; } catch (_) {}
      if (Store.pushState && Store.pushState() === 'off' && later <= now.date) banners.push(`<div class="card soft" id="pushCard" style="margin:0"><b class="row" style="gap:6px"><span class="ic">${App.icon('bell')}</span>受け取り忘れを通知で知らせます</b><p class="small muted" style="margin:4px 0 10px">12:25ごろと16:00ごろに、押し忘れていたら通知が届きます。</p><div class="row"><button class="btn sm pri" id="pushOn">通知をオンにする</button><button class="btn sm" id="pushLater">今はしない</button></div></div>`);
      const nextO = next ? act.find((o) => o.date === next) : null;
      const contact = esc(App.M.settings.contact || '事務所');
      const todayBody = t ? `<div class="tname" style="margin:10px 0 2px">${esc(App.type(t.type_id).name)} ${sTag(t)}</div><div class="muted small" style="margin-bottom:10px">届け先：${esc(App.site(t.site_id))}・${yen(t.price)}</div>
          ${t.pickup_at ? `<div class="pkdone sm"><div class="pkbig">✔ ${esc(t.pickup_at.slice(11, 16))} 受け取り済み</div></div><button class="btn sm" id="unpk" style="margin-top:8px">間違えて押した時は取り消す</button>` : `<button class="btn pri big" id="pk"><span class="ic">${App.icon('check')}</span>受け取りました</button>` + (now.time >= '12:00' ? '<p class="pkhint">受け取ったら押してください</p>' : '')}`
        : !today.orderable ? '<p class="muted" style="margin:10px 0 0">今日はお休みです。</p>'
        : passed ? `<p style="margin:10px 0 0">今日の分は注文していません（${L.shiftLabel(myShift)}は${esc(L.dlText(S0, myShift))}で締切）。</p><p class="small muted" style="margin:4px 0 0">どうしても必要な場合は <b>${contact}</b> に連絡してください。</p>`
        : `<p style="margin:10px 0">今日の分はまだ注文していません。締切は 日勤 <b>${esc(L.dlText(S0, 'day'))}</b>・夜勤 <b>${esc(L.dlText(S0, 'night'))}</b> です。</p><a class="btn pri big" href="#/order?quick=today">今日の分を注文する</a>`;
      window.__mark && __mark('ホーム表示');
      el.innerHTML = `<p class="greet">こんにちは、${esc(App.me.name)}さん</p>${isAdmin ? `<div id="phoneBox"></div><div id="calWarn">${calWarn}</div>` : ''}
        <div class="card today-big" style="margin-top:14px;${t ? App.tcStyle(t.type_id) : ''}">
          <div class="row between"><h2 style="margin:0">今日 ${md(now.date)}</h2><span class="chip ${today.orderable ? 'none' : 'hol'}">${esc(today.label)}</span></div>
          ${todayBody}
        </div>
        ${next ? `<div class="card"><h2 style="margin:0 0 10px">次の出勤日 ${md(next)}</h2>
          ${nextO ? `<div class="row"><span class="tdot" style="background:${App.typeColor(nextO.type_id).c};width:16px;height:16px"></span><b style="font-size:1.15rem">${esc(App.type(nextO.type_id).name)}</b>${sTag(nextO)}<span class="muted small">${esc(App.site(nextO.site_id))}・${yen(nextO.price)}</span></div><p class="small muted" style="margin:6px 0 0">変更・キャンセルは「注文」から（${esc(App.M.settings.deadline)}まで）</p>`
            : `<a class="btn pri big" href="#/order?quick=${next}">${md(next)} の分を注文する</a>`}</div>` : ''}
        ${banners.length ? `<div class="stack" style="margin-bottom:14px">${banners.join('')}</div>` : ''}
        <div class="card"><div class="row between"><h2 style="margin:0">今後の注文</h2><a href="#/order" class="small">カレンダーで注文 ›</a></div>
          <div class="list">${upcoming.filter((o) => o.date !== next).length ? upcoming.filter((o) => o.date !== next).map((o) => `<div class="it"><span class="tdot" style="background:${App.typeColor(o.type_id).c}"></span><b class="nowrap">${md(o.date)}</b><span class="grow one">${esc(App.type(o.type_id).name)}${L.shiftOf(o) === 'night' ? '<span class="muted small">・夜勤</span>' : ''}${o.site_id !== App.me.site_id ? `<span class="muted small">・${esc(App.site(o.site_id))}</span>` : ''}</span><span class="nowrap">${yen(o.price)}</span></div>`).join('') : '<p class="muted">ほかの予定はありません</p>'}</div></div>`;
      const po = $('#pushOn', el); if (po) po.onclick = () => App.run(() => Store.pushOn(), '通知をオンにしました').then(() => App.render()).catch(() => {});
      const pl = $('#pushLater', el); if (pl) pl.onclick = () => { try { localStorage.setItem('bento_push_later', L.addDays(now.date, 7)); } catch (_) {} const c = $('#pushCard', el); if (c) c.remove(); };
      const pk = $('#pk', el); if (pk) pk.onclick = () => App.run(() => L.pickup(App.me, t), '受け取りを記録しました');
      const upk = $('#unpk', el); if (upk) upk.onclick = async () => { if (await App.confirm('受け取りの取り消し', '受け取りチェックを取り消します。', '取り消す', true)) App.run(() => L.unpickup(App.me, t), '受け取りを取り消しました').catch(() => {}); };
      if (isAdmin) { if (!aUnsub) setADate(aDate); else drawPhone(); }
    }, L.monthsBetween(now.date, L.addDays(now.date, 21)))); // ホームは今日〜3週間先だけ読む
    setTimeout(() => { if (Store.pushRefresh) Store.pushRefresh().catch(() => {}); }, 4000);
  };

  // ================= お弁当注文（カレンダー） =================
  P['/order'] = async (el, query) => {
    const me = App.me; const M = App.M;
    let last = null; try { last = localStorage.getItem('bento_type'); } catch (_) {}
    const act0 = M.types.filter((t) => t.active);
    let lastShift = 'day'; try { lastShift = localStorage.getItem('bento_shift') === 'night' ? 'night' : 'day'; } catch (_) {}
    const st = { ym: L.jst().ym, site: me.site_id, sel: new Map(), defType: (act0.find((t) => t.id === last) || act0[0]).id, shift: lastShift, orders: [], done: false };
    const S = M.settings;
    if (query.quick && query.quick !== 'today') st.ym = query.quick.slice(0, 7);
    const types = M.types.filter((t) => t.active);
    let cal = {}; let menus = [];

    const load = async () => {
      const { start, end } = L.monthRange(st.ym);
      [cal, menus] = await Promise.all([Store.calendar(start, end), Store.menus()]);
    };
    const daysOf = () => {
      const { start, end } = L.monthRange(st.ym); const now = L.jst(); const out = [];
      for (let d = start; d <= end; d = L.addDays(d, 1)) {
        const di = L.dayInfo(d, cal); const mine = st.orders.filter((o) => o.date === d);
        const ord = mine.find((o) => o.status === 'active') || null;
        out.push({ ...di, deadline_passed: L.shiftPassed(d, now, S, ord ? L.shiftOf(ord) : st.shift), order: ord, cancelled: mine.some((o) => o.status === 'cancelled' && !o.hidden), has_menu: menus.some((m) => m.date_from <= d && m.date_to >= d) });
      }
      return out;
    };
    const typeBtns = (cur) => types.map((t) => `<button data-t="${t.id}" class="${t.id === cur ? 'on' : ''}" style="${App.tcStyle(t.id)}">${esc(t.name)}<small>${yen(t.price)}</small></button>`).join('');

    const render = () => {
      if (st.done) return;
      const days = daysOf(); const today = L.jst().date;
      const first = new Date(days[0].date + 'T00:00:00').getDay();
      const total = [...st.sel.values()].reduce((s, t) => s + App.type(t).price, 0);
      const cls = (d) => ['day', d.date === today ? 'today' : '', d.order ? (d.order.pickup_at ? 'picked' : 'ordered') : st.sel.has(d.date) ? 'sel' : !d.orderable ? 'hol' : d.deadline_passed ? 'past' : '', !d.order && d.cancelled ? 'cxl' : ''].join(' ');
      const sty = (d) => { const id = d.order ? d.order.type_id : st.sel.get(d.date); return id ? `style="${App.tcStyle(id)}"` : ''; };
      // マスの中は短く（記号は右上の小さい印にして、文字がはみ出ないように）
      const stat = (d) => {
        if (d.order) return short(d.order.type_id) + (d.order.pickup_at ? '<i class="mk">✓</i>' : '') + (L.shiftOf(d.order) === 'night' ? '<i class="mk ng">夜</i>' : '');
        if (st.sel.has(d.date)) return short(st.sel.get(d.date)) + '<i class="mk sel">★</i>' + (st.shift === 'night' ? '<i class="mk ng">夜</i>' : '');
        if (!d.orderable) return d.day_type === 'public_holiday' ? '祝' : '休';
        if (d.cancelled) return '取消';
        return d.deadline_passed ? (d.date === L.jst().date && d.orderable ? '締切' : '') : '<span class="plus">＋</span>';
      };
      const step = (n, t) => `<div class="step"><span class="sn">${n}</span>${t}</div>`;
      el.innerHTML = `<h1>お弁当注文</h1>
        <div class="card">
          ${step(1, '勤務を選ぶ')}
          <div class="seg block2 shiftsel" id="shiftSel">${L.SHIFTS.map(([k, l]) => `<button data-s="${k}" class="${st.shift === k ? 'on' : ''} sh-${k}">${k === 'night' ? '🌙 ' : '☀️ '}${l}<br><small>当日 ${esc(L.dlText(S, k))} 締切</small></button>`).join('')}</div>
          ${step(2, 'お弁当を選ぶ')}
          <div class="typesel colored big" id="defType">${typeBtns(st.defType)}</div>
          ${step(3, '注文したい日をタップ')}
          <div class="small muted" style="margin:-4px 0 8px">何日でも選べます。注文済みの日は変更・取消</div>
          <div class="cal-head"><button class="btn sm" id="prev">‹ 前月</button><div class="ym">${App.ymLabel(st.ym)}</div><button class="btn sm" id="next">翌月 ›</button></div>
          <div class="cal">${'日月火水木金土'.split('').map((w, i) => `<div class="wd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('')}${'<div class="day blank"></div>'.repeat(first)}
            ${days.map((d) => `<div class="${cls(d)}" ${sty(d)} data-date="${d.date}" role="button" tabindex="0"><span class="dn">${Number(d.date.slice(8))}</span><span class="st">${stat(d)}</span></div>`).join('')}</div>
          <div class="legend small">${types.map((t) => { const c = App.typeColor(t.id); return `<span class="chip" style="background:${c.l};color:${c.d};border-color:${c.c}">● ${esc(t.name)}</span>`; }).join('')}<span class="chip hol">休・祝 お休み</span><span class="chip none">✓ 受け取り済み</span><span class="chip none">★ 選択中</span></div>
          <div class="row between" style="margin-top:12px"><a class="btn sm" href="#/menu">📋 今週・来週のメニュー</a>
            <label class="small row" style="gap:6px">届け先<select class="input" id="site" style="width:auto;min-height:38px">${M.sites.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id === st.site ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label></div>
          <p class="small muted" style="margin:8px 0 0">当日分の締切：日勤 <b>${esc(L.dlText(S, 'day'))}</b>・夜勤 <b>${esc(L.dlText(S, 'night'))}</b></p>
          ${st.sel.size ? '' : `<div class="hint">${step(4, '下に出る「注文する」を押して確定')}</div>`}
        </div>
        ${st.sel.size ? `<div class="orderbar"><div class="grow" style="min-width:0"><b class="nowrap" style="font-size:1.15rem">${st.sel.size}日分</b><div class="small nowrap">合計 ${yen(total)}</div></div><button class="btn sm" id="clearSel">やめる</button><button class="btn pri" id="goConfirm">④ 注文する</button></div>` : ''}`;
      bind(days);
    };

    const orderDialog = (d) => {
      const o = d.order; const locked = d.deadline_passed; const sh0 = L.shiftOf(o);
      let type = o.type_id; let shift = sh0;
      App.modal(`${md(d.date)} の注文`, `
        <div class="row between"><div><div style="font-size:1.2rem;font-weight:700;color:${App.typeColor(o.type_id).d}">${esc(App.type(o.type_id).name)}</div><div class="muted small">${L.shiftLabel(sh0)}・届け先：${esc(App.site(o.site_id))}・${yen(o.price)}</div></div>${App.orderChip(o)}</div>
        ${locked ? `<div class="alert" style="margin-top:12px">${L.shiftLabel(sh0)}の締切（${esc(L.dlText(S, sh0))}）を過ぎたため変更・キャンセルできません。必要な場合は${esc(M.settings.contact || '事務所')}に連絡してください。</div>`
          : `<h3 style="margin-top:16px">勤務</h3><div class="seg block2 shiftsel" id="oshift">${L.SHIFTS.map(([k, l]) => `<button data-s="${k}" class="${sh0 === k ? 'on' : ''} sh-${k}">${l}</button>`).join('')}</div>
             <h3 style="margin-top:16px">種類を変更</h3><div class="typesel colored">${typeBtns(o.type_id)}</div>
             <div class="field" style="margin-top:10px"><label class="f">届け先</label><select class="input" id="osite">${M.sites.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id === o.site_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
             <div class="mf"><button class="btn danger" id="ocancel">注文をキャンセル</button><button class="btn pri" id="osave">変更を保存</button></div>`}
        <button class="btn block" id="omenu" style="margin-top:10px">📋 この日のメニューを見る</button>`, {
        onOpen: (m, close) => {
          $('#omenu', m).onclick = () => { close(); App.showMenuModal(d.date); };
          if (locked) return;
          $$('.typesel button', m).forEach((b) => b.onclick = () => { type = b.dataset.t; $$('.typesel button', m).forEach((x) => x.classList.toggle('on', x === b)); });
          $$('#oshift button', m).forEach((b) => b.onclick = () => { shift = b.dataset.s; $$('#oshift button', m).forEach((x) => x.classList.toggle('on', x === b)); });
          $('#osave', m).onclick = async () => { try { await App.run(() => L.changeOrder(me, o, { type_id: type, site_id: $('#osite', m).value, shift }), '注文を変更しました'); close(); } catch (_) {} };
          $('#ocancel', m).onclick = async () => {
            close();
            const reason = await App.prompt('注文のキャンセル', `${md(d.date)} の ${esc(App.type(o.type_id).name)} をキャンセルします。理由（任意）`, { okLabel: 'キャンセルする', danger: true, placeholder: '例：出張のため' });
            if (reason !== null) await App.run(() => L.cancelOrder(me, o, reason), 'キャンセルしました');
          };
        },
      });
    };
    const bind = (days) => {
      $('#prev', el).onclick = async () => { st.ym = App.addMonth(st.ym, -1); await load(); st.resub(); };
      $('#next', el).onclick = async () => { st.ym = App.addMonth(st.ym, 1); await load(); st.resub(); };
      $('#site', el).onchange = (e) => { st.site = e.target.value; render(); };
      $$('#shiftSel button', el).forEach((b) => b.onclick = () => {
        st.shift = b.dataset.s; try { localStorage.setItem('bento_shift', st.shift); } catch (_) {}
        const now = L.jst(); for (const d of [...st.sel.keys()]) if (L.shiftPassed(d, now, S, st.shift)) st.sel.delete(d); // 締切を過ぎた日は外す
        render();
      });
      $$('#defType button', el).forEach((b) => b.onclick = () => { st.defType = b.dataset.t; try { localStorage.setItem('bento_type', st.defType); } catch (_) {} render(); });
      $$('.day[data-date]', el).forEach((n) => n.onclick = () => {
        const d = days.find((x) => x.date === n.dataset.date);
        if (d.order) return orderDialog(d);
        if (!d.orderable) return App.toast(`${md(d.date)} は${d.label}のため注文できません${d.note ? `（${d.note}）` : ''}`, true);
        if (d.deadline_passed) return App.alertBox(`${md(d.date)} は締め切りました`, `<p>${d.date === L.jst().date ? '本日分' : 'この日'}の${L.shiftLabel(st.shift)}の注文は <b>${esc(L.dlText(S, st.shift))}</b> で締め切りました。アプリからは注文できません。</p><div class="alert">どうしても必要な場合は、<b>${esc(M.settings.contact || '事務所')}</b> に連絡してください。</div>`);
        // 同じお弁当で選んだ日をもう一度タップ → 外す／違うお弁当を選んでからタップ → そのお弁当に変える
        if (st.sel.get(d.date) === st.defType) st.sel.delete(d.date); else st.sel.set(d.date, st.defType);
        render();
      });
      const cs = $('#clearSel', el); if (cs) cs.onclick = () => { st.sel.clear(); render(); };
      const gc = $('#goConfirm', el); if (gc) gc.onclick = confirmOrder;
    };
    let ordering = false; // 連打しても確認画面・注文は1回だけ
    const confirmOrder = async () => { if (ordering) return; ordering = true; try { await confirmOrder1(); } finally { ordering = false; } };
    const confirmOrder1 = async () => {
      const items = [...st.sel.entries()].sort().map(([date, type_id]) => ({ date, type_id, shift: st.shift }));
      const total = items.reduce((s, i) => s + App.type(i.type_id).price, 0);
      const ok = await App.confirm('注文内容の確認', `<p>勤務：<b>${st.shift === 'night' ? '🌙 夜勤' : '☀️ 日勤'}</b>　届け先：<b>${esc(App.site(st.site))}</b></p>
        <div class="tablewrap" style="max-height:45vh"><table class="t"><thead><tr><th>日付</th><th>種類</th><th class="n">金額</th></tr></thead><tbody>
        ${items.map((it) => `<tr><td class="nowrap">${md(it.date)}</td><td><span class="tdot" style="background:${App.typeColor(it.type_id).c}"></span>${esc(App.type(it.type_id).name)}</td><td class="n">${yen(App.type(it.type_id).price)}</td></tr>`).join('')}
        </tbody><tfoot><tr><th colspan="2">合計 ${items.length}件</th><th class="n" style="font-size:1.1rem">${yen(total)}</th></tr></tfoot></table></div>
        <p class="small muted">変更・キャンセルは各日の ${esc(L.dlText(S, st.shift))} までできます。</p>`, '注文する');
      if (!ok) return;
      let r;
      try { r = await L.placeOrders(me, { emp: me.emp, site_id: st.site, items }); }
      catch (e) { App.toast(e.message, true); st.sel.clear(); return; }
      st.sel.clear(); st.done = true;
      el.innerHTML = `<div class="card success"><div class="mark">✓</div><h1>注文が完了しました</h1><p>${r.created.length}件・合計 <b>${yen(r.total)}</b></p>
        <div class="tablewrap" style="max-width:420px;margin:0 auto 16px;text-align:left"><table class="t"><tbody>${r.created.map((o) => `<tr><td class="nowrap">${md(o.date)}</td><td><span class="tdot" style="background:${App.typeColor(o.type_id).c}"></span>${esc(o.type_name)}</td><td class="n">${yen(o.price)}</td></tr>`).join('')}</tbody></table></div>
        <div class="row" style="justify-content:center"><button class="btn pri" id="back">カレンダーに戻る</button><a class="btn" href="#/home">ホームへ</a></div></div>`;
      $('#back', el).onclick = () => { st.done = false; render(); };
      window.scrollTo(0, 0);
    };

    await load();
    if (query.quick) {
      const date = query.quick === 'today' ? L.jst().date : query.quick;
      const di = L.dayInfo(date, cal);
      if (di.orderable && !L.shiftPassed(date, L.jst(), S, st.shift)) st.sel.set(date, st.defType);
    }
    let oUn = null;
    const sub = () => { if (oUn) oUn(); oUn = Store.watchOrdersOfEmp(me.emp, (orders) => { st.orders = orders; render(); }, [st.ym]); };
    st.resub = sub; sub();
    App.watch(() => { if (oUn) oUn(); });
  };

  // ================= メニュー表 =================
  P['/menu'] = async (el) => {
    const today = L.jst().date; const mon = L.addDays(today, -((new Date(today + 'T00:00:00').getDay() + 6) % 7));
    let off = 0;
    const render = async () => {
      const from = L.addDays(mon, off); const to = L.addDays(from, 6);
      const list = (await Store.menus()).filter((m) => m.date_from <= to && m.date_to >= from).sort((a, b) => (a.date_from < b.date_from ? -1 : 1));
      const b = (o, label) => `<button data-o="${o}" class="${off === o ? 'on' : ''}">${label}<br><small>${md(L.addDays(mon, o))}〜${md(L.addDays(mon, o + 6))}</small></button>`;
      el.innerHTML = `<h1>メニュー表</h1><div class="card"><div class="seg block2">${b(0, '今週')}${b(7, '来週')}</div>
        <div id="mv" style="margin-top:14px">${list.length ? list.map((m) => `<div class="menuview" data-mid="${esc(m.id)}"><div class="row between" style="margin:8px 0"><b>${esc(m.title || m.name)}</b></div><div class="mbody muted small">読み込み中…</div></div>`).join('<hr style="border:0;border-top:1px solid var(--line);margin:16px 0">')
          : `<div class="empty"><span class="ic">${App.icon('menu')}</span><b>${off ? '来週' : '今週'}のメニューはまだです</b><span class="small muted">貼られたらここに出ます</span></div>`}</div></div>`;
      $$('[data-o]', el).forEach((x) => x.onclick = () => { off = Number(x.dataset.o); render(); });
      fillMenus(el);
    };
    await render();
  };

  // ================= 注文履歴 =================
  const logLine = (h) => `<div class="small"><span class="muted">${esc((h.at || '').slice(5, 16))}</span> ${esc(h.action)}${h.from ? `：${esc(h.from)} → ${esc(h.to)}` : h.to ? `：${esc(h.to)}` : ''}${h.by ? `<span class="muted">（${esc(h.by)}）</span>` : ''}${h.reason ? `<br><span class="muted">理由：${esc(h.reason)}</span>` : ''}</div>`;
  App.logLine = logLine;
  const cdUser = () => App.M.settings.close_day ?? 15;
  P['/history'] = async (el) => {
    let ym = L.periodOf(L.jst().date, cdUser()); let all = []; let un = null;
    const render = () => {
      const { start, end } = L.closePeriod(ym, cdUser()); const today = L.jst().date;
      const rows = all.filter((o) => o.date >= start && o.date <= end && !(o.status === 'cancelled' && o.hidden)).sort((a, b) => (a.date < b.date ? 1 : -1));
      const act = rows.filter((o) => o.status === 'active'); const cx = rows.filter((o) => o.status === 'cancelled');
      el.innerHTML = `<h1>注文履歴</h1><div class="card">
        <div class="cal-head"><button class="btn sm" id="pv">‹</button><div class="ym" style="font-size:1rem">${esc(L.periodLabel(ym, cdUser()))}</div><button class="btn sm" id="nx">›</button></div>
        <div class="grid g3" style="margin-bottom:10px"><div class="stat"><div class="k">注文</div><div class="v">${act.length}<small>件</small></div></div>
        <div class="stat"><div class="k">金額</div><div class="v nowrap" style="font-size:clamp(1.05rem,5.2vw,1.6rem)">${act.reduce((s, o) => s + o.price, 0).toLocaleString()}<small>円</small></div></div>
        <div class="stat"><div class="k">キャンセル</div><div class="v">${cx.length}<small>件</small></div></div></div>
        ${cx.length ? `<div class="row" style="justify-content:flex-end;margin-bottom:6px"><button class="btn sm" id="hideAll">🗑 キャンセル分を履歴から消す（${cx.length}件）</button></div>` : ''}
        <div class="list">${rows.length ? rows.map((o) => `<div class="it" style="align-items:flex-start"><span class="tdot" style="margin-top:6px;background:${App.typeColor(o.type_id).c}"></span><div class="nowrap hdate"><b>${md(o.date)}</b></div>
          <div class="grow" style="min-width:0"><div class="one"><b>${esc(App.type(o.type_id).name)}</b>${L.shiftOf(o) === 'night' ? ' <span class="chip night">夜勤</span>' : ''}</div><div class="muted small">${esc(App.site(o.site_id))}・<span class="nowrap">${yen(o.price)}</span></div>
          ${o.cancel_reason ? `<div class="small muted">キャンセル理由：${esc(o.cancel_reason)}</div>` : ''}
          ${(o.log || []).length > 1 ? `<details><summary class="small muted" style="cursor:pointer">変更履歴（${o.log.length}）</summary>${o.log.map(logLine).join('')}</details>` : ''}
          ${o.status === 'cancelled' ? `<button class="btn sm" data-hide="${esc(o.id)}" style="margin-top:6px;white-space:nowrap">🗑 消す</button>` : ''}</div>
          <div style="flex:none">${App.orderChip(o)}${o.status === 'active' && !o.pickup_at && o.date < today ? '<div class="chip warn" style="margin-top:4px">未受け取り</div>' : ''}</div></div>`).join('') : '<p class="muted">この期間の注文はありません</p>'}</div></div>`;
      $('#pv', el).onclick = () => { ym = App.addMonth(ym, -1); sub(); };
      $('#nx', el).onclick = () => { ym = App.addMonth(ym, 1); sub(); };
      $$('[data-hide]', el).forEach((b) => b.onclick = () => App.run(() => Store.updateOrder(b.dataset.hide, { hidden: true, updated_at: L.jst().datetime }), '履歴から消しました'));
      const ha = $('#hideAll', el); if (ha) ha.onclick = async () => {
        if (!await App.confirm('キャンセル分を消す', `この期間のキャンセル ${cx.length}件 を履歴から消します。`, '消す')) return;
        await App.run(async () => { for (const o of cx) await Store.updateOrder(o.id, { hidden: true, updated_at: L.jst().datetime }); }, '履歴から消しました');
      };
    };
    const sub = () => { const { start, end } = L.closePeriod(ym, cdUser()); if (un) un(); un = Store.watchOrdersOfEmp(App.me.emp, (o) => { all = o; render(); }, L.monthsBetween(start, end)); };
    sub(); App.watch(() => { if (un) un(); });
  };

  // ================= 受け取り確認 =================
  P['/pickup'] = async (el) => {
    const now = L.jst();
    App.watch(Store.watchOrdersOfEmp(App.me.emp, (orders) => {
      const t = orders.find((o) => o.date === now.date && o.status === 'active');
      el.innerHTML = `<h1>受け取り確認</h1><div class="card center" style="padding:28px 16px"><p class="muted">${md(now.date)}</p>
        ${!t ? '<p style="font-size:1.1rem">本日のお弁当の注文はありません。</p>'
          : t.pickup_at ? `<div class="pkdone"><div class="pkbig">✔ ${esc(t.pickup_at.slice(11, 16))} 受け取り済み</div><p style="margin:10px 0 0">${esc(App.type(t.type_id).name)}・${esc(App.site(t.site_id))}</p></div><button class="btn sm" id="unpk" style="margin-top:16px">間違えて押した時は取り消す</button>`
          : `<div class="pkwhat" style="--c:${App.typeColor(t.type_id).c};--cl:${App.typeColor(t.type_id).l};--cd:${App.typeColor(t.type_id).d}"><div class="pkk">あなたのお弁当</div><div class="pkt">${esc(App.type(t.type_id).name)}</div><div class="pks"><span class="ic">${App.icon('pin')}</span>${esc(App.site(t.site_id))}<span class="muted">・${yen(t.price)}${L.shiftOf(t) === 'night' ? '・夜勤' : ''}</span></div></div>
             <button class="btn pri big" id="pk" style="min-height:84px;font-size:1.3rem;margin-top:16px"><span class="ic">${App.icon('check')}</span>受け取りました</button><p class="small muted" style="margin-top:10px">種類をたしかめてから押してください</p>`}</div>`;
      const upk = $('#unpk', el); if (upk) upk.onclick = async () => { if (await App.confirm('受け取りの取り消し', '受け取りチェックを取り消します。', '取り消す', true)) App.run(() => L.unpickup(App.me, t), '受け取りを取り消しました').catch(() => {}); };
      const po = $('#pushOn', el); if (po) po.onclick = () => App.run(() => Store.pushOn(), '通知をオンにしました').then(() => App.render()).catch(() => {});
      const pl = $('#pushLater', el); if (pl) pl.onclick = () => { try { localStorage.setItem('bento_push_later', L.addDays(now.date, 7)); } catch (_) {} const c = $('#pushCard', el); if (c) c.remove(); };
      const pk = $('#pk', el); if (pk) pk.onclick = () => { pk.disabled = true; App.run(() => L.pickup(App.me, t), '受け取りを記録しました').catch(() => { pk.disabled = false; }); };
    }, [now.date.slice(0, 7)]));
  };

  // ================= マイページ =================
  P['/mypage'] = async (el) => {
    let ym = L.periodOf(L.jst().date, cdUser()); let all = [];
    const render = () => {
      const { start, end } = L.closePeriod(ym, cdUser()); const now = L.jst(); const u = App.me;
      const act = all.filter((o) => o.status === 'active' && o.date >= start && o.date <= end);
      const passed = (o) => L.shiftPassed(o.date, now, App.M.settings, L.shiftOf(o));
      const conf = act.filter(passed); const plan = act.filter((o) => !passed(o));
      const mm = new Map(); for (const o of all.filter((x) => x.status === 'active')) { const k = L.periodOf(o.date, cdUser()); const x = mm.get(k) || { ym: k, cnt: 0, amount: 0 }; x.cnt++; x.amount += o.price; mm.set(k, x); }
      const monthly = [...mm.values()].sort((a, b) => (a.ym < b.ym ? -1 : 1)).slice(-12); const max = Math.max(1, ...monthly.map((m) => m.amount));
      const cancels = all.filter((o) => o.status === 'cancelled' && !o.hidden).sort((a, b) => (a.cancelled_at < b.cancelled_at ? 1 : -1)).slice(0, 10);
      el.innerHTML = `<h1>マイページ</h1>
        <div class="card"><div class="cal-head"><button class="btn sm" id="pv">‹</button><div class="ym" style="font-size:1rem">${esc(L.periodLabel(ym, cdUser()))}</div><button class="btn sm" id="nx">›</button></div>
          <p class="small muted" style="margin:-4px 0 10px;text-align:center">${end >= now.date ? `締め日（${md(end)}）までの金額です` : '締め済み'}</p>
          <div class="grid g2">
            <div class="stat pri"><div class="k">確定済みの利用金額</div><div class="v">${yen(conf.reduce((s, o) => s + o.price, 0))}</div><div class="small" style="opacity:.85">${conf.length}件（締切済み）</div></div>
            <div class="stat"><div class="k">今後の注文予定金額</div><div class="v">${yen(plan.reduce((s, o) => s + o.price, 0))}</div><div class="small muted">${plan.length}件・変更できる</div></div>
            <div class="stat"><div class="k">注文回数</div><div class="v">${act.length}<small>回</small></div></div>
            <div class="stat"><div class="k">受け取り 済／未</div><div class="v">${conf.filter((o) => o.pickup_at).length}<small>件</small> / ${conf.filter((o) => !o.pickup_at && o.date < now.date).length}<small>件</small></div></div>
          </div>
          <h3 style="margin-top:16px">種類別の注文回数</h3>
          ${App.M.types.map((t) => { const n = act.filter((o) => o.type_id === t.id).length; return `<div class="row" style="margin:6px 0"><span style="width:100px">${esc(t.name)}</span><div class="bar grow"><i style="width:${act.length ? (n / act.length) * 100 : 0}%;background:${App.typeColor(t.id).c}"></i></div><b style="width:40px" class="right">${n}回</b></div>`; }).join('')}
        </div>
        <div class="card"><h2>月別の利用実績<span class="small muted">（${Number(cdUser()) ? `${cdUser()}日締め` : '月末締め'}）</span></h2>${monthly.length >= 2 ? `<div class="bars">${monthly.map((m) => `<div title="${m.ym} ${yen(m.amount)}"><span class="bv">${monthly.length <= 6 ? `${m.amount.toLocaleString()}<small>円</small>` : `${(m.amount / 1000).toFixed(1)}<small>千円</small>`}</span><i style="height:${(m.amount / max) * 85}%"></i><span>${Number(m.ym.slice(5))}月</span></div>`).join('')}</div>` : monthly.length ? `<div class="monthone">${monthly.map((m) => `<div><span>${Number(m.ym.slice(5))}月分</span><b>${yen(m.amount)}</b></div>`).join('')}<p class="small muted" style="margin:6px 0 0">2か月分以上たまると、グラフで見られます。</p></div>` : '<p class="muted">実績はまだありません</p>'}</div>
        <div class="card"><div class="row between"><h2 style="margin:0">キャンセル履歴</h2>${cancels.length ? `<button class="btn sm" id="hideAllC">🗑 全部消す</button>` : ''}</div><div class="list">${cancels.length ? cancels.map((c) => `<div class="it"><b class="nowrap">${md(c.date)}</b><span class="grow">${esc(App.type(c.type_id).name)}<br><span class="small muted">${esc(c.cancelled_at || '')}${c.cancel_reason ? '・' + esc(c.cancel_reason) : ''}</span></span><button class="btn sm" data-hide="${esc(c.id)}" style="white-space:nowrap">🗑 消す</button></div>`).join('') : '<p class="muted">キャンセル履歴はありません</p>'}</div></div>
        <div class="card" id="pushBox"><h2><span class="ic">${App.icon('bell')}</span>受け取り忘れの通知</h2>${App.pushInfo()}</div>
        <div class="card"><h2>自分の情報</h2><dl class="kv"><dt>氏名</dt><dd>${esc(u.name)}</dd><dt>社員番号</dt><dd>${esc(u.emp_no)}</dd><dt>部署</dt><dd>${esc(App.dept(u.dept_id) || '-')}</dd><dt>いつもの届け先</dt><dd>${esc(App.site(u.site_id))}</dd></dl></div>
        <div class="card"><div class="row"><a class="btn" href="#/history">注文履歴</a><a class="btn" href="#/profile">部署・届け先の変更</a><a class="btn" href="#/password">パスワード変更</a><button class="btn danger" onclick="App.logout()">ログアウト</button></div></div>`;
      const pon = $('#pushOn2', el); if (pon) pon.onclick = () => App.run(() => Store.pushOn(), '通知をオンにしました').then(render).catch(() => {});
      const pof = $('#pushOff2', el); if (pof) pof.onclick = () => App.run(() => Store.pushOff(), '通知をオフにしました').then(render).catch(() => {});
      $('#pv', el).onclick = () => { ym = App.addMonth(ym, -1); render(); };
      $('#nx', el).onclick = () => { ym = App.addMonth(ym, 1); render(); };
      const hide = (list) => App.run(async () => { for (const o of list) await Store.updateOrder(o.id, { hidden: true, updated_at: L.jst().datetime }); }, '履歴から消しました')
        .catch((e) => { if (/権限/.test(e.message)) App.toast('消せませんでした（管理者がルールを更新する必要があります）', true); });
      $$('[data-hide]', el).forEach((b) => b.onclick = () => hide(cancels.filter((o) => o.id === b.dataset.hide)));
      const hc = $('#hideAllC', el); if (hc) hc.onclick = async () => { if (await App.confirm('キャンセル履歴を消す', `キャンセル ${cancels.length}件 を履歴から消します。`, '消す')) hide(cancels); };
    };
    { const t = L.jst().date; App.watch(Store.watchOrdersOfEmp(App.me.emp, (o) => { all = o; render(); }, L.monthsBetween(L.addDays(t, -190), L.addDays(t, 62)))); }
  };

  // ================= 部署・届け先（最初のログイン時／マイページから変更） =================
  P['/profile'] = async (el) => {
    App.M = await Store.master(true); const M = App.M; const u = App.me; const first = !!u.needs_profile;
    const opt = (list, cur) => list.filter((x) => x.active).map((x) => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    el.innerHTML = `<h1>${first ? 'はじめに選んでください' : '部署・届け先の変更'}</h1><form class="card" id="pf" style="max-width:480px">
      ${first ? `<div class="alert info" style="margin-bottom:12px">${esc(u.name)}さん、ようこそ。自分の部署と、いつもお弁当を受け取る場所を選んでください。</div>` : ''}
      <div class="field"><label class="f">部署</label><select class="input" id="dp" required>${first ? '<option value="">選んでください</option>' : ''}${opt(M.depts, first ? '' : u.dept_id)}</select></div>
      <div class="field"><label class="f">いつもの届け先</label><select class="input" id="st" required>${first ? '<option value="">選んでください</option>' : ''}${opt(M.sites, first ? '' : u.site_id)}</select></div>
      <p class="small muted">届け先は注文の時に日ごとに変えることもできます。</p>
      <button class="btn pri big">${first ? 'これではじめる' : '保存する'}</button></form>`;
    $('#pf', el).onsubmit = async (e) => {
      e.preventDefault();
      const dept_id = $('#dp', el).value; const site_id = $('#st', el).value;
      if (!dept_id || !site_id) return App.toast('部署と届け先を選んでください', true);
      await App.run(() => Store.saveMyProfile({ dept_id, site_id }), '保存しました');
      App.me = await Store.reloadMe(); App.go(first ? '/home' : '/mypage');
    };
  };

  // ================= パスワード変更 =================
  P['/password'] = async (el) => {
    const forced = !!App.me.must_change;
    el.innerHTML = `<h1>パスワード変更</h1><form class="card" id="pf" style="max-width:480px">
      ${forced ? '<div class="alert" style="margin-bottom:12px">初回ログイン（またはリセット後）のため、自分のパスワードに変更してください。</div>' : ''}
      <div class="field"><label class="f">現在のパスワード</label><input class="input" type="password" id="c" autocomplete="current-password" required></div>
      <div class="field"><label class="f">新しいパスワード（4文字以上）</label><input class="input" type="password" id="n1" autocomplete="new-password" minlength="4" required></div>
      <div class="field"><label class="f">新しいパスワード（確認）</label><input class="input" type="password" id="n2" autocomplete="new-password" required></div>
      <button class="btn pri big">変更する</button></form>`;
    $('#pf', el).onsubmit = async (e) => {
      e.preventDefault();
      if ($('#n1', el).value.length < 4) return App.toast('4文字以上にしてください', true);
      if ($('#n1', el).value !== $('#n2', el).value) return App.toast('確認用パスワードが一致しません', true);
      await App.run(() => Store.changePassword($('#c', el).value, $('#n1', el).value), 'パスワードを変更しました');
      App.me = await Store.reloadMe(); App.go('/home');
    };
  };
})();
