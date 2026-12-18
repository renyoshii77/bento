/* 日付・締切・注文ルール（画面とデモで共通。本番では同じルールを firestore.rules でも確認） */
'use strict';
const L = {
  // ---------- 日本時間 ----------
  jst(d = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
    const h = p.hour === '24' ? '00' : p.hour;
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${h}:${p.minute}`, min: Number(h) * 60 + Number(p.minute), datetime: `${p.year}-${p.month}-${p.day} ${h}:${p.minute}:${p.second}`, ym: `${p.year}-${p.month}` };
  },
  addDays(date, n) { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); },
  weekday(date) { return new Date(date + 'T00:00:00Z').getUTCDay(); },
  monthRange(ym) { const [y, m] = ym.split('-').map(Number); return { start: `${ym}-01`, end: `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` }; },
  // 締め日（例：15日締め → 「12月分」= 11/16〜12/15）。closeDay が 0 または 31 なら月末締め
  closePeriod(ym, closeDay) {
    const cd = Number(closeDay) || 0;
    if (!cd || cd >= 28) return L.monthRange(ym);
    const [y, m] = ym.split('-').map(Number);
    const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    return { start: `${prev}-${String(cd + 1).padStart(2, '0')}`, end: `${ym}-${String(cd).padStart(2, '0')}` };
  },
  periodOf(date, closeDay) {
    const cd = Number(closeDay) || 0; const ym = date.slice(0, 7);
    if (!cd || cd >= 28 || Number(date.slice(8)) <= cd) return ym;
    let [y, m] = ym.split('-').map(Number); m++; if (m > 12) { m = 1; y++; }
    return `${y}-${String(m).padStart(2, '0')}`;
  },
  periodLabel(ym, closeDay) {
    const p = L.closePeriod(ym, closeDay); const f = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
    return `${Number(ym.slice(0, 4))}年${Number(ym.slice(5))}月分（${f(p.start)}〜${f(p.end)}）`;
  },
  isValidDate(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; },
  toMin(hhmm) { return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)); },
  fromMin(m) { return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; },

  DAY_LABEL: { work: '出勤日', holiday: '休日', public_holiday: '祝日', company_holiday: '会社指定休日', temp_closed: '臨時休業' },
  // 会社カレンダー（全届け先共通）。登録がなければ土日休み
  dayInfo(date, cal) {
    const r = cal && cal[date];
    if (r) return { date, day_type: r.day_type, orderable: !!r.orderable, note: r.note || '', registered: true, label: L.DAY_LABEL[r.day_type] };
    const wd = L.weekday(date); const we = wd === 0 || wd === 6;
    return { date, day_type: we ? 'holiday' : 'work', orderable: !we, note: '', registered: false, label: we ? '休日' : '出勤日' };
  },
  // 勤務（日勤・夜勤）。夜勤は締切が別（初期値13:00）
  SHIFTS: [['day', '日勤'], ['night', '夜勤']],
  shiftOf(o) { return (o && o.shift) === 'night' ? 'night' : 'day'; },
  shiftLabel(s) { return s === 'night' ? '夜勤' : '日勤'; },
  dlMin(S, shift) { return shift === 'night' ? (S.night_deadline_min ?? 780) : S.deadline_min; },
  dlText(S, shift) { return String(shift === 'night' ? (S.night_deadline || '13:00') : S.deadline).replace(/^0/, ''); },
  shiftPassed(date, now, S, shift) { return L.deadlinePassed(date, now, L.dlMin(S, shift)); },
  deadlinePassed(date, now, deadlineMin) {
    if (date < now.date) return true;
    if (date > now.date) return false;
    return now.min >= deadlineMin;
  },
  err(msg) { const e = new Error(msg); e.user = true; return e; },

  // ---------- 注文操作（Store を通して保存） ----------
  // 最後に注文した時刻（キャンセル後に頼み直した注文は、頼み直した時刻）
  orderedAt(o) { const l = (o.log || []).filter((x) => x && (x.action === '注文' || x.action === '管理者が追加') && x.at); return l.length ? l[l.length - 1].at : (o.created_at || ''); },
  logEntry(me, action, extra = {}) { return { at: L.jst().datetime, by: me.name, action, ...extra }; },

  // 社員番号のそろえ方：全角→半角、数字だけなら4桁にそろえる（294・00294 → 0294）
  empNo(s) { const t = String(s || '').normalize('NFKC').trim().toUpperCase(); return /^\d+$/.test(t) ? String(Number(t)).padStart(4, '0') : t; },
  // ログイン時に探す候補（4桁・0なし・入力そのまま）。前に別の書き方で登録した人も入れるように
  empNoAlts(s) { const raw = String(s || '').trim(); const t = raw.normalize('NFKC').toUpperCase(); return [...new Set([L.empNo(raw), /^\d+$/.test(t) ? String(Number(t)) : t, raw])].filter(Boolean); },
  // 名前の照合用：スペース・大文字小文字・アクセント記号（ベトナム語など）を無視する
  // カタカナとひらがな、全角と半角も同じ扱い。「・」や「.」なども無視
  nameKey(s) {
    const ITAIJI = { '𠮷': '吉', '﨑': '崎', '髙': '高', '巢': '巣', '濵': '浜', '濱': '浜', '邊': '辺', '邉': '辺', '齋': '斎', '齊': '斉', '德': '徳', '櫻': '桜', '澤': '沢', '嶋': '島', '廣': '広', '龍': '竜', '眞': '真' };
    s = [...String(s || '')].map((c) => ITAIJI[c] || c).join('');
    return String(s || '').normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').replace(/[đĐ]/g, 'd').toLowerCase()
      .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s　・･.,，、'’\-‐=＝]/g, '');
  },
  // 集計（月別集計・日別などで共通）：keyOf で分けて、種類別回数・回数・金額・キャンセル・未受け取りを数える
  summarize(orders, keyOf, typeIds, today) {
    const map = new Map();
    for (const o of orders) { const k = keyOf(o); if (!map.has(k)) map.set(k, []); map.get(k).push(o); }
    return [...map.entries()].map(([key, list]) => {
      const act = list.filter((o) => o.status === 'active');
      return { key, by: typeIds.map((t) => act.filter((o) => o.type_id === t).length), total: act.length, amount: act.reduce((s, o) => s + o.price, 0), cancelled: list.length - act.length, unpicked: act.filter((o) => !o.pickup_at && o.date < today).length };
    });
  },
  // from〜to に含まれる「YYYY-MM」の一覧
  monthsBetween(from, to) { const out = []; let m = from.slice(0, 7); while (m <= to.slice(0, 7)) { out.push(m); const [y, mm] = m.split('-').map(Number); m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; } return out; },
  async placeOrders(me, { emp, site_id, items, adminOverride, who }) {
    const M = await Store.master(); const now = L.jst();
    const isAdmin = me.role === 'admin' && adminOverride;
    if (!items.length) throw L.err('注文する日付を選択してください');
    const dates = items.map((i) => i.date).sort();
    const cal = await Store.calendar(dates[0], dates[dates.length - 1]);
    const existing = new Map((await Store.ordersOfEmp(emp, [...new Set(dates.map((d) => d.slice(0, 7)))])).map((o) => [o.date, o]));
    for (const it of items) {
      if (!L.isValidDate(it.date)) throw L.err(`日付が不正です：${it.date}`);
      const sh = it.shift === 'night' ? 'night' : 'day';
      if (!isAdmin && L.shiftPassed(it.date, now, M.settings, sh)) throw L.err(`${it.date} の${L.shiftLabel(sh)}は締切（${L.dlText(M.settings, sh)}）を過ぎています。必要な場合は${M.settings.contact || '事務所'}に連絡してください`);
      const di = L.dayInfo(it.date, cal);
      if (!isAdmin && !di.orderable) throw L.err(`${it.date} は${di.label}のため注文できません`);
      const ex = existing.get(it.date);
      if (ex && ex.status === 'active') throw L.err(`${it.date} は既に注文済みです（二重注文はできません）`);
      if (!M.types.find((t) => t.id === String(it.type_id) && t.active)) throw L.err('お弁当の種類が不正です');
    }
    const done = []; const failed = [];
    for (const it of items) {
      const t = M.types.find((x) => x.id === String(it.type_id));
      const ex = existing.get(it.date);
      const action = me.emp === emp ? '注文' : '管理者が追加';
      const person = me.emp === emp ? me : who; // 注文に名前と部署も書いておく（管理者の画面で名簿を読まずに済むように）
      const base = { emp, ...(person && person.name ? { emp_name: person.name, dept_id: person.dept_id || null } : {}), date: it.date, ym: it.date.slice(0, 7), hidden: false, shift: it.shift === 'night' ? 'night' : 'day', site_id: String(site_id), type_id: String(it.type_id), price: t.price, status: 'active', cancel_reason: null, cancelled_at: null, pickup_at: null, pickup_by: null, updated_at: now.datetime };
      try {
        const to = `${t.name}（${L.shiftLabel(base.shift)}）`;
        if (ex) { const le = L.logEntry(me, action, { to }); await Store.updateOrder(ex.id, { ...base, created_at: le.at, log: [...(ex.log || []), le] }); } // キャンセル後の再注文（注文日時と履歴の時刻をそろえる）
        else await Store.createOrder(`${emp}_${it.date}`, { ...base, created_at: now.datetime, created_by: me.emp, log: [L.logEntry(me, action, { to })] });
        done.push({ ...base, type_name: t.name });
      } catch (e) { failed.push(`${it.date}（${e.message}）`); }
    }
    if (failed.length) throw L.err(`${done.length}件は注文できましたが、次の日は失敗しました：${failed.join('、')}`);
    return { created: done, total: done.reduce((s, o) => s + o.price, 0) };
  },

  async changeOrder(me, o, { type_id, site_id, shift, reason }) {
    const M = await Store.master(); const now = L.jst();
    const admin = me.role === 'admin';
    if (o.status !== 'active') throw L.err('キャンセル済みの注文です');
    if (!admin && o.pickup_at) throw L.err('受け取り済みの注文は変更できません');
    const sh0 = L.shiftOf(o); const sh1 = shift ? (shift === 'night' ? 'night' : 'day') : sh0;
    if (!admin && (L.shiftPassed(o.date, now, M.settings, sh0) || L.shiftPassed(o.date, now, M.settings, sh1))) throw L.err('締切を過ぎているため変更できません。管理者に連絡してください');
    const t = M.types.find((x) => x.id === String(type_id || o.type_id));
    const before = M.types.find((x) => x.id === o.type_id);
    const sb = M.sites.find((s) => s.id === o.site_id); const sa = M.sites.find((s) => s.id === String(site_id || o.site_id));
    await Store.updateOrder(o.id, {
      type_id: t.id, site_id: sa.id, shift: sh1, price: t.price, updated_at: now.datetime,
      log: [...(o.log || []), L.logEntry(me, me.emp === o.emp ? '変更' : '管理者が変更', { from: `${before ? before.name : ''}（${sb ? sb.name : ''}・${L.shiftLabel(sh0)}）`, to: `${t.name}（${sa.name}・${L.shiftLabel(sh1)}）`, reason: reason || null })],
    });
  },

  async cancelOrder(me, o, reason) {
    const M = await Store.master(); const now = L.jst();
    if (o.status !== 'active') throw L.err('既にキャンセル済みです');
    if (me.role !== 'admin' && L.shiftPassed(o.date, now, M.settings, L.shiftOf(o))) throw L.err('締切を過ぎているためキャンセルできません。管理者に連絡してください');
    if (me.role !== 'admin' && o.pickup_at) throw L.err('受け取り済みの注文はキャンセルできません');
    await Store.updateOrder(o.id, { status: 'cancelled', cancelled_at: now.datetime, cancel_reason: reason || null, updated_at: now.datetime, log: [...(o.log || []), L.logEntry(me, me.emp === o.emp ? 'キャンセル' : '管理者がキャンセル', { reason: reason || null })] });
  },

  async pickup(me, o) {
    const now = L.jst();
    if (o.status !== 'active') throw L.err('キャンセル済みの注文です');
    if (o.pickup_at) throw L.err('既に受け取りチェック済みです');
    const proxy = me.emp !== o.emp;
    if (!proxy && o.date !== now.date) throw L.err('受け取りチェックは当日の注文のみできます');
    await Store.updateOrder(o.id, { pickup_at: now.datetime, pickup_by: me.emp, updated_at: now.datetime, log: [...(o.log || []), L.logEntry(me, proxy ? '管理者が代理で受け取りチェック' : '受け取りチェック')] });
  },
  async unpickup(me, o) {
    const now = L.jst();
    if (me.emp === o.emp && me.role !== 'admin' && o.date !== now.date) throw L.err('取り消しは当日だけできます');
    await Store.updateOrder(o.id, { pickup_at: null, pickup_by: null, updated_at: now.datetime, log: [...(o.log || []), L.logEntry(me, '受け取りチェックを取消')] });
  },

  // ---------- 取り込み（Excel/CSV） ----------
  parseCsv(text) {
    text = text.replace(/^\uFEFF/, ''); const rows = []; let row = []; let cur = ''; let q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
  },
  async readTable(file) {
    const buf = await file.arrayBuffer();
    if (/\.csv$/i.test(file.name)) {
      let t = new TextDecoder('utf-8').decode(buf);
      if (t.includes('\uFFFD')) { try { t = new TextDecoder('shift_jis').decode(buf); } catch (_) {} } // Excelで保存したCSV
      return L.parseCsv(t);
    }
    if (!/\.xlsx$/i.test(file.name)) throw L.err('.xlsx または .csv ファイルを選んでください（.xls は Excel で .xlsx に保存し直してください）');
    await L.loadExcel();
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
    const ws = wb.worksheets[0]; const rows = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const v = [];
      for (let c = 1; c <= ws.columnCount; c++) {
        const x = row.getCell(c).value;
        if (x instanceof Date) v.push(x.toISOString().slice(0, 10));
        else if (x && typeof x === 'object') v.push(String(x.text ?? x.result ?? (x.richText ? x.richText.map((r) => r.text).join('') : '')));
        else v.push(x == null ? '' : String(x));
      }
      rows.push(v);
    });
    return rows;
  },
  normDate(s) {
    s = String(s || '').trim();
    if (/^\d{5}$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000).toISOString().slice(0, 10); // Excelの日付番号
    const m = s.replace(/[年月/.]/g, '-').replace(/日.*/, '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return null;
    const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return L.isValidDate(d) ? d : null;
  },
  // 区分の言葉 → 種類
  dayTypeOf(w) {
    w = String(w || '').trim();
    for (const [re, t] of [[/臨時/, 'temp_closed'], [/会社|指定|特別休|夏季|年末|年始|盆/, 'company_holiday'], [/祝/, 'public_holiday'], [/休/, 'holiday'], [/出勤|稼働|営業|出社|work/i, 'work']]) if (re.test(w)) return t;
    return null;
  },
  // 会社カレンダーの表を読み取る（1行目に「日付」「区分」の見出し）
  parseCalendarTable(table) {
    const hi = table.findIndex((r) => r.some((c) => /日付|年月日/.test(c)));
    if (hi < 0) throw L.err('「日付」の見出しが見つかりません。テンプレートの形（日付・区分・注文可否・備考）にしてください');
    const head = table[hi].map((h) => String(h).trim());
    const idx = (re) => head.findIndex((h) => re.test(h));
    const ci = { date: idx(/日付|年月日/), type: idx(/区分|種別|稼働|出勤|休/), ord: idx(/注文/), note: idx(/備考|名称|メモ|内容/) };
    if (ci.type < 0) throw L.err('「区分」の見出しが見つかりません（出勤・休日・祝日・会社指定休日・臨時休業 を書く列）');
    return table.slice(hi + 1).map((c, i) => {
      const date = L.normDate(c[ci.date]); const day_type = L.dayTypeOf(c[ci.type]);
      const ow = ci.ord >= 0 ? String(c[ci.ord] || '').trim() : '';
      const errors = [];
      if (!date) errors.push(`日付「${c[ci.date] || ''}」を読めません`);
      if (!day_type) errors.push(`区分「${c[ci.type] || ''}」が分かりません`);
      return { line: hi + i + 2, date, day_type, orderable: ow === '' ? null : /^(○|〇|可|1|yes|true)$/i.test(ow), note: ci.note >= 0 ? String(c[ci.note] || '').trim() : '', errors, use: true };
    }).filter((r) => r.date || r.day_type);
  },

  // 会社でよくある「月ごとのカレンダー表」形式（曜日の見出し＋日付、休日は文字色で表示）を読み取る
  parseGridCalendar(ws, givenRange) {
    const txt = (v) => (v == null ? '' : typeof v === 'object' ? String(v.text ?? v.result ?? (v.richText ? v.richText.map((r) => r.text).join('') : '')) : String(v)).replace(/[\s\u3000]/g, '');
    const KAN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
    const monthOf = (t) => { t = t.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248)); let m = t.match(/^(\d{1,2})月$/); if (m) return Number(m[1]); m = t.match(/^([一二三四五六七八九十]{1,3})月$/); return m ? KAN[m[1]] : null; };
    const W = '日月火水木金土'.split('');
    const headers = []; let firstYear = null; let range = givenRange || null;
    const maxR = ws.rowCount; const maxC = ws.columnCount;
    for (let r = 1; r <= maxR; r++) {
      for (let c = 1; c <= maxC; c++) {
        const t = txt(ws.getCell(r, c).value);
        if (!firstYear) { const y = t.match(/^(20\d{2})年$/); if (y) firstYear = Number(y[1]); }
        const rg = t.match(/(20\d{2})\.(\d{1,2})\.(\d{1,2})[～~〜-](20\d{2})\.(\d{1,2})\.(\d{1,2})/);
        if (rg && !range) range = [`${rg[1]}-${rg[2].padStart(2, '0')}-${rg[3].padStart(2, '0')}`, `${rg[4]}-${rg[5].padStart(2, '0')}-${rg[6].padStart(2, '0')}`];
        if (t === '日' && c + 6 <= maxC && W.every((w, i) => txt(ws.getCell(r, c + i).value) === w)) headers.push({ r, c });
      }
    }
    if (!headers.length || !firstYear) return null;
    // 各ブロックの月（左側の「三月」などの文字）
    for (const h of headers) {
      h.m = null;
      for (let r = h.r + 1; r <= h.r + 7 && !h.m; r++) for (let c = Math.max(1, h.c - 3); c < h.c && !h.m; c++) h.m = monthOf(txt(ws.getCell(r, c).value));
    }
    const blocks = headers.filter((h) => h.m).sort((a, b) => a.c - b.c || a.r - b.r);
    let y = firstYear; let prev = 0; const out = [];
    const red = (a) => /^(FF)?(FF0000|C00000|E26B0A|FF3300)$/i.test(a || '');
    const orange = (a) => /^(FF)?(FFC000|FF9900|ED7D31|F79646)$/i.test(a || '');
    for (const b of blocks) {
      if (prev && b.m < prev) y++;
      prev = b.m;
      const ym = `${y}-${String(b.m).padStart(2, '0')}`;
      for (let r = b.r + 1; r <= b.r + 7; r++) {
        for (let k = 0; k < 7; k++) {
          const cell = ws.getCell(r, b.c + k); const v = cell.value;
          if (typeof v !== 'number' || v < 1 || v > 31) continue;
          const date = `${ym}-${String(v).padStart(2, '0')}`;
          if (!L.isValidDate(date) || L.weekday(date) !== k) continue;
          if (range && (date < range[0] || date > range[1])) continue;
          const col = cell.font && cell.font.color && cell.font.color.argb;
          const fill = cell.fill && cell.fill.pattern === 'solid' && cell.fill.fgColor ? (cell.fill.fgColor.argb || 'theme') : '';
          const off = red(col) || orange(col) || !!fill;
          const weekend = k === 0 || k === 6;
          if (off && !weekend) out.push({ date, day_type: red(col) ? 'public_holiday' : 'company_holiday', orderable: false, note: '' });
          else if (!off && weekend) out.push({ date, day_type: 'work', orderable: true, note: k === 6 ? '土曜出勤' : '日曜出勤' });
        }
      }
    }
    return { rows: out.map((x, i) => ({ ...x, line: i + 1, errors: [], use: true })), range };
  },
  async readCalendarFile(file) {
    if (/\.xlsx$/i.test(file.name) && await L.loadExcel().then(() => true, () => false)) {
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
      // 期間（例「2026.3.16～2027.3.15」）がどこかのシートに書いてあれば、その範囲だけ取り込む
      let range = null;
      for (const ws of wb.worksheets) ws.eachRow((row) => row.eachCell((c) => {
        const t = String(c.value && typeof c.value === 'object' ? (c.value.text ?? c.value.result ?? '') : c.value ?? '');
        const m = t.match(/(20\d{2})\.(\d{1,2})\.(\d{1,2})\s*[～~〜-]\s*(20\d{2})\.(\d{1,2})\.(\d{1,2})/);
        if (m && !range) range = [`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, `${m[4]}-${m[5].padStart(2, '0')}-${m[6].padStart(2, '0')}`];
      }));
      for (const ws of wb.worksheets) {
        const g = L.parseGridCalendar(ws, range);
        if (g && g.rows.length) return { ...g, kind: 'grid', sheet: ws.name };
      }
    }
    return { rows: L.parseCalendarTable(await L.readTable(file)), kind: 'list' };
  },

  // ---------- 出力 ----------
  csv(headers, rows) {
    const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return '﻿' + [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
  },
  // Excel機能（約1MB）は使う時だけ読み込む
  loadExcel() {
    if (window.ExcelJS) return Promise.resolve();
    if (!L._xl) L._xl = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js'; s.onload = () => res(); s.onerror = () => { L._xl = null; rej(L.err('Excel機能を読み込めませんでした（通信環境を確認してください）')); }; document.head.appendChild(s); });
    return L._xl;
  },
  // 複数シートのExcel（データの控え用）
  async xlsxBook(sheets) {
    await L.loadExcel();
    const wb = new ExcelJS.Workbook();
    for (const { name, headers, rows } of sheets) {
      const ws = wb.addWorksheet(name.slice(0, 31)); const h = ws.addRow(headers); h.font = { bold: true };
      rows.forEach((r) => ws.addRow(r)); ws.columns.forEach((c, i) => { c.width = Math.max(10, Math.min(30, String(headers[i] || '').length * 2 + 4)); }); ws.views = [{ state: 'frozen', ySplit: 1 }];
    }
    return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  },
  // 名簿（社員番号・氏名・権限）を読み取る
  parseEmployeeTable(rows) {
    const hi = rows.findIndex((r) => r.some((c) => /社員番号/.test(c)) && r.some((c) => /氏名|名前/.test(c)));
    if (hi < 0) throw L.err('1行目に「社員番号」「氏名」の見出しがある表にしてください');
    const H = rows[hi]; const ci = (re) => H.findIndex((c) => re.test(c));
    const cNo = ci(/社員番号/); const cNm = H.findIndex((c) => /氏名|名前/.test(c) && !/ローマ|別/.test(c)); const cAl = ci(/ローマ|別の書き方|別名|英語/); const cRl = ci(/権限/); const cDp = ci(/部署/);
    const seen = new Set();
    return rows.slice(hi + 1).filter((r) => r.some((c) => String(c).trim())).map((r, i) => {
      const no = L.empNo(r[cNo]); const name = String(r[cNm] || '').trim().replace(/　/g, ' ');
      const role = cRl >= 0 && /管理/.test(r[cRl] || '') ? 'admin' : 'user'; const errors = [];
      if (!/^[A-Za-z0-9_-]+$/.test(no)) errors.push('社員番号は英数字'); if (!name) errors.push('氏名がない');
      if (seen.has(no)) errors.push('表の中で重複'); seen.add(no);
      const alias = cAl >= 0 ? String(r[cAl] || '').trim() : '';
      const dept_name = cDp >= 0 ? String(r[cDp] || '').trim() : '';
      return { line: hi + i + 2, emp_no: no, name, alias, role, dept_name, errors };
    });
  },
  async xlsx(sheetName, headers, rows) {
    await L.loadExcel();
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(sheetName.slice(0, 31));
    const h = ws.addRow(headers); h.font = { bold: true };
    h.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F0EC' } }; });
    rows.forEach((r) => ws.addRow(r));
    ws.columns.forEach((c, i) => { c.width = Math.max(10, Math.min(30, String(headers[i] || '').length * 2 + 4)); });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  },
};
