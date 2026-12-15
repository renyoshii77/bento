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
    if (!list.length) return '<div class="alert">この日のメニューはまだ登録されていません。</div>';
    return list.map((m) => `<div class="menuview" data-mid="${esc(m.id)}"><div class="row between" style="margin:8px 0"><b>${esc(m.title || m.name)}</b><span class="small muted">${m.date_from === m.date_to ? md(m.date_from) : `${md(m.date_from)}〜${md(m.date_to)}`}</span></div><div class="mbody muted small">読み込み中…</div></div>`).join('<hr style="border:0;border-top:1px solid var(--line);margin:16px 0">');
  }
  // メニューのファイル本体を読み込んで表示（画像はタップで拡大、PDFは別画面で拡大）
  async function fillMenus(root) {
    const all = await Store.menus();
    for (const box of $$('[data-mid]', root)) {
      const m = all.find((x) => x.id === box.dataset.mid); if (!m) continue;
      const blob = await Store.menuBlob(m); const url = URL.createObjectURL(blob);
      const body = $('.mbody', box);
      if (/^image\//.test(m.mime)) { body.className = 'mbody'; body.innerHTML = `<img src="${url}" alt="メニュー"><p class="small muted center">画像をタップすると拡大できます</p>`; $('img', body).onclick = () => App.zoomImage(url); }
      else if (m.mime === 'application/pdf') { body.className = 'mbody'; body.innerHTML = `<iframe src="${url}" style="width:100%;height:65vh;border:1px solid var(--line);border-radius:8px" title="メニューPDF"></iframe><button class="btn block" style="margin-top:8px">🔍 PDFを保存して大きく見る</button>`; $('button', body).onclick = () => App.download(blob, m.name || 'menu.pdf'); }
    }
  }
  App.showMenuModal = async (date) => {
    App.modal(`${md(date)} のメニュー`, await menuHtml(date), { wide: true, onOpen: (m) => fillMenus(m) });
  };

  // ================= ホーム =================
  P['/home'] = async (el) => {
    const now = L.jst();
    const cal = await Store.calendar(now.date, L.addDays(now.date, 40));
    const today = L.dayInfo(now.date, cal);
    let next = null; for (let i = 1; i <= 40; i++) { const d = L.addDays(now.date, i); if (L.dayInfo(d, cal).orderable) { next = d; break; } }
    // 管理者はホームの一番上に「業者に伝える数」と「注文した人・受け取り」を表示（日付を切り替えられる）
    const isAdmin = App.me.role === 'admin';
    let aDate = now.date; let phoneOrders = null; let aUnsub = null; let em = new Map();
    const drawPhone = () => {
      const b = $('#phoneBox', el); if (!b || !App.phoneCard) return;
      const btn = (d, label) => `<button data-ad="${d}" class="${aDate === d ? 'on' : ''}">${label}<br><small>${md(d)}</small></button>`;
      const head = `<div class="card adbar"><div class="seg block2">${btn(now.date, '今日')}${next ? btn(next, '次の出勤日') : ''}</div>
        <div class="row" style="margin-top:8px;justify-content:center"><button class="btn sm" data-mv="-1">‹ 前の日</button><b style="min-width:110px;text-align:center">${md(aDate)}</b><button class="btn sm" data-mv="1">次の日 ›</button></div></div>`;
      if (!phoneOrders) { b.innerHTML = head + '<p class="muted">読み込み中…</p>'; }
      else {
        const act = phoneOrders.filter((o) => o.status === 'active');
        const isToday = aDate === now.date; const picked = act.filter((o) => o.pickup_at).length;
        const sorted = (list) => list.slice().sort((x, y) => (x.pickup_at ? 1 : 0) - (y.pickup_at ? 1 : 0) || String(x.type_id).localeCompare(String(y.type_id)) || String(x.emp).localeCompare(String(y.emp)));
        const row = (o) => { const c = App.typeColor(o.type_id); return `<div class="it"><span class="tdot" style="background:${c.c}"></span><b class="grow">${esc((em.get(o.emp) || {}).name || o.emp)}</b><span class="small" style="color:${c.d}">${esc(App.type(o.type_id).name)}</span>
          ${isToday ? (o.pickup_at ? `<span class="chip pick">✔ ${esc(o.pickup_at.slice(11, 16))}</span>` : '<span class="chip warn">未受け取り</span>') : ''}</div>`; };
        const people = `<div class="card"><div class="row between"><h2 style="margin:0">👥 注文した人（${act.length}人）</h2>
            ${isToday && act.length ? `<span class="chip ${picked === act.length ? 'pick' : 'warn'}">受け取り ${picked}/${act.length}人</span>` : ''}</div>
          ${act.length ? App.M.sites.filter((x) => x.active || act.some((o) => o.site_id === x.id)).map((x) => { const l = act.filter((o) => o.site_id === x.id); return l.length ? `<h3 style="margin:12px 0 0">${esc(x.name)}（${l.length}人）</h3><div class="list">${sorted(l).map(row).join('')}</div>` : ''; }).join('')
            : '<p class="muted">この日の注文はまだありません。</p>'}</div>`;
        b.innerHTML = head + App.phoneCard(phoneOrders, aDate) + people; App.bindCopy(b);
      }
      $$('[data-ad]', b).forEach((x) => x.onclick = () => setADate(x.dataset.ad));
      $$('[data-mv]', b).forEach((x) => x.onclick = () => setADate(L.addDays(aDate, Number(x.dataset.mv))));
    };
    const setADate = (d) => {
      aDate = d; phoneOrders = null; if (aUnsub) aUnsub();
      aUnsub = Store.watchOrdersByDate(aDate, (o) => { if (d === aDate) { phoneOrders = o; drawPhone(); } });
      drawPhone();
    };
    if (isAdmin) {
      em = new Map((await Store.employees()).map((e) => [e.id, e]));
      // 今日が休みの日は、最初から次の出勤日を表示
      if (next && !today.orderable) aDate = next;
      App.watch(() => { if (aUnsub) aUnsub(); });
    }
    App.watch(Store.watchOrdersOfEmp(App.me.emp, (orders) => {
      const act = orders.filter((o) => o.status === 'active');
      const t = act.find((o) => o.date === now.date);
      const upcoming = act.filter((o) => o.date > now.date).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, 7);
      const passed = L.deadlinePassed(now.date, now, dl());
      const banners = [];
      if (today.orderable && !t && !passed) banners.push(`<div class="alert">本日分の注文締切は <b>${esc(App.M.settings.deadline)}</b> です。<a href="#/order?quick=today">今日のお弁当を注文する</a></div>`);
      if (t && !t.pickup_at && now.time >= '12:00') banners.push('<div class="alert">お弁当を受け取ったら「受け取りました」を押してください。</div>');
      if (next && !act.some((o) => o.date === next)) banners.push(`<div class="alert info">次の出勤日 ${md(next)} は未注文です。<a href="#/order?quick=${next}">注文する</a></div>`);
      el.innerHTML = `<h1>こんにちは、${esc(App.me.name)}さん</h1>${isAdmin ? '<div id="phoneBox"></div>' : ''}
        <div class="stack">${banners.join('')}</div>
        <div class="card" style="margin-top:14px">
          <div class="row between"><h2 style="margin:0">本日 ${md(now.date)}</h2><span class="chip ${today.orderable ? 'none' : 'hol'}">${esc(today.label)}</span></div>
          ${t ? `<div style="margin:12px 0" class="row between"><div><div style="font-size:1.3rem;font-weight:700;color:${App.typeColor(t.type_id).d}">${esc(App.type(t.type_id).name)}</div><div class="muted small">届け先：${esc(App.site(t.site_id))}・${yen(t.price)}</div></div>${App.orderChip(t)}</div>
              ${t.pickup_at ? `<div class="alert info">✔ ${esc(t.pickup_at.slice(11, 16))} に受け取りチェック済みです</div>` : '<button class="btn pri big" id="pk">✅ 受け取りました</button>'}`
            : '<p class="muted">本日のお弁当は注文していません。</p>'}
        </div>
        <div class="card"><div class="row between"><h2 style="margin:0">今後の注文</h2><a href="#/order" class="small">カレンダーで注文 ›</a></div>
          <div class="list">${upcoming.length ? upcoming.map((o) => `<div class="it"><span class="tdot" style="background:${App.typeColor(o.type_id).c}"></span><b class="nowrap">${md(o.date)}</b><span class="grow">${esc(App.type(o.type_id).name)}<span class="muted small">（${esc(App.site(o.site_id))}）</span></span><span class="nowrap">${yen(o.price)}</span></div>`).join('') : '<p class="muted">予定はありません</p>'}</div></div>`;
      const pk = $('#pk', el); if (pk) pk.onclick = () => App.run(() => L.pickup(App.me, t), '受け取りを記録しました');
      if (isAdmin) { if (!aUnsub) setADate(aDate); else drawPhone(); }
    }));
  };

  // ================= お弁当注文（カレンダー） =================
  P['/order'] = async (el, query) => {
    const me = App.me; const M = App.M;
    let mode = 'multi'; try { mode = localStorage.getItem('bento_mode') || 'multi'; } catch (_) {}
    const st = { ym: L.jst().ym, site: me.site_id, sel: new Map(), defType: M.types.filter((t) => t.active)[0].id, mode, orders: [], done: false };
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
        out.push({ ...di, deadline_passed: L.deadlinePassed(d, now, dl()), order: mine.find((o) => o.status === 'active') || null, cancelled: mine.some((o) => o.status === 'cancelled'), has_menu: menus.some((m) => m.date_from <= d && m.date_to >= d) });
      }
      return out;
    };
    const selectable = (d) => d.orderable && !d.order && !d.deadline_passed;
    const typeBtns = (cur) => types.map((t) => `<button data-t="${t.id}" class="${t.id === cur ? 'on' : ''}" style="${App.tcStyle(t.id)}">${esc(t.name)}<small>${yen(t.price)}</small></button>`).join('');

    const render = () => {
      if (st.done) return;
      const days = daysOf(); const today = L.jst().date;
      const first = new Date(days[0].date + 'T00:00:00').getDay();
      const total = [...st.sel.values()].reduce((s, t) => s + App.type(t).price, 0);
      const cls = (d) => ['day', d.date === today ? 'today' : '', d.order ? (d.order.pickup_at ? 'picked' : 'ordered') : st.sel.has(d.date) ? 'sel' : !d.orderable ? 'hol' : d.deadline_passed ? 'past' : '', !d.order && d.cancelled ? 'cxl' : ''].join(' ');
      const sty = (d) => { const id = d.order ? d.order.type_id : st.sel.get(d.date); return id ? `style="${App.tcStyle(id)}"` : ''; };
      const stat = (d) => {
        if (d.order) return d.order.pickup_at ? `✔${short(d.order.type_id)}<br>受取済` : `●${short(d.order.type_id)}`;
        if (st.sel.has(d.date)) return `★${short(st.sel.get(d.date))}`;
        if (!d.orderable) return `休${d.day_type === 'public_holiday' ? '(祝)' : d.day_type === 'temp_closed' ? '(臨時)' : ''}`;
        if (d.cancelled) return '✕取消';
        return d.deadline_passed ? '' : '未注文';
      };
      el.innerHTML = `<h1>お弁当注文</h1>
        <div class="card">
          <div class="row" style="margin-bottom:10px"><label class="f" style="margin:0">届け先</label>
            <select class="input" id="site" style="width:auto;min-height:42px">${M.sites.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id === st.site ? 'selected' : ''}>${esc(s.name)}${s.id === me.site_id ? '（いつもの届け先）' : ''}</option>`).join('')}</select></div>
          <div class="seg block2" id="mode"><button data-m="multi" class="${st.mode === 'multi' ? 'on' : ''}">日付をタップして連続で選ぶ</button><button data-m="menu" class="${st.mode === 'menu' ? 'on' : ''}">メニューを見て1日ずつ選ぶ</button></div>
          ${st.mode === 'multi' ? `<div style="margin-top:10px"><div class="small muted" style="margin-bottom:4px">タップした日に入れるお弁当</div><div class="typesel colored" id="defType">${typeBtns(st.defType)}</div></div>` : ''}
          <div class="cal-head" style="margin-top:12px"><button class="btn sm" id="prev">‹ 前月</button><div class="ym">${App.ymLabel(st.ym)}</div><button class="btn sm" id="next">翌月 ›</button></div>
          <div class="cal">${'日月火水木金土'.split('').map((w, i) => `<div class="wd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('')}${'<div class="day blank"></div>'.repeat(first)}
            ${days.map((d) => `<div class="${cls(d)}" ${sty(d)} data-date="${d.date}" role="button" tabindex="0">${d.has_menu ? '<span class="mn">📋</span>' : ''}<span class="dn">${Number(d.date.slice(8))}</span><span class="st">${stat(d)}</span></div>`).join('')}</div>
          <div class="legend small">${types.map((t) => { const c = App.typeColor(t.id); return `<span class="chip" style="background:${c.l};color:${c.d};border-color:${c.c}">● ${esc(t.name)}</span>`; }).join('')}
            <span class="chip none" style="border-style:dashed">★ 選択中（未注文）</span><span class="chip none">✔ 受け取り済み</span><span class="chip hol">休 休日</span><span class="chip none">📋 メニューあり</span></div>
          <p class="small muted" style="margin:8px 0 0">${st.mode === 'multi' ? '必要な日付を続けてタップ → 下の「注文する」で確定。もう一度タップすると外れます。' : '日付をタップすると、その日のメニューを見ながらお弁当を選べます。'}注文済みの日をタップすると変更・キャンセルできます。当日分の締切：<b>${esc(M.settings.deadline)}</b></p>
        </div>
        <div class="card"><h2>まとめて選択</h2>
          <div class="row"><button class="btn sm" data-q="thisweek">今週</button><button class="btn sm" data-q="nextweek">来週</button><button class="btn sm" data-q="month">この月の出勤日すべて</button><button class="btn sm danger" data-q="clear">選択を解除</button></div>
          ${st.mode === 'menu' ? `<h3 style="margin-top:14px">まとめて選んだ日に入れるお弁当</h3><div class="typesel colored" id="defType">${typeBtns(st.defType)}</div>` : ''}
        </div>
        ${st.sel.size ? `<div class="card"><h2>選択中 <span class="chip warn">${st.sel.size}日</span></h2><div class="list">${[...st.sel.entries()].sort().map(([date, t]) => `<div class="it"><span class="tdot" style="background:${App.typeColor(t).c}"></span><b class="nowrap">${md(date)}</b>
          <select class="input grow" data-date="${date}" style="min-height:42px">${types.map((x) => `<option value="${x.id}" ${x.id === t ? 'selected' : ''}>${esc(x.name)} ${yen(x.price)}</option>`).join('')}</select>
          <button class="btn sm" data-menu="${date}">📋</button><button class="btn sm danger" data-del="${date}" aria-label="外す">✕</button></div>`).join('')}</div></div>
          <div class="orderbar"><div class="grow"><b>★ ${st.sel.size}日選択中</b><div class="small">合計（目安）${yen(total)}</div></div><button class="btn sm" id="clearSel">クリア</button><button class="btn pri" id="goConfirm">注文する</button></div>` : ''}`;
      bind(days);
    };

    const daySheet = async (d) => {
      const cur = st.sel.get(d.date);
      App.modal(`${md(d.date)} のお弁当`, `<p class="small muted" style="margin:0 0 8px">お弁当を選ぶと選択中に入ります（まだ注文は確定しません）</p>
        <div class="typesel colored">${typeBtns(cur)}</div>${cur ? '<button class="btn danger block" id="unsel" style="margin-top:8px">この日は選択から外す</button>' : ''}
        <h3 style="margin-top:16px">この日のメニュー</h3>${await menuHtml(d.date)}`, {
        wide: true,
        onOpen: (m, close) => {
          fillMenus(m);
          $$('.typesel button', m).forEach((b) => b.onclick = () => { st.sel.set(d.date, b.dataset.t); st.defType = b.dataset.t; close(); render(); });
          const u = $('#unsel', m); if (u) u.onclick = () => { st.sel.delete(d.date); close(); render(); };
        },
      });
    };
    const orderDialog = (d) => {
      const o = d.order; const locked = d.deadline_passed;
      let type = o.type_id;
      App.modal(`${md(d.date)} の注文`, `
        <div class="row between"><div><div style="font-size:1.2rem;font-weight:700;color:${App.typeColor(o.type_id).d}">${esc(App.type(o.type_id).name)}</div><div class="muted small">届け先：${esc(App.site(o.site_id))}・${yen(o.price)}</div></div>${App.orderChip(o)}</div>
        ${locked ? `<div class="alert" style="margin-top:12px">締切（${esc(M.settings.deadline)}）を過ぎたため変更・キャンセルできません。必要な場合は管理者に連絡してください。</div>`
          : `<h3 style="margin-top:16px">種類を変更</h3><div class="typesel colored">${typeBtns(o.type_id)}</div>
             <div class="field" style="margin-top:10px"><label class="f">届け先</label><select class="input" id="osite">${M.sites.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id === o.site_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
             <div class="mf"><button class="btn danger" id="ocancel">注文をキャンセル</button><button class="btn pri" id="osave">変更を保存</button></div>`}
        <button class="btn block" id="omenu" style="margin-top:10px">📋 この日のメニューを見る</button>`, {
        onOpen: (m, close) => {
          $('#omenu', m).onclick = () => { close(); App.showMenuModal(d.date); };
          if (locked) return;
          $$('.typesel button', m).forEach((b) => b.onclick = () => { type = b.dataset.t; $$('.typesel button', m).forEach((x) => x.classList.toggle('on', x === b)); });
          $('#osave', m).onclick = async () => { await App.run(() => L.changeOrder(me, o, { type_id: type, site_id: $('#osite', m).value }), '注文を変更しました'); close(); };
          $('#ocancel', m).onclick = async () => {
            close();
            const reason = await App.prompt('注文のキャンセル', `${md(d.date)} の ${esc(App.type(o.type_id).name)} をキャンセルします。理由（任意）`, { okLabel: 'キャンセルする', danger: true, placeholder: '例：出張のため' });
            if (reason !== null) await App.run(() => L.cancelOrder(me, o, reason), 'キャンセルしました');
          };
        },
      });
    };
    const selectRange = async (from, to) => {
      const c = await Store.calendar(from, to); const now = L.jst();
      for (let d = from; d <= to; d = L.addDays(d, 1)) {
        const di = L.dayInfo(d, c);
        if (di.orderable && !L.deadlinePassed(d, now, dl()) && !st.orders.some((o) => o.date === d && o.status === 'active') && !st.sel.has(d)) st.sel.set(d, st.defType);
      }
    };
    const bind = (days) => {
      $('#prev', el).onclick = async () => { st.ym = App.addMonth(st.ym, -1); await load(); render(); };
      $('#next', el).onclick = async () => { st.ym = App.addMonth(st.ym, 1); await load(); render(); };
      $('#site', el).onchange = (e) => { st.site = e.target.value; render(); };
      $$('#mode button', el).forEach((b) => b.onclick = () => { st.mode = b.dataset.m; try { localStorage.setItem('bento_mode', st.mode); } catch (_) {} render(); });
      $$('#defType button', el).forEach((b) => b.onclick = () => { st.defType = b.dataset.t; render(); });
      $$('.day[data-date]', el).forEach((n) => n.onclick = () => {
        const d = days.find((x) => x.date === n.dataset.date);
        if (d.order) return orderDialog(d);
        if (!d.orderable) return App.toast(`${md(d.date)} は${d.label}のため注文できません${d.note ? `（${d.note}）` : ''}`, true);
        if (d.deadline_passed) return App.toast('締切を過ぎているため注文できません', true);
        if (st.mode === 'multi') { if (st.sel.has(d.date)) st.sel.delete(d.date); else st.sel.set(d.date, st.defType); render(); } else daySheet(d);
      });
      $$('[data-q]', el).forEach((b) => b.onclick = async () => {
        const today = L.jst().date; const mon = L.addDays(today, -((new Date(today + 'T00:00:00').getDay() + 6) % 7));
        if (b.dataset.q === 'clear') st.sel.clear();
        if (b.dataset.q === 'thisweek') await selectRange(today, L.addDays(mon, 6));
        if (b.dataset.q === 'nextweek') await selectRange(L.addDays(mon, 7), L.addDays(mon, 13));
        if (b.dataset.q === 'month') days.filter(selectable).forEach((d) => { if (!st.sel.has(d.date)) st.sel.set(d.date, st.defType); });
        render();
      });
      $$('select[data-date]', el).forEach((s) => s.onchange = () => { st.sel.set(s.dataset.date, s.value); render(); });
      $$('[data-del]', el).forEach((b) => b.onclick = () => { st.sel.delete(b.dataset.del); render(); });
      $$('[data-menu]', el).forEach((b) => b.onclick = () => App.showMenuModal(b.dataset.menu));
      const cs = $('#clearSel', el); if (cs) cs.onclick = () => { st.sel.clear(); render(); };
      const gc = $('#goConfirm', el); if (gc) gc.onclick = confirmOrder;
    };
    const confirmOrder = async () => {
      const items = [...st.sel.entries()].sort().map(([date, type_id]) => ({ date, type_id }));
      const total = items.reduce((s, i) => s + App.type(i.type_id).price, 0);
      const ok = await App.confirm('注文内容の確認', `<p>届け先：<b>${esc(App.site(st.site))}</b></p>
        <div class="tablewrap" style="max-height:45vh"><table class="t"><thead><tr><th>日付</th><th>種類</th><th class="n">金額</th></tr></thead><tbody>
        ${items.map((it) => `<tr><td class="nowrap">${md(it.date)}</td><td><span class="tdot" style="background:${App.typeColor(it.type_id).c}"></span>${esc(App.type(it.type_id).name)}</td><td class="n">${yen(App.type(it.type_id).price)}</td></tr>`).join('')}
        </tbody><tfoot><tr><th colspan="2">合計 ${items.length}件</th><th class="n" style="font-size:1.1rem">${yen(total)}</th></tr></tfoot></table></div>
        <p class="small muted">変更・キャンセルは各日の ${esc(M.settings.deadline)} までできます。</p>`, '注文する');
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
      if (di.orderable && !L.deadlinePassed(date, L.jst(), dl())) st.sel.set(date, st.defType);
    }
    App.watch(Store.watchOrdersOfEmp(me.emp, (orders) => { st.orders = orders; render(); }));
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
          : `<div class="alert">${off ? '来週' : '今週'}のメニューはまだ登録されていません。</div>`}</div></div>`;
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
    let ym = L.periodOf(L.jst().date, cdUser()); let all = [];
    const render = () => {
      const { start, end } = L.closePeriod(ym, cdUser()); const today = L.jst().date;
      const rows = all.filter((o) => o.date >= start && o.date <= end).sort((a, b) => (a.date < b.date ? 1 : -1));
      const act = rows.filter((o) => o.status === 'active');
      el.innerHTML = `<h1>注文履歴</h1><div class="card">
        <div class="cal-head"><button class="btn sm" id="pv">‹</button><div class="ym" style="font-size:1rem">${esc(L.periodLabel(ym, cdUser()))}</div><button class="btn sm" id="nx">›</button></div>
        <div class="grid g3" style="margin-bottom:10px"><div class="stat"><div class="k">注文</div><div class="v">${act.length}<small>件</small></div></div>
        <div class="stat"><div class="k">金額</div><div class="v" style="font-size:1.2rem">${yen(act.reduce((s, o) => s + o.price, 0))}</div></div>
        <div class="stat"><div class="k">キャンセル</div><div class="v">${rows.length - act.length}<small>件</small></div></div></div>
        <div class="list">${rows.length ? rows.map((o) => `<div class="it" style="align-items:flex-start"><span class="tdot" style="margin-top:6px;background:${App.typeColor(o.type_id).c}"></span><div class="nowrap" style="width:84px"><b>${md(o.date)}</b></div>
          <div class="grow"><div>${esc(App.type(o.type_id).name)} <span class="muted small">${esc(App.site(o.site_id))}・${yen(o.price)}</span></div>
          ${o.cancel_reason ? `<div class="small muted">キャンセル理由：${esc(o.cancel_reason)}</div>` : ''}
          <details><summary class="small muted" style="cursor:pointer">変更履歴</summary>${(o.log || []).map(logLine).join('')}</details></div>
          <div>${App.orderChip(o)}${o.status === 'active' && !o.pickup_at && o.date < today ? '<div class="chip warn" style="margin-top:4px">未受け取り</div>' : ''}</div></div>`).join('') : '<p class="muted">この月の注文はありません</p>'}</div></div>`;
      $('#pv', el).onclick = () => { ym = App.addMonth(ym, -1); render(); };
      $('#nx', el).onclick = () => { ym = App.addMonth(ym, 1); render(); };
    };
    App.watch(Store.watchOrdersOfEmp(App.me.emp, (o) => { all = o; render(); }));
  };

  // ================= 受け取り確認 =================
  P['/pickup'] = async (el) => {
    const now = L.jst();
    App.watch(Store.watchOrdersOfEmp(App.me.emp, (orders) => {
      const t = orders.find((o) => o.date === now.date && o.status === 'active');
      el.innerHTML = `<h1>受け取り確認</h1><div class="card center" style="padding:28px 16px"><p class="muted">${md(now.date)}</p>
        ${!t ? '<p style="font-size:1.1rem">本日のお弁当の注文はありません。</p>'
          : t.pickup_at ? `<div class="success" style="padding:8px"><div class="mark" style="background:var(--pick)">✔</div><h2>受け取り済みです</h2><p>${esc(App.type(t.type_id).name)}<br><span class="muted">${esc(t.pickup_at.slice(11, 16))} にチェックしました</span></p></div>`
          : `<div style="font-size:1.4rem;font-weight:700;color:${App.typeColor(t.type_id).d}">${esc(App.type(t.type_id).name)}</div><p class="muted">届け先：${esc(App.site(t.site_id))}・${yen(t.price)}</p>
             <button class="btn pri big" id="pk" style="min-height:84px;font-size:1.3rem">✅ 受け取りました</button><p class="small muted" style="margin-top:10px">お弁当を受け取ったら押してください。</p>`}</div>`;
      const pk = $('#pk', el); if (pk) pk.onclick = () => { pk.disabled = true; App.run(() => L.pickup(App.me, t), '受け取りを記録しました').catch(() => { pk.disabled = false; }); };
    }));
  };

  // ================= マイページ =================
  P['/mypage'] = async (el) => {
    let ym = L.periodOf(L.jst().date, cdUser()); let all = [];
    const render = () => {
      const { start, end } = L.closePeriod(ym, cdUser()); const now = L.jst(); const u = App.me;
      const act = all.filter((o) => o.status === 'active' && o.date >= start && o.date <= end);
      const passed = (o) => L.deadlinePassed(o.date, now, dl());
      const conf = act.filter(passed); const plan = act.filter((o) => !passed(o));
      const mm = new Map(); for (const o of all.filter((x) => x.status === 'active')) { const k = L.periodOf(o.date, cdUser()); const x = mm.get(k) || { ym: k, cnt: 0, amount: 0 }; x.cnt++; x.amount += o.price; mm.set(k, x); }
      const monthly = [...mm.values()].sort((a, b) => (a.ym < b.ym ? -1 : 1)).slice(-12); const max = Math.max(1, ...monthly.map((m) => m.amount));
      const cancels = all.filter((o) => o.status === 'cancelled').sort((a, b) => (a.cancelled_at < b.cancelled_at ? 1 : -1)).slice(0, 10);
      el.innerHTML = `<h1>マイページ</h1>
        <div class="card"><dl class="kv"><dt>氏名</dt><dd>${esc(u.name)}</dd><dt>社員番号</dt><dd>${esc(u.emp_no)}</dd><dt>部署</dt><dd>${esc(App.dept(u.dept_id) || '-')}</dd><dt>いつもの届け先</dt><dd>${esc(App.site(u.site_id))}</dd></dl></div>
        <div class="card"><div class="cal-head"><button class="btn sm" id="pv">‹</button><div class="ym" style="font-size:1rem">${esc(L.periodLabel(ym, cdUser()))}</div><button class="btn sm" id="nx">›</button></div>
          <p class="small muted" style="margin:-4px 0 10px;text-align:center">${end >= now.date ? `締め日（${md(end)}）までの金額です` : '締め済み'}</p>
          <div class="grid g2">
            <div class="stat pri"><div class="k">確定済みの利用金額</div><div class="v">${yen(conf.reduce((s, o) => s + o.price, 0))}</div><div class="small" style="opacity:.85">${conf.length}件（締切済み）</div></div>
            <div class="stat"><div class="k">今後の注文予定金額</div><div class="v">${yen(plan.reduce((s, o) => s + o.price, 0))}</div><div class="small muted">${plan.length}件（締切前・変更可）</div></div>
            <div class="stat"><div class="k">注文回数</div><div class="v">${act.length}<small>回</small></div></div>
            <div class="stat"><div class="k">受け取り済み／未受け取り</div><div class="v">${conf.filter((o) => o.pickup_at).length}<small>件</small> / ${conf.filter((o) => !o.pickup_at && o.date < now.date).length}<small>件</small></div></div>
          </div>
          <h3 style="margin-top:16px">種類別の注文回数</h3>
          ${App.M.types.map((t) => { const n = act.filter((o) => o.type_id === t.id).length; return `<div class="row" style="margin:6px 0"><span style="width:100px">${esc(t.name)}</span><div class="bar grow"><i style="width:${act.length ? (n / act.length) * 100 : 0}%;background:${App.typeColor(t.id).c}"></i></div><b style="width:40px" class="right">${n}回</b></div>`; }).join('')}
        </div>
        <div class="card"><h2>月別の利用実績<span class="small muted">（${Number(cdUser()) ? `${cdUser()}日締め` : '月末締め'}）</span></h2>${monthly.length ? `<div class="bars">${monthly.map((m) => `<div title="${m.ym} ${yen(m.amount)}"><span>${(m.amount / 1000).toFixed(1)}k</span><i style="height:${(m.amount / max) * 85}%"></i><span>${Number(m.ym.slice(5))}月</span></div>`).join('')}</div>` : '<p class="muted">実績はまだありません</p>'}</div>
        <div class="card"><h2>キャンセル履歴</h2><div class="list">${cancels.length ? cancels.map((c) => `<div class="it"><b class="nowrap">${md(c.date)}</b><span class="grow">${esc(App.type(c.type_id).name)}<br><span class="small muted">${esc(c.cancelled_at || '')}${c.cancel_reason ? '・' + esc(c.cancel_reason) : ''}</span></span><span class="chip cancel">✕</span></div>`).join('') : '<p class="muted">キャンセル履歴はありません</p>'}</div></div>
        <div class="card"><div class="row"><a class="btn" href="#/history">注文履歴</a><a class="btn" href="#/password">パスワード変更</a><button class="btn danger" onclick="App.logout()">ログアウト</button></div></div>`;
      $('#pv', el).onclick = () => { ym = App.addMonth(ym, -1); render(); };
      $('#nx', el).onclick = () => { ym = App.addMonth(ym, 1); render(); };
    };
    App.watch(Store.watchOrdersOfEmp(App.me.emp, (o) => { all = o; render(); }));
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
