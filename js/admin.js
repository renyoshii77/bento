/* 管理者向け画面 */
'use strict';
(() => {
  const { esc, yen, md, $, $$ } = App;
  const P = App.pages;
  const head = (t, extra = '') => `<div class="row between" style="margin-bottom:12px"><h1 style="margin:0">${t}</h1><div class="row">${extra}</div></div>`;
  const activeSites = () => App.M.sites.filter((s) => s.active);
  const siteOpts = (sel, all) => (all ? `<option value="">${all}</option>` : '') + activeSites().map((s) => `<option value="${s.id}" ${String(sel) === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  // 業者へ電話で伝える数（日勤・夜勤 → 届け先 → 種類）
  function phoneCard(orders, date) {
    const S = App.M.settings; const now = L.jst();
    const actAll = orders.filter((o) => o.status === 'active');
    const line = (list) => App.M.types.filter((t) => t.active || list.some((o) => o.type_id === t.id)).map((t) => ({ t, n: list.filter((o) => o.type_id === t.id).length }));
    const part = (sh) => {
      const act = actAll.filter((o) => L.shiftOf(o) === sh);
      const sites = activeSites().map((s) => ({ s, list: act.filter((o) => o.site_id === s.id) }));
      const passed = L.shiftPassed(date, now, S, sh);
      const text = `【${L.shiftLabel(sh)}】\n` + sites.map(({ s, list }) => `${s.name}：` + line(list).map(({ t, n }) => `${t.name}${n}個`).join('、') + `（計${list.length}個）`).join('\n') + `\n${L.shiftLabel(sh)}の合計${act.length}個`;
      const html = `<div class="shiftblock sh-${sh}"><div class="row between"><div class="shifthead" style="margin:0"><span class="tag sh-${sh}">${sh === 'night' ? '🌙 夜勤' : '☀️ 日勤'}</span><span>計 <b style="font-size:1.3rem">${act.length}</b> 個</span></div>
          ${passed ? '<span class="chip ok">締切済み・確定</span>' : `<span class="chip warn">確定前（${esc(L.dlText(S, sh))}締切）</span>`}</div>
        ${act.length ? sites.map(({ s, list }) => list.length ? `<div class="phrow"><div class="phsite">${esc(s.name)}<span>計 <b>${list.length}</b> 個</span></div>
          <div class="phitems">${line(list).map(({ t, n }) => { const c = App.typeColor(t.id); return `<div class="phitem${n ? '' : ' zero'}" style="border-color:${c.c};background:${c.l};color:${c.d}"><span>${esc(t.name)}</span><b>${n}</b></div>`; }).join('')}</div></div>` : `<div class="phrow phnone"><div class="phsite">${esc(s.name)}<span>注文なし（0個）</span></div></div>`).join('')
        + `<div class="row" style="justify-content:flex-end;margin-top:6px"><button class="btn sm" data-copy="${esc(`${md(date)}のお弁当\n` + text)}">📋 ${L.shiftLabel(sh)}を文字でコピー</button></div>` : '<p class="phempty">この日の注文はありません</p>'}</div>`;
      return { html, n: act.length };
    };
    const d = part('day'); const n = part('night');
    return `<div class="card phone"><h2 style="margin:0 0 6px">📞 業者に伝える数（${md(date)}）</h2>
      ${d.html}${n.html}
      <div class="row between" style="margin-top:10px;border-top:1px solid rgba(255,255,255,.2);padding-top:10px"><span>日勤＋夜勤の合計 <b style="font-size:1.3rem">${actAll.length}</b> 個</span></div></div>`;
  }
  function bindCopy(root) {
    $$('[data-copy]', root).forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy.replace(/\\n/g, '\n')); App.toast('コピーしました'); } catch (_) { App.toast('コピーできませんでした', true); } });
  }
  App.phoneCard = phoneCard; App.bindCopy = bindCopy;
  async function empMap() { return new Map((await Store.employees()).map((e) => [e.id, e])); }
  const empName = (em, id) => (em.get(id) || {}).name || id;
  // 注文に書いてある名前・部署を使う（古い注文で無い時だけ名簿から）
  const personOf = (em, o) => em.get(o.emp) || (o.emp_name ? { id: o.emp, emp_no: o.emp, name: o.emp_name, dept_id: o.dept_id || null } : { name: o.emp, emp_no: o.emp });
  const needEmp = (list) => list.some((o) => !o.emp_name);
  App.personOf = personOf; App.needEmp = needEmp;

  // ================= ダッシュボード（リアルタイム） =================
  P['/admin'] = async (el, query) => {
    let date = query.date || L.jst().date; let unsub = null;
    const block = (list) => {
      const act = list.filter((o) => o.status === 'active'); const picked = act.filter((o) => o.pickup_at).length;
      const box = (k, v, cls = '', sty = '') => `<div class="stat ${cls}" style="${sty}"><div class="k">${k}</div><div class="v">${v}</div></div>`;
      return `<div class="grid g4">${box('注文総数', `${act.length}<small>個</small>`, 'pri')}
        ${App.M.types.map((t) => { const c = App.typeColor(t.id); return box(esc(t.name), `${act.filter((o) => o.type_id === t.id).length}<small>個</small>`, '', `border-left:5px solid ${c.c}`); }).join('')}
        ${box('合計金額', yen(act.reduce((s, o) => s + o.price, 0)))}${box('キャンセル', `${list.filter((o) => o.status === 'cancelled').length}<small>件</small>`)}
        ${box('受け取り済み', `${picked}<small>人</small>`)}${box('未受け取り', `<span style="color:${act.length - picked ? 'var(--cancel)' : 'inherit'}">${act.length - picked}</span><small>人</small>`)}</div>
        <div class="row" style="margin-top:10px"><span class="small muted" style="width:110px">受け取り完了率</span><div class="bar grow"><i style="width:${act.length ? (picked / act.length) * 100 : 0}%"></i></div><b>${act.length ? Math.round((picked / act.length) * 1000) / 10 : 0}%</b></div>`;
    };
    const draw = (orders) => {
      const S = App.M.settings; const now = L.jst();
      const shiftCard = (sh) => {
        const list = orders.filter((o) => L.shiftOf(o) === sh); const passed = L.shiftPassed(date, now, S, sh);
        return `<div class="card shiftcard sh-${sh}"><div class="row between"><div class="shifthead" style="margin:0"><span class="tag sh-${sh}">${sh === 'night' ? '🌙 夜勤' : '☀️ 日勤'}</span><span class="small muted">${esc(L.dlText(S, sh))}締切</span></div>
            ${passed ? '<span class="chip ok">締切済み</span>' : '<span class="chip warn">受付中</span>'}</div>
          <div style="margin-top:10px">${block(list)}</div>
          <div class="grid md-g2" style="margin-top:12px">${activeSites().map((s) => { const l = list.filter((o) => o.site_id === s.id && o.status === 'active'); return `<div class="sitebox"><div class="row between"><b>${esc(s.name)}</b><span><b style="font-size:1.2rem">${l.length}</b> 個</span></div>
            <div class="small muted">${App.M.types.filter((t) => t.active).map((t) => `<span class="nowrap">${esc(t.name)} ${l.filter((o) => o.type_id === t.id).length}</span>`).join('・<wbr>')}</div>
            <div class="row" style="margin-top:8px"><a class="btn sm" href="#/admin/daily?date=${date}&site=${s.id}&shift=${sh}">注文者一覧</a><a class="btn sm" href="#/admin/daily?date=${date}&site=${s.id}&shift=${sh}&unpicked=1">未受け取り</a></div></div>`; }).join('')}</div></div>`;
      };
      el.innerHTML = `${head('管理ダッシュボード', '<span class="live">リアルタイム更新</span>')}
        <div class="card"><div class="row"><button class="btn sm" id="pv">‹</button><input type="date" class="input" id="dt" value="${date}" style="width:auto;min-height:42px"><button class="btn sm" id="nx">›</button><button class="btn sm" id="td">今日</button>
          <a class="btn sm" href="#/admin/sheet?date=${date}">発注書</a></div></div>
        <a class="calwarn" href="#/home" style="background:#eef3f1;color:#2c4038;border-color:#d6e2dc">業者に伝える数はホームに出ています <b style="color:inherit">ホームへ ›</b></a>
        <div style="margin-top:14px"></div>${shiftCard('day')}${shiftCard('night')}`;
      $('#pv', el).onclick = () => go(L.addDays(date, -1)); $('#nx', el).onclick = () => go(L.addDays(date, 1));
      $('#td', el).onclick = () => go(L.jst().date); $('#dt', el).onchange = (e) => go(e.target.value);
      bindCopy(el);
    };
    const go = (d) => { date = d; if (unsub) unsub(); unsub = Store.watchOrdersByDate(date, draw); };
    App.watch(() => unsub && unsub());
    go(date);
  };

  // ================= 日別注文者一覧 =================
  P['/admin/daily'] = async (el, query) => {
    App.M = await Store.master(true); // 部署・届け先の最新を読み直す
    const f = { date: query.date || L.jst().date, shift: query.shift || '', site: query.site || '', dept: '', type: '', q: '', unpicked: query.unpicked || '', showcx: '' };
    let em = new Map(); let emP = null; let orders = []; let unsub = null;
    el.innerHTML = `${head('日別注文者一覧', '<button class="btn pri sm" id="addO">＋ 注文を追加</button>')}
      <details class="alert info small hintd" style="margin-bottom:12px"><summary>締切後の追加・取消のしかた</summary>追加は「＋ 注文を追加」、取消は各行の「取消」から。ここで追加・取消した分は、業者に伝える数と月の集計にそのまま入ります。</details>
      <div class="card"><div class="grid md-g3">
        <div><label class="f">日付</label><input type="date" class="input" id="f_date" value="${f.date}"></div></div>
        <details class="fmore" id="fmore" ${f.shift || f.site || window.innerWidth >= 900 ? 'open' : ''}><summary>もっと絞り込む<span id="fcount" class="chip pick" style="margin-left:6px;${f.shift || f.site ? '' : 'display:none'}"></span></summary><div class="grid md-g3" style="margin-top:8px">
        <div><label class="f">勤務</label><select class="input" id="f_shift"><option value="">日勤・夜勤すべて</option><option value="day" ${f.shift === 'day' ? 'selected' : ''}>☀️ 日勤</option><option value="night" ${f.shift === 'night' ? 'selected' : ''}>🌙 夜勤</option></select></div>
        <div><label class="f">届け先</label><select class="input" id="f_site">${siteOpts(f.site, 'すべて')}</select></div>
        <div><label class="f">部署</label><select class="input" id="f_dept"><option value="">すべて</option>${App.M.depts.filter((d) => d.active).map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></div>
        <div><label class="f">種類</label><select class="input" id="f_type"><option value="">すべて</option>${App.M.types.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
        <div><label class="f">氏名・社員番号で検索</label><input class="input" id="f_q" placeholder="例：山田"></div></div></details>
        <div class="row" style="margin-top:8px"><label class="check"><input type="checkbox" id="f_unpicked" ${f.unpicked ? 'checked' : ''}> 未受け取り者のみ</label><label class="check"><input type="checkbox" id="f_showcx"> キャンセルした人も出す</label><span class="grow"></span><button class="btn sm" id="xc">CSV出力</button><button class="btn sm" id="xx">Excel出力</button></div></div>
      <div class="card"><div id="sum" class="small muted" style="margin-bottom:8px"></div><div id="tbl"></div></div>`;
    const rows = () => {
      const n = (s) => String(s || '').replace(/[\s　]/g, '');
      return orders.map((o) => ({ ...o, e: personOf(em, o) }))
        .filter((o) => (!f.shift || L.shiftOf(o) === f.shift) && (!f.site || o.site_id === f.site) && (!f.dept || o.e.dept_id === f.dept) && (!f.type || o.type_id === f.type) && (!f.unpicked || (o.status === 'active' && !o.pickup_at)) && (f.showcx || o.status === 'active') && (!f.q || n(o.e.name).includes(n(f.q)) || String(o.emp).includes(f.q)))
        .sort((a, b) => (a.status < b.status ? -1 : a.status > b.status ? 1 : L.shiftOf(a).localeCompare(L.shiftOf(b)) || String(a.emp).localeCompare(String(b.emp))));
    };
    const draw = () => {
      const r = rows(); const actv = r.filter((o) => o.status === 'active');
      const hid = f.showcx ? 0 : orders.filter((o) => o.status !== 'active').length;
      const npk = actv.filter((o) => o.pickup_at).length;
      $('#sum', el).innerHTML = `<div class="sumchips"><span class="sc"><small>注文</small><b>${actv.length}</b></span><span class="sc"><small>受け取り済み</small><b>${npk}</b></span><span class="sc ${actv.length - npk ? 'warn' : ''}"><small>未受け取り</small><b>${actv.length - npk}</b></span><span class="sc"><small>合計</small><b>${yen(actv.reduce((s, o) => s + o.price, 0))}</b></span></div>${hid ? `<div class="small muted" style="margin-top:6px">キャンセル ${hid}件は非表示</div>` : ''}`;
      const shiftChip = (o) => (L.shiftOf(o) === 'night' ? '<span class="chip night">🌙 夜勤</span>' : '<span class="chip none">☀️ 日勤</span>');
      const btns = (o) => `${o.status === 'active' ? `${o.pickup_at ? `<button class="btn sm" data-a="unpick" data-id="${o.id}">チェック取消</button>` : `<button class="btn sm" data-a="pick" data-id="${o.id}">代理チェック</button>`}<button class="btn sm" data-a="edit" data-id="${o.id}">変更</button><button class="btn sm danger" data-a="cancel" data-id="${o.id}">取消</button>` : ''}<button class="btn sm" data-a="log" data-id="${o.id}">履歴</button>`;
      // スマホは1人1枚のカード（表は横にずらさないと見えないため）
      const cards = `<div class="list mlist dcards">${r.map((o) => `<div class="dcard" style="${o.status === 'active' ? '' : 'opacity:.6'}">
        <div class="row between" style="gap:6px;flex-wrap:nowrap"><div class="pname"><b>${esc(o.e.name)}</b> <span class="small muted">${esc(o.emp)}</span></div>
          <div style="flex:none">${o.status !== 'active' ? '<span class="chip cancel">✕ 取消</span>' : o.pickup_at ? `<span class="chip pick">✔ ${esc(o.pickup_at.slice(11, 16))}</span>` : '<span class="chip warn">未受け取り</span>'}</div></div>
        <div class="dmeta"><span class="nowrap"><span class="tdot" style="background:${App.typeColor(o.type_id).c}"></span><b>${esc(App.type(o.type_id).name)}</b> ${yen(o.price)}</span><span class="nowrap">${esc(App.site(o.site_id))}</span>${shiftChip(o)}</div>
        <div class="row between" style="gap:6px;flex-wrap:nowrap"><div class="small muted one" style="min-width:0">${esc(App.dept(o.e.dept_id) || '部署未設定')}・注文 ${esc(L.orderedAt(o).slice(5, 16))}${o.cancel_reason ? `・理由：${esc(o.cancel_reason)}` : ''}</div><button class="linkbtn" data-a="log" data-id="${o.id}">履歴</button></div>
        ${o.status === 'active' ? `<div class="row" style="gap:6px;margin-top:8px">${btns(o).replace(/<button class="btn sm" data-a="log"[^>]*>履歴<\/button>/, '')}</div>` : ''}</div>`).join('') || '<p class="muted center">該当する注文はありません</p>'}</div>`;
      $('#tbl', el).innerHTML = cards + `<div class="tablewrap mtable"><table class="t dtable"><thead><tr><th>勤務</th><th>氏名</th><th>部署<br>届け先</th><th>注文内容</th><th>注文日時</th><th>受け取り</th><th>操作</th></tr></thead><tbody>
        ${r.map((o) => `<tr style="${o.status === 'active' ? '' : 'opacity:.65'}"><td>${shiftChip(o)}</td><td class="tname2"><b>${esc(o.e.name)}</b><div class="small muted">${esc(o.emp)}</div></td><td class="dd">${esc(App.dept(o.e.dept_id) || '部署未設定')}<div class="small muted">${esc(App.site(o.site_id))}</div></td>
          <td class="nowrap"><span class="tdot" style="background:${App.typeColor(o.type_id).c}"></span>${esc(App.type(o.type_id).name)}<div class="small muted">${yen(o.price)}</div></td><td class="small odt">${esc(L.orderedAt(o).slice(5, 10))} ${esc(L.orderedAt(o).slice(11, 16))}</td>
          <td class="st2">${o.status !== 'active' ? `<span class="chip cancel">✕ 取消</span>${o.cancel_reason ? `<div class="small muted">${esc(o.cancel_reason)}</div>` : ''}` : o.pickup_at ? `<span class="chip pick">✔ ${esc(o.pickup_at.slice(11, 16))}</span>` : '<span class="chip warn">未</span>'}</td>
          <td class="ops2">${btns(o).replace(/<button class="btn sm" data-a="log"[^>]*>履歴<\/button>/, '')}<button class="linkbtn" data-a="log" data-id="${o.id}">履歴</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted center">該当する注文はありません</td></tr>'}</tbody></table></div>`;
      $$('[data-a]', el).forEach((b) => b.onclick = () => act(b.dataset.a, r.find((o) => o.id === b.dataset.id)));
    };
    const act = async (a, o) => {
      const me = App.me;
      if (a === 'pick' && await App.confirm('代理チェック', `${esc(o.e.name)} さんの受け取りを代理でチェックします。`, 'チェックする')) await App.run(() => L.pickup(me, o), 'チェックしました');
      if (a === 'unpick' && await App.confirm('チェック取消', '受け取りチェックを取り消します。', '取り消す', true)) await App.run(() => L.unpickup(me, o), '取り消しました');
      if (a === 'cancel') { const r = await App.prompt('注文の取消（管理者）', `${esc(o.e.name)} さんの ${md(o.date)} をキャンセルします。理由`, { required: true, danger: true, okLabel: 'キャンセルする' }); if (r) await App.run(() => L.cancelOrder(me, o, r), 'キャンセルしました'); }
      if (a === 'edit') await editOrder(o, o.e.name);
      if (a === 'log') App.modal('注文の履歴', (o.log || []).map(App.logLine).join('<hr style="border:0;border-top:1px solid var(--line)">') || '履歴なし');
    };
    const read = () => { for (const k of Object.keys(f)) { const i = $(`#f_${k}`, el); if (i) f[k] = i.type === 'checkbox' ? (i.checked ? '1' : '') : i.value; } const n = ['shift', 'site', 'dept', 'type', 'q'].filter((k) => f[k]).length; const c = $('#fcount', el); if (c) { c.textContent = `${n}件で絞り込み中`; c.style.display = n ? '' : 'none'; } };
    const watch = () => { if (unsub) unsub(); unsub = Store.watchOrdersByDate(f.date, (o) => { orders = o; draw(); if (needEmp(o) && !em.size && !emP) emP = empMap().then((m) => { em = m; draw(); }); }); };
    $$('input,select', el).forEach((i) => i.addEventListener(i.id === 'f_q' ? 'input' : 'change', () => { const d = f.date; read(); if (d !== f.date) watch(); else draw(); }));
    const exp = async (fmt) => {
      read(); const H = ['勤務', '社員番号', '氏名', '部署', '届け先', '注文内容', '金額', '注文日時', '状態', '受け取り日時'];
      const R = rows().map((o) => [L.shiftLabel(L.shiftOf(o)), o.emp, o.e.name, App.dept(o.e.dept_id), App.site(o.site_id), App.type(o.type_id).name, o.price, L.orderedAt(o), o.status === 'active' ? '注文済み' : 'キャンセル', o.pickup_at || '']);
      const name = `注文者一覧_${f.date}`;
      if (fmt === 'csv') App.download(new Blob([L.csv(H, R)], { type: 'text/csv' }), name + '.csv'); else App.download(await L.xlsx(name, H, R), name + '.xlsx');
    };
    $('#xc', el).onclick = () => App.run(() => exp('csv')); $('#xx', el).onclick = () => App.run(() => exp('xlsx'));
    $('#addO', el).onclick = async () => { if (!em.size) em = await empMap(); addOrder(f.date, em); };
    App.watch(() => unsub && unsub()); watch();
  };
  // 名簿（Excel/CSV）から一括登録
  function importEmployees(done) {
    const H = ['社員番号', '氏名', 'ローマ字', '権限']; const R = [['0101', '山田 太郎', '', '一般'], ['0102', 'サンプル ハナコ', 'Sample Hanako', '一般']];
    let list = [];
    App.modal('Excelで一括登録', `<p class="small" style="margin-top:0">1行目に「<b>社員番号・氏名</b>」（「ローマ字」「権限」は任意。権限が空なら一般）の見出しがある Excel(.xlsx)・CSV を選んでください。部署と届け先は本人が最初のログインで選びます。</p>
      <div class="row"><button class="btn sm" id="tx">ひな形(Excel)</button></div>
      <div class="field" style="margin-top:10px"><input type="file" class="input" id="f" accept=".xlsx,.csv"></div><div id="pv"></div>`, {
      wide: true,
      onOpen: (m, close) => {
        $('#tx', m).onclick = () => App.run(async () => App.download(await L.xlsx('名簿', H, R), '従業員名簿_ひな形.xlsx'));
        $('#f', m).onchange = async (e) => {
          const file = e.target.files[0]; if (!file) return;
          try {
            list = L.parseEmployeeTable(await L.readTable(file)).map((x) => ({ ...x, dept_id: (App.M.depts.find((d) => d.name === x.dept_name) || {}).id || null }));
            const exist = new Set((await Store.employees(true)).map((x) => x.id));
            const ok = list.filter((x) => !x.errors.length && !exist.has(x.emp_no));
            const newDepts = [...new Set(list.filter((x) => x.dept_name && !x.dept_id).map((x) => x.dept_name))];
            const emap = new Map((await Store.employees()).map((e) => [e.id, e]));
            const upd = list.filter((x) => !x.errors.length && exist.has(x.emp_no) && x.dept_name && (!x.dept_id || (emap.get(x.emp_no) || {}).dept_id !== x.dept_id));
            $('#pv', m).innerHTML = `<p><b>${list.length}行</b>：新しく登録 <b>${ok.length}人</b>／登録済みで飛ばす ${list.filter((x) => exist.has(x.emp_no)).length}人／エラー ${list.filter((x) => x.errors.length).length}行</p>
              <div class="tablewrap" style="max-height:40vh"><table class="t"><thead><tr><th>行</th><th>社員番号</th><th>氏名</th><th>部署</th><th>権限</th><th>状態</th></tr></thead><tbody>
              ${list.map((x) => `<tr><td>${x.line}</td><td>${esc(x.emp_no)}</td><td>${esc(x.name)}${x.alias ? `<div class="small muted">${esc(x.alias)}</div>` : ''}</td><td>${x.dept_id ? esc(App.dept(x.dept_id)) : `<span class="muted">${esc(x.dept_name || '−')}</span>`}</td><td>${x.role === 'admin' ? '管理者' : '一般'}</td><td>${x.errors.length ? `<span class="chip cancel">${esc(x.errors.join('・'))}</span>` : exist.has(x.emp_no) ? '<span class="chip none">登録済み</span>' : '<span class="chip ok">新規</span>'}</td></tr>`).join('')}</tbody></table></div>
              ${newDepts.length ? `<label class="check" style="margin-top:10px"><input type="checkbox" id="mkd" checked> 名簿にある部署 ${newDepts.length}件（${esc(newDepts.join('・'))}）も部署として登録する</label>` : ''}
              ${upd.length ? `<label class="check" style="margin-top:6px"><input type="checkbox" id="upd" checked> 登録済みの ${upd.length}人の部署も、名簿どおりに入れ直す</label>` : ''}
              <div class="mf"><button class="btn" data-a="no">戻る</button><button class="btn pri" data-a="ok" ${ok.length || upd.length ? '' : 'disabled'}>${ok.length ? `${ok.length}人を登録する` : '部署を入れ直す'}</button></div>`;
            $('[data-a=no]', m).onclick = () => close();
            $('[data-a=ok]', m).onclick = async () => {
              if (newDepts.length && $('#mkd', m) && $('#mkd', m).checked) {
                await App.run(async () => { let id = Math.max(0, ...App.M.depts.map((d) => Number(d.id) || 0)); for (const [i, n] of newDepts.entries()) await Store.saveMaster('depts', String(++id), { name: n, sort: App.M.depts.length + i + 1, active: true }); App.M = await Store.master(true); });
                ok.forEach((x) => { if (!x.dept_id && x.dept_name) x.dept_id = (App.M.depts.find((d) => d.name === x.dept_name) || {}).id || null; });
              }
              upd.forEach((x) => { if (!x.dept_id && x.dept_name) x.dept_id = (App.M.depts.find((d) => d.name === x.dept_name) || {}).id || null; });
              const doUpd = upd.length && $('#upd', m) && $('#upd', m).checked ? upd.filter((x) => x.dept_id) : [];
              if (doUpd.length) await App.run(() => Store.setDepts(doUpd.map((x) => ({ id: x.emp_no, dept_id: x.dept_id }))));
              const r = ok.length ? await App.run(() => Store.createEmployees(ok)) : { added: 0 };
              if (!ok.length) { close(); App.toast(`${doUpd.length}人の部署を入れ直しました`); return done(); } close(); await App.alertBox('一括登録しました', `${r.added}人を登録しました。<br>各自に、URLと社員番号を伝えてください。ログイン画面の「はじめての方はこちら」から本人がパスワードを登録します。`); done(); };
          } catch (err) { $('#pv', m).innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
        };
      },
    });
  }
  // 管理者が注文を追加（締切後に電話・口頭で受けた分など）
  function addOrder(date, em) {
    const emps = [...em.values()].filter((e) => e.active).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const types = App.M.types.filter((t) => t.active); let type = types[0].id;
    App.modal('注文を追加（管理者）', `
      <div class="field"><label class="f">日付</label><input type="date" class="input" id="ad" value="${date}"></div>
      <div class="field"><label class="f">勤務</label><select class="input" id="ash"><option value="day">☀️ 日勤</option><option value="night">🌙 夜勤</option></select></div>
      <div class="field"><label class="f">だれの注文？（名前か社員番号で絞り込み）</label><input class="input" id="aq" placeholder="例：山田">
        <select class="input" id="ae" size="6" style="margin-top:6px;height:auto">${emps.map((e) => `<option value="${esc(e.id)}">${esc(e.name)}（${esc(e.id)}）</option>`).join('')}</select></div>
      <div class="field"><label class="f">お弁当</label><div class="typesel colored">${types.map((t) => `<button type="button" data-t="${t.id}" class="${t.id === type ? 'on' : ''}" style="${App.tcStyle(t.id)}">${esc(t.name)}<small>${yen(t.price)}</small></button>`).join('')}</div></div>
      <div class="field"><label class="f">届け先</label><select class="input" id="as">${siteOpts('')}</select></div>
      <div class="mf"><button class="btn" data-a="no">戻る</button><button class="btn pri" data-a="ok">追加する</button></div>`, {
      onOpen: (m, close) => {
        const sel = $('#ae', m);
        $('#aq', m).oninput = (e) => { const q = e.target.value.replace(/[\s　]/g, ''); [...sel.options].forEach((o) => { o.hidden = !!q && !o.text.replace(/[\s　]/g, '').includes(q); }); };
        sel.onchange = () => { const e = em.get(sel.value); if (e && e.site_id) $('#as', m).value = e.site_id; };
        $$('.typesel button', m).forEach((b) => b.onclick = () => { type = b.dataset.t; $$('.typesel button', m).forEach((x) => x.classList.toggle('on', x === b)); });
        $('[data-a=no]', m).onclick = () => close();
        $('[data-a=ok]', m).onclick = async () => {
          if (!sel.value) return App.toast('だれの注文か選んでください', true);
          const d = $('#ad', m).value; const e = em.get(sel.value);
          try { await App.run(() => L.placeOrders(App.me, { emp: sel.value, who: e, site_id: $('#as', m).value, items: [{ date: d, type_id: type, shift: $('#ash', m).value }], adminOverride: true }), `${e.name} さんの ${md(d)} を追加しました`); close(); } catch (_) {}
        };
      },
    });
  }

  function editOrder(o, who) {
    return App.modal(`注文の変更（${esc(who || '')} ${md(o.date)}）`, `
      <div class="alert" style="margin-bottom:10px">管理者は締切後でも変更できます（履歴に残ります）。</div>
      <div class="field"><label class="f">勤務</label><select class="input" id="esh">${L.SHIFTS.map(([k, l]) => `<option value="${k}" ${L.shiftOf(o) === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label class="f">種類</label><select class="input" id="et">${App.M.types.map((t) => `<option value="${t.id}" ${t.id === o.type_id ? 'selected' : ''}>${esc(t.name)}（${yen(t.price)}）</option>`).join('')}</select></div>
      <div class="field"><label class="f">届け先</label><select class="input" id="es">${siteOpts(o.site_id)}</select></div>
      <div class="field"><label class="f">理由</label><input class="input" id="er" placeholder="例：本人から電話連絡"></div>
      <div class="mf"><button class="btn" data-a="no">戻る</button><button class="btn pri" data-a="ok">変更する</button></div>`, {
      onOpen: (m, close) => {
        $('[data-a=no]', m).onclick = () => close(false);
        $('[data-a=ok]', m).onclick = async () => { await App.run(() => L.changeOrder(App.me, o, { type_id: $('#et', m).value, site_id: $('#es', m).value, shift: $('#esh', m).value, reason: $('#er', m).value }), '変更しました'); close(true); };
      },
    });
  }

  // ================= 発注書（締切後の数をそのまま使う） =================
  P['/admin/sheet'] = async (el, query) => {
    let date = query.date || L.jst().date; let unsub = null;
    const S = App.M.settings;
    // 日勤・夜勤 × 届け先 ごとに1枚（注文がない夜勤は出さない）
    const calc = (orders) => L.SHIFTS.flatMap(([sh, shl]) => activeSites().map((s) => {
      const act = orders.filter((o) => o.status === 'active' && o.site_id === s.id && L.shiftOf(o) === sh);
      const items = App.M.types.map((t) => { const l = act.filter((o) => o.type_id === t.id); return { name: t.name, id: t.id, qty: l.length, amount: l.reduce((x, o) => x + o.price, 0) }; });
      return { sh, shl, site: s.name, items, qty: act.length, amount: act.reduce((x, o) => x + o.price, 0) };
    })).filter((d) => d.sh === 'day' || d.qty > 0);
    const printHtml = (data) => `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>お弁当発注書 ${date}</title><style>
      body{font-family:"Hiragino Sans","Yu Gothic","Meiryo",sans-serif;color:#111;margin:0}.bar{padding:12px;background:#f3f5f4;text-align:center}.bar button{font-size:16px;padding:8px 20px}
      .page{width:180mm;max-width:100%;margin:10mm auto;page-break-after:always}h1{text-align:center;letter-spacing:.3em}.to{font-size:18px;border-bottom:1px solid #000;display:inline-block;padding-right:40px}
      table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #333;padding:8px}.meta th{width:30%;background:#f0f0f0;text-align:left}.items th{background:#e8f0ec}.n{text-align:right}tfoot th,tfoot td{font-weight:bold}
      @media print{.bar{display:none}.page{margin:0 auto}}</style></head><body><div class="bar"><button onclick="print()">印刷 / PDFとして保存</button></div>
      ${data.map((d) => `<section class="page"><h1>お弁当発注書</h1><p class="to">${esc(S.vendor_name || '')} 御中</p>
      <table class="meta"><tr><th>納品日</th><td>${esc(date)}</td></tr><tr><th>発注元</th><td>${esc(S.company_name || '')}</td></tr><tr><th>届け先</th><td>${esc(d.site)}</td></tr><tr><th>勤務</th><td>${esc(d.shl)}</td></tr></table>
      <table class="items"><thead><tr><th>種類</th><th>数量</th><th>金額</th></tr></thead><tbody>${d.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="n">${i.qty}</td><td class="n">${i.amount.toLocaleString()}円</td></tr>`).join('')}</tbody>
      <tfoot><tr><th>合計</th><td class="n">${d.qty}</td><td class="n">${d.amount.toLocaleString()}円</td></tr></tfoot></table></section>`).join('')}</body></html>`;
    const draw = (orders) => {
      const data = calc(orders);
      el.innerHTML = `${head('発注書')}
        <div class="card"><div class="row"><label class="f" style="margin:0">納品日</label><input type="date" class="input" id="dt" value="${date}" style="width:auto;min-height:42px"></div></div>
        ${phoneCard(orders, date)}
        <div class="grid md-g2" style="margin-top:14px">${data.map((d) => `<div class="card shiftcard sh-${d.sh}" style="margin:0"><h2>${d.sh === 'night' ? '🌙 夜勤' : '☀️ 日勤'}・${esc(d.site)}</h2>
          <table class="t"><thead><tr><th>種類</th><th class="n">数量</th><th class="n">金額</th></tr></thead><tbody>${d.items.map((i) => `<tr><td><span class="tdot" style="background:${App.typeColor(i.id).c}"></span>${esc(i.name)}</td><td class="n">${i.qty}</td><td class="n">${yen(i.amount)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><th>合計</th><th class="n">${d.qty}</th><th class="n">${yen(d.amount)}</th></tr></tfoot></table></div>`).join('')}</div>
        <div class="card"><div class="row"><button class="btn pri" id="pr">印刷・PDF</button><button class="btn" id="xx">Excel出力</button><button class="btn" id="xc">CSV出力</button></div>
          <p class="small muted">業者への送付は、印刷画面の「PDFとして保存」かExcelをメールやFAXで送ってください。</p></div>`;
      $('#dt', el).onchange = (e) => { date = e.target.value; watch(); };
      bindCopy(el);
      $('#pr', el).onclick = () => App.printHtml(printHtml(data));
      const H = ['納品日', '勤務', '届け先', '種類', '数量', '金額'];
      const R = data.flatMap((d) => [...d.items.map((i) => [date, d.shl, d.site, i.name, i.qty, i.amount]), [date, d.shl, d.site, '合計', d.qty, d.amount]]);
      $('#xx', el).onclick = () => App.run(async () => App.download(await L.xlsx(`発注書_${date}`, H, R), `発注書_${date}.xlsx`));
      $('#xc', el).onclick = () => App.download(new Blob([L.csv(H, R)], { type: 'text/csv' }), `発注書_${date}.csv`);
    };
    const watch = () => { if (unsub) unsub(); unsub = Store.watchOrdersByDate(date, draw); };
    App.watch(() => unsub && unsub()); watch();
  };

  // ================= 月別集計（給与控除） =================
  P['/admin/monthly'] = async (el) => {
    App.M = await Store.master(true); // 部署・届け先の最新を読み直す
    const cd = () => App.M.settings.close_day ?? 15;
    let ym = L.periodOf(L.addDays(L.jst().date, -7), cd()); let group = 'employee'; let fdept = ''; // 締め日から7日間は締めたばかりの月を表示
    const render = async () => {
      const { start, end } = L.closePeriod(ym, cd()); const today = L.jst().date;
      const [orders, em] = await Promise.all([Store.ordersRange(start, end), empMap()]);
      const types = App.M.types;
      const keyOf = { employee: (o) => o.emp, department: (o) => (em.get(o.emp) || {}).dept_id || '', site: (o) => o.site_id }[group];
      const inDept = (o) => !fdept || ((em.get(o.emp) || {}).dept_id || '-') === fdept;
      const rows = L.summarize(orders.filter(inDept), keyOf, types.map((t) => t.id), today).map((r) => {
        const k = r.key; const e = em.get(k) || {};
        const label = group === 'employee' ? [k, e.name || k, App.dept(e.dept_id)] : group === 'department' ? [App.dept(k) || '（未設定）'] : [App.site(k)];
        return { ...r, label };
      }).filter((r) => r.total > 0) // キャンセルだけで注文が0回の人は出さない（控除するものがないため）
        .sort((a, b) => String(a.label[0]).localeCompare(String(b.label[0])));
      const lead = { employee: ['社員番号', '氏名', '部署'], department: ['部署'], site: ['届け先'] }[group];
      const H = [...lead, '利用金額（控除額）', '合計回数', ...types.map((t) => `${t.name}回数`), 'キャンセル件数', '未受け取り件数'];
      const R = rows.map((r) => [...r.label, r.amount, r.total, ...r.by, r.cancelled, r.unpicked]);
      el.innerHTML = `${head('月別集計（給与控除）')}
        <div class="card"><div class="row between"><div class="row" style="flex-wrap:nowrap"><button class="btn sm" id="pv">‹</button><div class="center" style="min-width:0"><b style="font-size:1.1rem">${Number(ym.slice(5))}月分</b><div class="small muted nowrap">${md(start)}〜${md(end)}</div></div><button class="btn sm" id="nx">›</button></div>
          <div class="row"><button class="btn sm" id="xc">CSV出力</button><button class="btn sm pri" id="xx">Excel出力</button></div></div>
          <div class="filters" style="margin-top:10px"><select class="input" id="fdept"><option value="">部署：すべて</option>${App.M.depts.filter((d) => d.active || d.id === fdept).map((d) => `<option value="${d.id}" ${fdept === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}<option value="-" ${fdept === '-' ? 'selected' : ''}>部署：未設定</option></select></div>
          <div class="pill-tabs" style="margin-top:10px">${[['employee', '従業員別'], ['department', '部署別'], ['site', '届け先別']].map(([k, l]) => `<button data-g="${k}" class="${k === group ? 'on' : ''}">${l}</button>`).join('')}</div>
          <div class="grid g3 msum" style="margin-top:12px"><div class="stat"><div class="k">人数</div><div class="v">${rows.filter((r) => r.total).length}<small>人</small></div></div>
            <div class="stat"><div class="k">注文</div><div class="v">${rows.reduce((t, r) => t + r.total, 0)}<small>個</small></div></div>
            <div class="stat pri"><div class="k">合計金額</div><div class="v" style="font-size:1.15rem">${yen(rows.reduce((t, r) => t + r.amount, 0))}</div></div></div>
          <div class="list mlist">${rows.length ? rows.map((r) => `<div class="it"><div class="grow" style="min-width:0"><div class="pname"><b>${esc(group === 'employee' ? r.label[1] : r.label[0])}</b>${group === 'employee' ? `<span class="muted small">　${esc(r.label[0])}・${esc(r.label[2] || '')}</span>` : ''}</div>
            <div class="small muted">${types.map((t, i) => `<span class="nowrap"><span class="tdot" style="display:inline-block;width:8px;height:8px;background:${App.typeColor(t.id).c}"></span> ${esc(t.name)} ${r.by[i]}</span>`).join('　')}</div></div>
            <div style="text-align:right;flex:none"><b class="amtb">${yen(r.amount)}</b><div class="small muted">${r.total}回</div></div></div>`).join('') : `<div class="empty"><span class="ic">${App.icon('calc')}</span><b>この期間の注文はありません</b></div>`}</div>
          <div class="tablewrap mtable"><table class="t mtbl"><thead><tr>${/* 画面では見出しを短くし、社員番号は氏名の下に出して、横にずらさず見えるようにする（CSV・Excelは元の見出しのまま） */ (group === 'employee' ? ['氏名', '部署'] : lead).map((h) => `<th>${esc(h)}</th>`).join('')}<th class="n amt">利用金額<br>（控除額）</th><th class="n">合計<br>回数</th>${types.map((t) => `<th class="n">${esc(t.name).replace(/(付き|のみ|大盛り)$/, '<br>$1')}</th>`).join('')}<th class="n">取消<br>件数</th><th class="n">未受取<br>件数</th></tr></thead><tbody>
          ${R.map((r) => `<tr>${(group === 'employee' ? [`<b>${esc(r[1])}</b><div class="small muted">${esc(r[0])}</div>`, esc(r[2])] : [`<b>${esc(r[0])}</b>`]).map((v) => `<td class="mname">${v}</td>`).join('')}${r.slice(lead.length).map((v, i) => i === 0 ? `<td class="n amt">${yen(v)}</td>` : `<td class="n">${esc(v)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${H.length}" class="muted center">データがありません</td></tr>`}</tbody></table></div>
          <details class="hintd2" style="margin-top:10px"><summary class="small muted">${end >= today ? `<b>集計中</b>（締め日 ${md(end)} まで変わります）` : '<b>締め済み</b>の期間です'}</summary><p class="small muted" style="margin:2px 0 0">締め日は「設定」で変更できます。受け取らなかった分も利用金額に含みます（請求しない場合は日別一覧で取消してください）。</p></details></div>`;
      $('#pv', el).onclick = () => { ym = App.addMonth(ym, -1); render(); };
      $('#nx', el).onclick = () => { ym = App.addMonth(ym, 1); render(); };
      $$('[data-g]', el).forEach((b) => b.onclick = () => { group = b.dataset.g; render(); });
      $('#fdept', el).onchange = (e) => { fdept = e.target.value; render(); };
      const name = `月別集計_${{ employee: '従業員別', department: '部署別', site: '届け先別' }[group]}${fdept ? '_' + (fdept === '-' ? '部署未設定' : App.dept(fdept)) : ''}_${ym}分_${start}_${end}`;
      $('#xc', el).onclick = () => App.download(new Blob([L.csv(H, R)], { type: 'text/csv' }), name + '.csv');
      $('#xx', el).onclick = () => App.run(async () => App.download(await L.xlsx(name, H, R), name + '.xlsx'));
    };
    await render();
  };

  // ================= 従業員 =================
  P['/admin/employees'] = async (el) => {
    App.M = await Store.master(true); // 部署・届け先の最新を読み直す
    let showOff = false; let q = ''; let fd = ''; let fs = ''; let all = [];
    let pushSet = new Set(); try { if (Store.pushEmps) pushSet = await Store.pushEmps(); } catch (_) {} // 受け取り忘れの通知をオンにしている人
    const render = async () => {
      all = (await Store.employees()).sort((a, b) => (b.active - a.active) || String(a.id).localeCompare(String(b.id)));
      const qk = L.nameKey(q);
      const rows = all.filter((e) => (showOff || e.active || fs === 'off') && (!q || `${e.id}${L.nameKey(e.name)}${L.nameKey(e.alias || '')}`.includes(qk))
        && (!fd || (fd === '-' ? !e.dept_id : e.dept_id === fd)) && (!fs || (fs === 'pending' ? e.pending : fs === 'admin' ? e.role === 'admin' : fs === 'off' ? !e.active : fs === 'push' ? pushSet.has(e.id) : !e.pending)));
      const deptOpts = `<option value="">部署：すべて</option>${App.M.depts.filter((d) => d.active || d.id === fd).map((d) => `<option value="${d.id}" ${fd === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}<option value="-" ${fd === '-' ? 'selected' : ''}>部署：未設定</option>`;
      el.innerHTML = `${head('従業員', '<button class="btn sm" id="imp">📥 Excelで一括登録</button><button class="btn pri sm" id="add">＋ 新規登録</button>')}
        <div class="card"><div class="filters"><input class="input" id="q" placeholder="氏名・社員番号で検索" value="${esc(q)}">
          <select class="input" id="fd">${deptOpts}</select>
          <select class="input" id="fs"><option value="">状態：すべて</option><option value="pending" ${fs === 'pending' ? 'selected' : ''}>パスワード未登録</option><option value="done" ${fs === 'done' ? 'selected' : ''}>登録済み</option><option value="admin" ${fs === 'admin' ? 'selected' : ''}>管理者だけ</option><option value="off" ${fs === 'off' ? 'selected' : ''}>無効だけ</option><option value="push" ${fs === 'push' ? 'selected' : ''}>通知オンの人（${pushSet.size}人）</option></select>
          <label class="check"><input type="checkbox" id="off" ${showOff ? 'checked' : ''}> 無効も表示</label></div>
        <p class="small muted" style="margin:8px 0 0"><b>${rows.length}人</b>（うちパスワード未登録 ${rows.filter((e) => e.pending).length}人）</p>
        <div class="list mlist">${rows.map((e) => `<div class="it" style="${e.active ? '' : 'opacity:.55'};flex-wrap:wrap"><div class="grow" style="min-width:0"><div class="pname"><b>${esc(e.name)}</b> <span class="muted small">${esc(e.id)}</span></div>${(e.role === 'admin' || e.menu_editor || pushSet.has(e.id)) ? `<div class="echips" style="display:flex;flex-wrap:wrap;gap:4px;margin:3px 0 2px">${e.role === 'admin' ? '<span class="chip warn">管理者</span>' : ''}${e.menu_editor ? '<span class="chip none">メニュー担当</span>' : ''}${pushSet.has(e.id) ? '<span class="chip pick" title="受け取り忘れの通知がオン">🔔 通知オン</span>' : ''}</div>` : ''}
          <div class="small muted one">${esc(App.dept(e.dept_id) || '部署未設定')}・${esc(App.site(e.site_id))}${e.alias ? `・${esc(e.alias)}` : ''}</div></div>
          <div class="eside">${e.active ? (e.pending ? '<span class="chip none">未登録</span>' : '<span class="chip ok">登録済</span>') : '<span class="chip hol">無効</span>'}<button class="btn sm" data-ed="${esc(e.id)}">編集・その他</button></div></div>`).join('') || '<p class="muted">該当する人はいません</p>'}</div>
        <div class="tablewrap mtable" style="margin-top:10px"><table class="t etable"><thead><tr><th>番号</th><th>氏名</th><th>部署</th><th>届け先</th><th>権限</th><th>状態</th><th>操作</th></tr></thead><tbody>
        ${rows.map((e) => `<tr style="${e.active ? '' : 'opacity:.55'}"><td>${esc(e.id)}</td><td class="ename">${esc(e.name)}${e.alias ? `<div class="small muted">${esc(e.alias)}</div>` : ''}</td><td>${esc(App.dept(e.dept_id))}</td><td>${esc(App.site(e.site_id))}</td>
          <td class="erole">${e.role === 'admin' ? '<span class="chip warn">管理者</span>' : '一般'}${e.menu_editor ? ' <span class="chip none">メニュー担当</span>' : ''}${pushSet.has(e.id) ? ' <span class="chip pick" title="受け取り忘れの通知がオン">🔔 通知オン</span>' : ''}</td><td>${e.active ? (e.pending ? '<span class="chip none" title="パスワード未登録">未登録</span>' : '<span class="chip ok">有効</span>') : '<span class="chip hol">無効</span>'}</td>
          <td class="nowrap"><button class="btn sm" data-ed="${esc(e.id)}">編集<span class="etc">・その他</span></button></td></tr>`).join('')}</tbody></table></div>
        <p class="small muted">無効化するとログインできなくなります（過去の注文は残ります）。無効にした人は「削除」で一覧から消せます（注文の記録は残ります）。</p></div>`;
      let tq; $('#q', el).oninput = (e) => { clearTimeout(tq); tq = setTimeout(async () => { q = e.target.value; await render(); const i = $('#q', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); };
      $('#fd', el).onchange = (e) => { fd = e.target.value; render(); };
      $('#fs', el).onchange = (e) => { fs = e.target.value; render(); };
      $('#off', el).onchange = (e) => { showOff = e.target.checked; render(); };
      $('#add', el).onclick = () => form(null);
      $('#imp', el).onclick = () => importEmployees(render);
      $$('[data-ed]', el).forEach((b) => b.onclick = () => form(all.find((e) => e.id === b.dataset.ed)));
    };
    // 従業員の操作（編集画面の「その他の操作」から使う。一覧には「編集・その他」だけ出す）
    async function actRm(id) { const e = all.find((x) => x.id === id);
        if (await App.confirm('従業員の削除', `${esc(e.name)}（${esc(e.id)}）を削除します。過去の注文の記録は残ります。`, '削除する', true)) { await App.run(() => Store.deleteEmployee(e), '削除しました'); render(); } }
    async function actPw(id) { const e = all.find((x) => x.id === id);
        if (!await App.confirm('パスワード再登録', `${esc(e.name)} さんの今のパスワードを使えなくします。<br>本人にログイン画面の「はじめての方はこちら」から、社員番号と氏名でパスワードを登録し直してもらってください。`, '再登録にする', true)) return;
        await App.run(() => Store.resetPassword(e), '再登録できる状態にしました'); render(); }
    async function actOff(id) { if (await App.confirm('無効化', 'この従業員を無効化します（ログイン不可・注文履歴は残ります）。', '無効化する', true)) { await App.run(() => Store.updateEmployee(id, { active: false }), '無効化しました'); render(); } }
    async function actOn(id) { await App.run(() => Store.updateEmployee(id, { active: true }), '有効化しました'); render(); }
    const form = (e) => App.modal(e ? '従業員の編集' : '従業員の新規登録', `
      <div class="grid md-g2"><div class="field"><label class="f">社員番号 *（ログインに使用）</label><input class="input" id="no" value="${esc(e ? e.id : '')}" ${e ? 'disabled' : ''}></div>
      <div class="field"><label class="f">氏名 *</label><input class="input" id="nm" value="${esc(e ? e.name : '')}"></div>
      <div class="field"><label class="f">別の書き方（任意・ローマ字など）</label><input class="input" id="al" value="${esc(e ? e.alias || '' : '')}" placeholder="例：Sample Hanako"><div class="small muted">外国籍の人は、本人が打てるローマ字も入れておくと登録しやすくなります。</div></div>
      ${e ? '' : '<div class="alert info" style="grid-column:1/-1">部署と届け先は、本人が最初のログインの時に自分で選びます。</div>'}
      <div class="field" ${e ? '' : 'hidden'}><label class="f">部署</label><select class="input" id="dp"><option value="">（未設定）</option>${App.M.depts.filter((d) => d.active || (e && d.id === e.dept_id)).map((d) => `<option value="${d.id}" ${e && e.dept_id === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div>
      <div class="field" ${e ? '' : 'hidden'}><label class="f">いつもの届け先 *</label><select class="input" id="st">${siteOpts(e ? e.site_id : activeSites()[0].id)}</select></div>
      <div class="field"><label class="f">権限</label><select class="input" id="rl"><option value="user">一般</option><option value="admin" ${e && e.role === 'admin' ? 'selected' : ''}>管理者</option></select>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="mned" ${e && e.menu_editor ? 'checked' : ''}> メニュー担当（メニュー表を貼れる）</label></div></div>
      ${e ? `<div class="eother"><div class="small muted" style="margin-bottom:6px">その他の操作</div><div class="row" style="gap:6px"><button class="btn sm" data-x="pw">パスワード再登録</button>${e.id === App.me.emp ? '' : e.active ? '<button class="btn sm danger" data-x="off">無効化</button>' : '<button class="btn sm" data-x="on">有効化</button><button class="btn sm danger" data-x="rm">削除</button>'}</div></div>` : ''}
      <div class="mf"><button class="btn" data-a="no">戻る</button><button class="btn pri" data-a="ok">${e ? '保存' : '登録する'}</button></div>`, {
      wide: true,
      onOpen: (m, close) => {
        $('[data-a=no]', m).onclick = () => close();
        $$('[data-x]', m).forEach((x) => x.onclick = () => { close(); ({ pw: actPw, off: actOff, on: actOn, rm: actRm })[x.dataset.x](e.id); }); // 一覧には「編集・その他」だけ出し、押し間違いを防ぐ
        $('[data-a=ok]', m).onclick = async () => {
          const alias = $('#al', m).value.trim();
          const data = e ? { name: $('#nm', m).value.trim().replace(/　/g, ' '), alias, dept_id: $('#dp', m).value || null, site_id: $('#st', m).value, role: $('#rl', m).value, menu_editor: $('#mned', m).checked }
            : { name: $('#nm', m).value.trim().replace(/　/g, ' '), alias, dept_id: null, site_id: activeSites()[0].id, role: $('#rl', m).value, menu_editor: $('#mned', m).checked, needs_profile: true };
          if (!data.name) return App.toast('氏名を入力してください', true);
          if (e) { if (e.id === App.me.emp && data.role !== 'admin') return App.toast('自分の管理者権限は外せません', true); await App.run(() => Store.updateEmployee(e.id, data), '保存しました'); close(); }
          else {
            const no = L.empNo($('#no', m).value); if (!/^[A-Za-z0-9_-]+$/.test(no)) return App.toast('社員番号は英数字で入力してください', true);
            await App.run(() => Store.createEmployee({ ...data, emp_no: no })); close(); await App.alertBox('登録しました', `${esc(data.name)} さんに、URLと社員番号（${esc(no)}）を伝えてください。<br>本人がログイン画面の「はじめての方はこちら」から、社員番号と氏名で自分のパスワードを登録します。`);
          }
          render();
        };
      },
    });
    await render();
  };

  // ================= 会社カレンダー（全届け先共通） =================
  P['/admin/calendar'] = async (el) => {
    let ym = L.jst().ym;
    const TYPES = Object.entries(L.DAY_LABEL);
    const SHORT_DAY = { work: '出勤', holiday: '休日', public_holiday: '祝日', company_holiday: '会社休', temp_closed: '臨時休' };
    const render = async () => {
      const { start, end } = L.monthRange(ym); const cal = await Store.calendar(start, end);
      const days = []; for (let d = start; d <= end; d = L.addDays(d, 1)) days.push(L.dayInfo(d, cal));
      const first = new Date(start + 'T00:00:00').getDay();
      el.innerHTML = `${head('会社カレンダー', '<button class="btn sm pri" id="imp">Excel・CSVから読み込み</button><button class="btn sm" id="tmp">臨時休業を設定</button>')}
        <div class="card"><p class="small muted" style="margin-top:0">本社・新庄工場で共通。日付をタップで変更できます。</p>
          <div class="cal-head"><button class="btn sm" id="pv">‹ 前月</button><div class="ym">${App.ymLabel(ym)}</div><button class="btn sm" id="nx">翌月 ›</button></div>
          <div class="cal">${'日月火水木金土'.split('').map((w, i) => `<div class="wd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('')}${'<div class="day blank"></div>'.repeat(first)}
          ${days.map((x) => { const we = [0, 6].includes(new Date(x.date + 'T00:00:00').getDay()); const extra = x.orderable && x.day_type === 'work' && we; /* 平日のふつうの出勤日は何も書かず、休みの日と土日の出勤だけ目立たせる */ return `<div class="day ${x.orderable ? '' : 'hol'} ${extra ? 'extra' : ''}" data-date="${x.date}" style="${x.registered ? 'border-width:2px' : ''}"><span class="dn">${Number(x.date.slice(8))}</span><span class="st">${x.orderable ? (x.day_type === 'work' ? (we ? '出勤' : '') : `${esc(SHORT_DAY[x.day_type])}<br>注文可`) : esc(SHORT_DAY[x.day_type])}</span>${x.note ? `<span class="st muted" style="font-weight:400">${esc(x.note.slice(0, 6))}</span>` : ''}</div>`; }).join('')}</div>
          <div class="legend small" style="margin-top:10px"><span class="lg"><i style="background:#fff;border:1px solid #cfd8d4"></i>出勤（注文できる）</span><span class="lg"><i style="background:#d9dfdc"></i>休み</span><span class="lg"><i style="background:#e3f4ea;border:1px solid #1f8a5e"></i>土日の出勤</span><span class="lg"><i style="background:#fff;border:2px solid #556"></i>個別に設定</span></div></div>`;
      $('#pv', el).onclick = () => { ym = App.addMonth(ym, -1); render(); };
      $('#nx', el).onclick = () => { ym = App.addMonth(ym, 1); render(); };
      $$('.day[data-date]', el).forEach((n) => n.onclick = () => edit(days.find((x) => x.date === n.dataset.date)));
      $('#tmp', el).onclick = () => edit({ date: L.jst().date, day_type: 'temp_closed', orderable: false, note: '' }, true);
      $('#imp', el).onclick = importFlow;
    };
    const TPL_H = ['日付', '区分', '注文可否', '備考'];
    const TPL_R = [['2027/1/1', '祝日', '', '元日'], ['2027/1/4', '会社指定休日', '', '年始休暇'], ['2027/1/9', '出勤', '○', '土曜出勤'], ['2027/1/11', '祝日', '', '成人の日']];
    const importFlow = () => App.modal('会社カレンダーの読み込み', `
      <p class="small" style="margin-top:0"><b>会社の年間カレンダー（月ごとの表で休日に色が付いているExcel）をそのまま読み込めます。</b><br>または、1行目に「<b>日付・区分・注文可否・備考</b>」の見出しがある Excel(.xlsx)・CSV。<br>
      休みや土曜出勤など<b>特別な日だけ</b>書けばOK（書いていない日は平日＝出勤・土日＝休み）。区分は「出勤／休日／祝日／会社指定休日／臨時休業」。注文可否は空欄でOK（出勤＝注文可、それ以外＝不可）。</p>
      <div class="row"><button class="btn sm" id="tx">テンプレート(Excel)</button><button class="btn sm" id="tc">テンプレート(CSV)</button></div>
      <div class="field" style="margin-top:12px"><input type="file" class="input" id="f" accept=".xlsx,.csv"></div><div id="pv"></div>`, {
      wide: true,
      onOpen: (m, close) => {
        $('#tx', m).onclick = () => App.run(async () => App.download(await L.xlsx('会社カレンダー', TPL_H, TPL_R), '会社カレンダー_テンプレート.xlsx'));
        $('#tc', m).onclick = () => App.download(new Blob([L.csv(TPL_H, TPL_R)], { type: 'text/csv' }), '会社カレンダー_テンプレート.csv');
        $('#f', m).onchange = async (ev) => {
          let rows; let info = '';
          try {
            const r = await L.readCalendarFile(ev.target.files[0]); rows = r.rows;
            if (r.kind === 'grid') info = `<div class="alert info small" style="margin-bottom:8px">月ごとのカレンダー表（シート「${esc(r.sheet)}」）を読み取りました。${r.range ? `期間 ${md(r.range[0])}〜${md(r.range[1])}、` : ''}文字の色から<b>平日の休み${rows.filter((x) => x.day_type !== 'work').length}日</b>と<b>土日の出勤${rows.filter((x) => x.day_type === 'work').length}日</b>を見つけました（それ以外は平日＝出勤・土日＝休み）。</div>`;
            if (!rows.length) throw L.err('読み取れる日付がありませんでした');
          } catch (e) { $('#pv', m).innerHTML = `<div class="alert err">${esc(e.message)}</div>`; return; }
          const draw = () => {
            const bad = rows.filter((r) => r.use && (!r.date || !r.day_type)).length;
            const n = rows.filter((r) => r.use).length;
            $('#pv', m).innerHTML = `${info}<h3>内容の確認・修正（${rows.length}件）</h3><div class="tablewrap" style="max-height:45vh"><table class="t"><thead><tr><th>反映</th><th>日付</th><th>区分</th><th>注文</th><th>備考</th></tr></thead><tbody>
              ${rows.map((r, i) => `<tr style="${r.use && r.errors.length ? 'background:var(--cancel-l)' : ''}"><td><input type="checkbox" data-i="${i}" data-k="use" ${r.use ? 'checked' : ''}></td>
                <td><input type="date" class="input" style="min-height:36px;padding:4px" data-i="${i}" data-k="date" value="${r.date || ''}">${r.errors.length ? `<div class="small" style="color:var(--cancel)">${r.errors.map(esc).join('<br>')}</div>` : ''}</td>
                <td><select class="input" style="min-height:36px;padding:4px;min-width:130px" data-i="${i}" data-k="day_type"><option value="">--</option>${TYPES.map(([k, l]) => `<option value="${k}" ${r.day_type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
                <td><select class="input" style="min-height:36px;padding:4px;min-width:100px" data-i="${i}" data-k="orderable"><option value="" ${r.orderable === null ? 'selected' : ''}>区分どおり</option><option value="1" ${r.orderable === true ? 'selected' : ''}>可</option><option value="0" ${r.orderable === false ? 'selected' : ''}>不可</option></select></td>
                <td><input class="input" style="min-height:36px;padding:4px;min-width:120px" data-i="${i}" data-k="note" value="${esc(r.note)}"></td></tr>`).join('')}</tbody></table></div>
              ${bad ? `<div class="alert err" style="margin-top:8px">赤い行が${bad}件あります。直すか「反映」のチェックを外してください。</div>` : ''}
              <button class="btn pri block" id="commit" style="margin-top:10px" ${bad || !n ? 'disabled' : ''}>${n}件をカレンダーに反映する</button>`;
            $$('[data-i]', m).forEach((inp) => inp.onchange = () => {
              const r = rows[Number(inp.dataset.i)]; const k = inp.dataset.k;
              if (k === 'use') r.use = inp.checked;
              else if (k === 'orderable') r.orderable = inp.value === '' ? null : inp.value === '1';
              else r[k] = inp.value || null;
              r.errors = []; if (!r.date) r.errors.push('日付を入れてください'); if (!r.day_type) r.errors.push('区分を選んでください');
              draw();
            });
            const c = $('#commit', m); if (c) c.onclick = async () => {
              const list = rows.filter((r) => r.use).map((r) => ({ date: r.date, day_type: r.day_type, orderable: r.orderable === null ? r.day_type === 'work' : r.orderable, note: r.note }));
              if (!(await warnOrders(list))) return;
              await App.run(() => Store.setCalendarDays(list), `${list.length}件を反映しました`);
              close(); ym = list[0].date.slice(0, 7); render();
            };
          };
          draw();
        };
      },
    });
    // 注文が入っている日を休みにする時は、件数を見せて確認する（注文は自動ではキャンセルしない）
    const warnOrders = async (list) => {
      const off = list.filter((x) => x.date && !x.orderable).map((x) => x.date).sort(); if (!off.length) return true;
      const os = (await Store.ordersRange(off[0], off[off.length - 1])).filter((o) => o.status === 'active' && off.includes(o.date)); if (!os.length) return true;
      const by = {}; os.forEach((o) => { by[o.date] = (by[o.date] || 0) + 1; });
      return App.confirm('注文が入っている日があります', `<p>休みにする日に、すでに注文があります。</p><ul>${Object.keys(by).sort().map((d) => `<li>${md(d)}：<b>${by[d]}件</b></li>`).join('')}</ul><p class="small">注文は自動ではキャンセルされません。必要なら「日別一覧」で取り消してください。このまま保存しますか？</p>`, '保存する');
    };
    const edit = (x, temp) => App.modal(temp ? '臨時休業の設定' : `${md(x.date)} の設定`, `
      ${temp ? `<div class="field"><label class="f">日付</label><input type="date" class="input" id="dd" value="${x.date}"></div>` : ''}
      <div class="field"><label class="f">区分</label><select class="input" id="dt">${TYPES.map(([k, l]) => `<option value="${k}" ${k === x.day_type ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <label class="check"><input type="checkbox" id="do" ${x.orderable ? 'checked' : ''}> 注文を受け付ける</label>
      <div class="field"><label class="f">備考（例：年末年始休暇、土曜出勤）</label><input class="input" id="dn" value="${esc(x.note || '')}"></div>
      <p class="small muted">既に注文がある日を休みにしても、注文は自動ではキャンセルされません。</p>
      <div class="mf">${x.registered ? '<button class="btn" id="reset">既定に戻す</button>' : ''}<button class="btn pri" id="ok">保存</button></div>`, {
      onOpen: (m, close) => {
        $('#dt', m).onchange = (e) => { $('#do', m).checked = e.target.value === 'work'; };
        $('#ok', m).onclick = async () => { if (!(await warnOrders([{ date: temp ? $('#dd', m).value : x.date, orderable: $('#do', m).checked }]))) return; await App.run(() => Store.setCalendarDay(temp ? $('#dd', m).value : x.date, { day_type: $('#dt', m).value, orderable: $('#do', m).checked, note: $('#dn', m).value }), '保存しました'); close(); render(); };
        const rs = $('#reset', m); if (rs) rs.onclick = async () => { await App.run(() => Store.setCalendarDay(x.date, null), '既定に戻しました'); close(); render(); };
      },
    });
    await render();
  };

  // ================= メニュー表登録 =================
  // 画像は自動で縮小（無料プランの保存容量を節約）
  async function shrinkImage(file) {
    if (!/^image\//.test(file.type) || file.size < 300000) return file;
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    const scale = Math.min(1, 1500 / Math.max(img.width, img.height)); // スマホで読める大きさに軽くする
    const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob((b) => res(b), 'image/jpeg', 0.8));
  }
  P['/admin/menus'] = async (el) => {
    const render = async () => {
      const list = (await Store.menus()).sort((a, b) => (a.date_from < b.date_from ? 1 : -1));
      const today = L.jst().date; const mon = L.addDays(today, -((new Date(today + 'T00:00:00').getDay() + 6) % 7));
      el.innerHTML = `${head('メニュー表登録')}
        <form class="card" id="up"><div class="grid">
          <div><label class="f">どの週のメニュー？</label><div class="seg block2" id="wsel"><button type="button" data-w="0" class="on">今週<br><small>${md(mon)}〜${md(L.addDays(mon, 6))}</small></button><button type="button" data-w="7">来週<br><small>${md(L.addDays(mon, 7))}〜${md(L.addDays(mon, 13))}</small></button></div></div>
          <div><label class="f">メニュー表（紙のメニューは写真でOK・画像 または PDF）</label>
            <div class="row"><label class="btn pri" style="cursor:pointer">📷 写真を撮る<input type="file" id="cam" accept="image/*" capture="environment" hidden></label>
            <label class="btn" style="cursor:pointer">🖼️ 写真・ファイルを選ぶ<input type="file" id="pick" accept="image/*,.pdf" multiple hidden></label></div>
            <div id="sel" class="row" style="margin-top:8px"></div></div></div>
          <div class="row" style="margin-top:12px"><span class="grow"></span><button class="btn pri">アップロード</button></div></form>
        <div class="card"><h2>登録済み</h2><div class="list">
          ${list.map((m) => `<div class="it" style="flex-wrap:wrap;gap:8px"><div class="grow" style="min-width:0"><b>${md(m.date_from)}${m.date_to !== m.date_from ? `〜${md(m.date_to)}` : ''}</b><div class="small muted">${esc(m.by || '')}${m.created_at ? `・${esc(m.created_at.slice(5, 16).replace('-', '/'))} 登録` : ''}</div></div>
            <div class="row" style="flex:none;gap:6px"><button class="btn sm" data-v="${m.date_from}">表示</button><button class="btn sm danger" data-d="${esc(m.id)}">削除</button></div></div>`).join('') || '<p class="muted center">まだ登録されていません</p>'}</div></div>`;
      const f = $('#up', el); let files = [];
      const drawSel = () => {
        $('#sel', el).innerHTML = files.length ? files.map((x, i) => `<div style="position:relative;width:84px;text-align:center" class="small">${/^image\//.test(x.type) ? `<img src="${URL.createObjectURL(x)}" style="width:84px;height:84px;object-fit:cover;border-radius:8px;border:1px solid var(--line)">` : '<div style="width:84px;height:84px;border-radius:8px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-size:1.6rem">📄</div>'}<button type="button" class="btn sm danger" data-rm="${i}" style="position:absolute;top:2px;right:2px;min-height:26px;padding:0 6px">✕</button></div>`).join('') + `<span class="small muted">${files.length}枚選択中（続けて撮影・追加できます）</span>` : '<span class="small muted">まだ選んでいません</span>';
        $$('[data-rm]', el).forEach((b) => b.onclick = () => { files.splice(Number(b.dataset.rm), 1); drawSel(); });
      };
      drawSel();
      const addFiles = (e) => { files.push(...e.target.files); e.target.value = ''; drawSel(); };
      $('#cam', el).onchange = addFiles; $('#pick', el).onchange = addFiles;
      let wOff = 0;
      $$('#wsel button', el).forEach((b) => b.onclick = () => { wOff = Number(b.dataset.w); $$('#wsel button', el).forEach((x) => x.classList.toggle('on', x === b)); });
      f.onsubmit = async (e) => {
        e.preventDefault();
        if (!files.length) return App.toast('写真かファイルを選んでください', true);
        const from = L.addDays(mon, wOff); const to = L.addDays(from, 6);
        const btn = $('button.pri[type=submit], #up > .row button.pri', el); if (btn) btn.disabled = true;
        try {
          for (const [i, file] of files.entries()) {
            const blob = await shrinkImage(file);
            if (blob.size > 5 * 1024 * 1024) throw L.err(`${file.name} が大きすぎます（5MBまで）`);
            const title = `${md(from)}〜${md(to)}のメニュー${files.length > 1 ? `（${i + 1}/${files.length}）` : ''}`;
            await Store.uploadMenu({ date_from: from, date_to: to, title, name: file.name || `menu_${i + 1}.jpg` }, blob);
          }
          App.toast(`${files.length}枚を登録しました`); render();
        } catch (err) { App.toast(err.message, true); if (btn) btn.disabled = false; }
      };
      $$('[data-v]', el).forEach((b) => b.onclick = () => App.showMenuModal(b.dataset.v));
      $$('[data-d]', el).forEach((b) => b.onclick = async () => { if (await App.confirm('削除', 'このメニュー表を削除します。', '削除する', true)) { await App.run(() => Store.deleteMenu(list.find((m) => m.id === b.dataset.d)), '削除しました'); render(); } });
    };
    await render();
  };

  // ================= 設定（締切・業者・価格・届け先・部署） =================
  // ================= 部署・届け先 =================
  P['/admin/depts'] = async (el) => {
    const ROSTER = ['総務', '経営企画', '物流課', '製剤課', '検査課', '包装課', '生産管理', '生産技術', '品質保証', '開発', '品質管理', '役員・その他'];
    const render = async () => {
      App.M = await Store.master(true); const M = App.M;
      const box = (col, label, rows, hint) => `<div class="card"><h2 style="margin:0 0 4px">${label}<span class="muted small">（${rows.filter((x) => x.active).length}件）</span></h2>${hint.length > 40 ? `<details class="hintd2"><summary class="small muted">${hint.split('。')[0]}。</summary><p class="small muted" style="margin:2px 0 0">${hint.split('。').slice(1).join('。')}</p></details>` : `<p class="small muted" style="margin:0 0 10px">${hint}</p>`}
        <div class="list">${rows.map((x) => `<div class="it"><span class="grow one" style="${x.active ? '' : 'opacity:.5'}"><b>${esc(x.name)}</b>${x.active ? '' : '（使わない）'}</span>
          <button class="btn sm" data-rn="${col}:${x.id}">名前変更</button><button class="btn sm" data-tg="${col}:${x.id}:${x.active ? 0 : 1}">${x.active ? '使わない' : '使う'}</button>${x.active ? '' : `<button class="btn sm danger" data-del="${col}:${x.id}">削除</button>`}</div>`).join('') || '<p class="muted">まだありません</p>'}</div>
        <details class="addbox"><summary class="btn sm">＋ ${label}を追加</summary><div class="field" style="margin-top:10px"><label class="f">1行に1つ、まとめて入れられます</label><textarea class="input" id="add_${col}" rows="3" placeholder="${col === 'depts' ? '例：\n包装課\n製剤課' : '例：\n本社\n新庄工場'}"></textarea></div>
        <div class="row" style="justify-content:flex-end">${col === 'depts' ? '<button class="btn sm" id="roster">名簿の部署をまとめて入れる</button>' : ''}<button class="btn pri" data-add="${col}">追加する</button></div></details></div>`;
      el.innerHTML = `${head('部署・届け先')}
        ${box('depts', '部署', M.depts, '本人がはじめての登録で選びます。月別集計や従業員の絞り込みに使います。使わなくなった部署は「使わない」にすると選択肢から消えます（過去の記録は残ります）。')}
        ${box('sites', '届け先', M.sites, 'お弁当を届ける場所です。業者に伝える数は届け先ごとに出ます。')}`;
      $$('[data-add]', el).forEach((b) => b.onclick = async () => {
        const col = b.dataset.add; const rows = M[col];
        const names = [...new Set($('#add_' + col, el).value.split(/\n|、|,/).map((x) => x.trim()).filter(Boolean))];
        const have = new Set(rows.map((r) => r.name));
        const add = names.filter((n) => !have.has(n));
        if (!add.length) return App.toast(names.length ? 'すでに登録されています' : '名前を入れてください', true);
        let id = Math.max(0, ...rows.map((r) => Number(r.id) || 0));
        await App.run(async () => { for (const [i, n] of add.entries()) await Store.saveMaster(col, String(++id), { name: n, sort: rows.length + i + 1, active: true }); }, `${add.length}件 追加しました`);
        render();
      });
      const ro = $('#roster', el); if (ro) ro.onclick = () => { $('#add_depts', el).value = ROSTER.filter((n) => !M.depts.some((d) => d.name === n)).join('\n'); $('#add_depts', el).focus(); };
      $$('[data-rn]', el).forEach((b) => b.onclick = async () => { const [col, id] = b.dataset.rn.split(':'); const cur = M[col].find((x) => x.id === id); const n = await App.prompt('名前の変更', '新しい名前', { required: true, value: cur && cur.name }); if (n) { await App.run(() => Store.saveMaster(col, id, { name: n }), '変更しました'); render(); } });
      $$('[data-tg]', el).forEach((b) => b.onclick = async () => { const [col, id, v] = b.dataset.tg.split(':'); await App.run(() => Store.saveMaster(col, id, { active: v === '1' }), '変更しました'); render(); });
      $$('[data-del]', el).forEach((b) => b.onclick = async () => {
        const [col, id] = b.dataset.del.split(':'); const x = M[col].find((r) => r.id === id);
        const emps = await Store.employees(true); const used = emps.filter((e) => (col === 'depts' ? e.dept_id : e.site_id) === id).length;
        if (col === 'sites' && used) return App.toast(`${used}人の「いつもの届け先」になっているため削除できません。先に従業員の届け先を変えてください`, true);
        const msg = `「${esc(x.name)}」を削除します。` + (used ? `<br><b>${used}人</b>がこの${col === 'depts' ? '部署' : '届け先'}になっています。削除するとその人は「未設定」になります。` : '');
        if (!await App.confirm('削除', msg, '削除する', true)) return;
        await App.run(async () => { if (used && col === 'depts') await Store.setDepts(emps.filter((e) => e.dept_id === id).map((e) => ({ id: e.id, dept_id: null }))); await Store.deleteMaster(col, id); }, '削除しました');
        render();
      });
    };
    await render();
  };

  P['/admin/settings'] = async (el) => {
    // 時刻は「13:00」のような24時間の書き方で選ぶ（スマホによっては AM/PM の表示になるため）
    const timeSel = (name, val) => { const [h, m] = String(val || '08:30').split(':'); const mins = [...new Set([...Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0')), m])].sort();
      return `<div class="row tsel" style="gap:4px;flex-wrap:nowrap"><select class="input" data-p="h" aria-label="時">${Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map((x) => `<option ${x === h ? 'selected' : ''}>${x}</option>`).join('')}</select><b>:</b><select class="input" data-p="m" aria-label="分">${mins.map((x) => `<option ${x === m ? 'selected' : ''}>${x}</option>`).join('')}</select><input type="hidden" name="${name}" value="${esc(val)}"></div>`; };
    const render = async () => {
      App.M = await Store.master(true); const M = App.M; const S = M.settings;
      const mlist = (col, label, rows) => `<div class="card"><div class="row between"><h2 style="margin:0">${label}</h2><button class="btn sm pri" data-add="${col}">＋ 追加</button></div>
        <div class="list">${rows.map((x) => `<div class="it"><span class="grow" style="${x.active ? '' : 'opacity:.5'}">${esc(x.name)}${x.active ? '' : '（無効）'}</span><button class="btn sm" data-rn="${col}:${x.id}">名前変更</button><button class="btn sm" data-tg="${col}:${x.id}:${x.active ? 0 : 1}">${x.active ? '無効化' : '有効化'}</button></div>`).join('')}</div></div>`;
      el.innerHTML = `${head('設定')}
        <form class="card" id="sf"><h2>締切・発注書</h2><div class="grid md-g3">
          <div><label class="f">日勤の締切（当日分の注文・変更・キャンセル）</label>${timeSel('deadline', S.deadline)}</div>
          <div><label class="f">夜勤の締切（当日分）</label>${timeSel('night_deadline', S.night_deadline || '13:00')}</div>
          <div><label class="f">自社名（発注書）</label><input class="input" name="company_name" value="${esc(S.company_name || '')}"></div>
          <div><label class="f">お弁当業者名（発注書）</label><input class="input" name="vendor_name" value="${esc(S.vendor_name || '')}"></div>
          <div><label class="f">締切後の連絡先（社員に表示）</label><input class="input" name="contact" value="${esc(S.contact || '')}" placeholder="例：事務所（内線123）"></div>
          <div><label class="f">締め日（月別集計・マイページの金額）</label><select class="input" name="close_day">${[5, 10, 15, 20, 25].map((d) => `<option value="${d}" ${Number(S.close_day ?? 15) === d ? 'selected' : ''}>毎月${d}日締め</option>`).join('')}<option value="0" ${Number(S.close_day ?? 15) === 0 ? 'selected' : ''}>月末締め</option></select></div></div>
          <button class="btn pri" style="margin-top:10px">保存</button></form>
        <div class="card"><h2>お弁当の価格</h2><p class="small muted" style="margin-top:0">変更後の新しい注文から適用されます（注文済みの金額は変わりません）。</p>
          ${M.types.map((t) => `<div class="it row" style="padding:6px 0;flex-wrap:nowrap"><span class="tdot" style="background:${App.typeColor(t.id).c}"></span><span style="width:120px">${esc(t.name)}</span><input type="number" class="input" data-price="${t.id}" value="${t.price}" style="max-width:140px" inputmode="numeric"><span style="flex:none">円</span></div>`).join('')}
          <button class="btn pri" id="savePrice" style="margin-top:10px">価格を保存</button></div>
        <div class="card"><div class="row between"><div><h2 style="margin:0">部署・届け先</h2><p class="small muted" style="margin:4px 0 0">部署は ${M.depts.filter((d) => d.active).length}件、届け先は ${M.sites.filter((d) => d.active).length}件 登録されています。</p></div><a class="btn pri sm" href="#/admin/depts">部署・届け先を編集</a></div></div>
        <div class="card"><h2>データの控え</h2><p class="small muted" style="margin-top:0">無料プランは自動バックアップがありません。月に1回、先月分をExcelで保存しておくと安心です。従業員・カレンダーも一緒に保存されます。</p>
          <div class="row"><select class="input" id="bkp" style="width:auto">${(() => { const t = L.jst().date; const ym = t.slice(0, 7); const opts = [['m0', `今月（${Number(ym.slice(5))}月）`], ['m1', `先月（${Number(App.addMonth(ym, -1).slice(5))}月）`], ['r3', '直近3か月']]; for (let y = Number(t.slice(0, 4)); y >= 2026; y--) opts.push([`y${y}`, `${y}年（1年分）`]); return opts.map(([v, l], i) => `<option value="${v}" ${i === 1 ? 'selected' : ''}>${l}</option>`).join(''); })()}</select>
          <button class="btn pri" id="bk">📦 Excelで保存</button></div>
          <p class="small muted">1年分は1回で注文の件数（約3万件）だけ読み取りを使います。無料枠は1日5万件なので、1年分の保存は1日1回までにしてください。</p></div>
`;
      $$('.tsel', el).forEach((w) => { const sync = () => { $('input[type=hidden]', w).value = `${$('[data-p=h]', w).value}:${$('[data-p=m]', w).value}`; }; $$('select', w).forEach((x) => x.onchange = sync); });
      $('#sf', el).onsubmit = async (e) => {
        e.preventDefault(); const f = e.target;
        await App.run(() => Store.saveSettings({ deadline: f.deadline.value, deadline_min: L.toMin(f.deadline.value), night_deadline: f.night_deadline.value, night_deadline_min: L.toMin(f.night_deadline.value), company_name: f.company_name.value, vendor_name: f.vendor_name.value, contact: f.contact.value.trim(), close_day: Number(f.close_day.value) }), '保存しました'); render();
      };
      $('#bk', el).onclick = () => App.run(async () => {
        const v = $('#bkp', el).value; const t = L.jst().date; const ym = t.slice(0, 7);
        const [from, to] = v === 'm0' ? [`${ym}-01`, L.monthRange(ym).end] : v === 'm1' ? [`${App.addMonth(ym, -1)}-01`, L.monthRange(App.addMonth(ym, -1)).end] : v === 'r3' ? [`${App.addMonth(ym, -2)}-01`, L.monthRange(ym).end] : [`${v.slice(1)}-01-01`, `${v.slice(1)}-12-31`];
        const [orders, emps, cal] = await Promise.all([Store.ordersRange(from, to), Store.employees(true), Store.calendar(from, to)]);
        const em = new Map(emps.map((e) => [e.id, e]));
        const blob = await L.xlsxBook([
          { name: '注文', headers: ['日付', '社員番号', '氏名', '届け先', '種類', '金額', '状態', '受け取り', 'キャンセル理由', '注文日時'], rows: orders.sort((a, b) => (a.date < b.date ? -1 : 1)).map((o) => [o.date, o.emp, (em.get(o.emp) || {}).name || '', App.site(o.site_id), App.type(o.type_id).name, o.price, o.status === 'active' ? '注文' : 'キャンセル', o.pickup_at || '', o.cancel_reason || '', L.orderedAt(o)]) },
          { name: '従業員', headers: ['社員番号', '氏名', '部署', '届け先', '権限', '状態'], rows: emps.map((e) => [e.id, e.name, App.dept(e.dept_id), App.site(e.site_id), e.role === 'admin' ? '管理者' : '一般', e.active ? '有効' : '無効']) },
          { name: '会社カレンダー', headers: ['日付', '区分', '注文可否', '備考'], rows: Object.values(cal).sort((a, b) => (a.date < b.date ? -1 : 1)).map((c) => [c.date, c.day_type, c.orderable ? '可' : '不可', c.note || '']) },
        ]);
        App.download(blob, `お弁当_データ控え_${from}_${to}.xlsx`);
      }, '保存しました');
      $('#savePrice', el).onclick = async () => {
        for (const i of $$('[data-price]', el)) { const v = Number(i.value); if (!Number.isInteger(v) || v < 0) return App.toast('価格は0以上の整数で入力してください', true); }
        if (!await App.confirm('価格の変更', 'これから受ける注文の価格を変更します。', '変更する')) return;
        await App.run(async () => { for (const i of $$('[data-price]', el)) { const t = M.types.find((x) => x.id === i.dataset.price); if (t.price !== Number(i.value)) await Store.setPrice(t.id, Number(i.value)); } }, '価格を保存しました'); render();
      };
      $$('[data-add]', el).forEach((b) => b.onclick = async () => {
        const col = b.dataset.add; const n = await App.prompt(col === 'sites' ? '届け先の追加' : '部署の追加', '名前', { required: true }); if (!n) return;
        const rows = M[col]; const id = String(Math.max(0, ...rows.map((r) => Number(r.id) || 0)) + 1);
        await App.run(() => Store.saveMaster(col, id, { name: n, sort: rows.length + 1, active: true }), '追加しました'); render();
      });
      $$('[data-rn]', el).forEach((b) => b.onclick = async () => { const [col, id] = b.dataset.rn.split(':'); const n = await App.prompt('名前の変更', '新しい名前', { required: true }); if (n) { await App.run(() => Store.saveMaster(col, id, { name: n }), '変更しました'); render(); } });
      $$('[data-tg]', el).forEach((b) => b.onclick = async () => { const [col, id, v] = b.dataset.tg.split(':'); await App.run(() => Store.saveMaster(col, id, { active: v === '1' }), '変更しました'); render(); });
    };
    await render();
  };
})();
