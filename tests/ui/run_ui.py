"""お弁当発注 画面テスト（テストモードで実際にボタンを押して確かめる。本番のデータには触れない）
使い方: python3 -m http.server 8766 を起動してから  python3 tests/ui/run_ui.py
"""
import sys, os
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://localhost:8766')
R = []
def rec(name, ok, detail=''):
    R.append((name, ok, detail)); print(('✔' if ok else '✖'), name, ('— ' + str(detail)) if detail else '', flush=True)

DEVICE = os.environ.get('DEVICE')  # 例: 'Pixel 7'（Androidのスマホを再現）
def start(b, who='tA', vw=(390, 844)):
    if DEVICE:
        d = dict(p.devices[DEVICE]); pg = b.new_context(**d).new_page()
    else:
        pg = b.new_page(viewport={'width': vw[0], 'height': vw[1]})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE + '/?test'); pg.wait_for_timeout(800)
    pg.evaluate("()=>{try{Store.reset()}catch(e){}; try{localStorage.removeItem('bento_menu_clean')}catch(e){}}"); pg.reload(); pg.wait_for_timeout(800)
    pg.click('#' + who); pg.wait_for_timeout(800)
    return pg, errs

def go(pg, path, wait=800): pg.evaluate(f"()=>App.go('{path}')"); pg.wait_for_timeout(wait)
def close_modals(pg): pg.evaluate("()=>document.querySelectorAll('.modal-bg').forEach(m=>m.remove())")

XSS = '<img src=x onerror="window.__x=(window.__x||0)+1">テスト'
with sync_playwright() as p:
    b = p.webkit.launch() if os.environ.get('BROWSER') == 'webkit' else p.chromium.launch()  # webkit = iPhoneのSafariと同じエンジン

    # 1. 全画面：開いてボタンを押してもエラーが出ない・横にはみ出さない
    for who, pages in [('tA', ['/home','/order','/menu','/mypage','/history','/pickup','/profile','/password','/admin','/admin/daily','/admin/sheet','/admin/monthly','/admin/employees','/admin/calendar','/admin/menus','/admin/depts','/admin/settings']),
                       ('tU', ['/home','/order','/menu','/mypage','/history','/pickup','/profile','/password'])]:
        for vw in ([(0, 0)] if DEVICE else [(360, 740), (390, 844), (1366, 768)]):
            pg, errs = start(b, who, vw)
            if who == 'tA':
                pg.evaluate("async(x)=>{ await Store.createEmployee({emp_no:'0999',name:x,alias:x,role:'user',site_id:'1'},'abcd').catch(()=>{}); const t=L.jst().date; await L.placeOrders(Store.me(),{emp:'0999',site_id:'1',items:[{date:t,type_id:'1'},{date:L.addDays(t,1),type_id:'2',shift:'night'}],adminOverride:true}).catch(()=>{}); }", XSS)
            over = []; pressed = 0
            for path in pages:
                go(pg, path, 600)
                if pg.evaluate("()=>document.documentElement.scrollWidth>window.innerWidth+1"): over.append(path)
                skip = ['ログアウト','やめる','最初に戻す','削除','取消','無効化','キャンセル','消す','全部','再登録','有効化','Excel','CSV','印刷','アップロード','写真','保存','反映','登録','変更する']
                n = pg.locator('main button:visible').count()
                for i in range(min(n, 20)):
                    bt = pg.locator('main button:visible').nth(i)
                    try: label = bt.inner_text(timeout=400).strip()
                    except Exception: continue
                    if not label or any(s in label for s in skip): continue
                    try: bt.click(timeout=1200); pressed += 1
                    except Exception: pass
                    pg.wait_for_timeout(150); close_modals(pg)
                    if pg.evaluate("()=>location.hash") != '#' + path: go(pg, path, 400)
            tag = f"{'管理者' if who == 'tA' else '一般'} {DEVICE or str(vw[0]) + 'px'}"
            rec(f'{tag}：全画面でボタンを押してもエラーなし', not errs, f'{pressed}個押した ' + '; '.join(errs[:2]))
            rec(f'{tag}：横にはみ出す画面なし', not over, ','.join(over))
            if who == 'tA': rec(f'{tag}：名前に仕込んだスクリプトが動かない', pg.evaluate("()=>window.__x||0") == 0)
            pg.close()

    def section(name, fn):
        try: fn()
        except Exception as ex: rec(name + '（途中で止まった）', False, str(ex).splitlines()[0][:150])
    # 2. 日別注文者一覧：締切後に 取消・変更・代理チェック が効く
    def s58():
        pg, errs = start(b)
        pg.evaluate("async()=>{ await Store.saveSettings({deadline_min:0, night_deadline_min:0}); await Store.master(true); }")
        t = pg.evaluate("()=>L.jst().date"); go(pg, f'/admin/daily?date={t}', 1200)
        q = lambda js: pg.evaluate(f"async()=>{{const os=await Store.ordersRange('{t}','{t}'); {js} }}")
        oid = pg.locator('button[data-a="cancel"]:visible').first.get_attribute('data-id')
        pg.locator('button[data-a="cancel"]:visible').first.click(); pg.wait_for_timeout(300)
        pg.locator('.modal textarea').first.fill('誤発注'); pg.locator('.modal button[data-a="ok"]').click(); pg.wait_for_timeout(700)
        rec('締切後：管理者が「取消」で取り消せる', q(f"return os.find(o=>o.id==='{oid}').status") == 'cancelled')
        oid2 = pg.locator('button[data-a="edit"]:visible').first.get_attribute('data-id')
        before = q(f"return os.find(o=>o.id==='{oid2}').type_id")
        pg.locator('button[data-a="edit"]:visible').first.click(); pg.wait_for_timeout(300)
        new = '1' if before != '1' else '2'; pg.select_option('#et', new); pg.locator('.modal button[data-a="ok"]').click(); pg.wait_for_timeout(700)
        after = q(f"const o=os.find(o=>o.id==='{oid2}'); return [o.type_id,o.price]")
        rec('締切後：管理者が「変更」で種類と金額を変えられる（受け取り済みでも）', after[0] == new, after)
        if pg.locator('button[data-a="pick"]:visible').count():
            n0 = pg.locator('button[data-a="pick"]:visible').count()
            pg.locator('button[data-a="pick"]:visible').first.click(); pg.wait_for_timeout(300); pg.locator('.modal button[data-a="ok"]').click(); pg.wait_for_timeout(700)
            rec('管理者の「代理チェック」が効く', pg.locator('button[data-a="pick"]:visible').count() == n0 - 1)
        rec('日別一覧：キャンセルした人は最初は出ない', 'キャンセル 1件は非表示' in pg.locator('#sum').inner_text())
        pg.check('#f_showcx'); pg.wait_for_timeout(300)
        rec('日別一覧：「キャンセルした人も出す」で出る', pg.locator('#tbl >> text=✕ 取消').count() >= 1)
        # キャンセルだけの人（架空の「取消花子」）を作って、月別集計に出ないことを確かめる
        pg.evaluate("""async()=>{ await Store.createEmployee({emp_no:'0998',name:'取消花子',role:'user',site_id:'1'},'abcd').catch(()=>{});
          let d=L.addDays(L.jst().date,1); while([0,6].includes(L.weekday(d))) d=L.addDays(d,1);
          await L.placeOrders(Store.me(),{emp:'0998',site_id:'1',items:[{date:d,type_id:'1'}],adminOverride:true});
          const o=(await Store.ordersOfEmp('0998')).find(x=>x.date===d); await L.cancelOrder(Store.me(),o,'test'); }""")
        go(pg, '/admin/monthly', 1000)
        for _ in range(3):
            if '集計中' in pg.locator('main').inner_text(): break
            pg.locator('main button:visible', has_text='›').first.click(); pg.wait_for_timeout(700)
        txt = pg.locator('main').inner_text()
        rec('月別集計：キャンセルだけの人は出ない', '集計中' in txt and '取消花子' not in txt)
        rec('ここまでエラーなし', not errs, '; '.join(errs[:2])); pg.close()

    section('日別注文者一覧', s58)
    # 3. 注文ボタンの連打で確認画面も注文も1つだけ
    def s95():
        pg, errs = start(b, 'tU'); go(pg, '/order', 900)
        oneline = pg.evaluate("()=>[...document.querySelectorAll('#defType button')].every(b=>{const n=[...b.childNodes].find(x=>x.nodeType===3&&x.textContent.trim()); if(!n) return true; const r=document.createRange(); r.selectNodeContents(n); const rs=[...r.getClientRects()].map(x=>Math.round(x.top)); return new Set(rs).size<=1;})")
        rec('お弁当の名前（ご飯大盛りなど）が1段に収まる', oneline)
        picked = False
        for month in range(2):  # 月末で今月に注文できる日が残っていなければ、翌月で試す
            if month: pg.click('#next'); pg.wait_for_timeout(900)
            cells = pg.locator('.day[data-date]')
            for i in range(cells.count()):
                try:
                    cells.nth(i).click(timeout=600); pg.wait_for_timeout(120)
                    if pg.locator('#goConfirm').count(): picked = True; break
                    close_modals(pg)
                except Exception: pass
            if picked: break
        if picked:
            cnt = lambda: pg.evaluate("async()=>(await Store.ordersOfEmp(Store.me().emp)).filter(o=>o.status==='active').length")
            c0 = cnt(); pg.evaluate("()=>{const b=document.querySelector('#goConfirm'); for(let i=0;i<5;i++) b.click();}"); pg.wait_for_timeout(400)
            rec('注文ボタン5回連打で確認画面は1つ', pg.locator('.modal-bg').count() == 1)
            pg.evaluate("()=>{const b=document.querySelector('.modal-bg [data-a=ok]'); for(let i=0;i<5;i++) b&&b.click();}"); pg.wait_for_timeout(1200)
            rec('確定ボタン5回連打でも注文は1件', cnt() - c0 == 1, f'{c0}→{cnt()}')
        else: rec('注文できる日が見つかった', False)
        pg.close()

    section('注文の連打', s95)
    # 4. メニュー担当：メニュー表登録だけ開ける
    def s115():
        pg, errs = start(b); pg.evaluate("async()=>{ await Store.updateEmployee('E0001',{menu_editor:true}); }")
        pg.evaluate("()=>{App.logout()}"); pg.click('.modal [data-a=ok]'); pg.wait_for_timeout(700); pg.click('#tU'); pg.wait_for_timeout(900)
        pg.click('.menubtn'); pg.wait_for_timeout(300)
        rec('メニュー担当：☰にメニュー表登録だけ出る', pg.locator('nav.side a[href="#/admin/menus"]').count() == 1 and pg.locator('nav.side a[href="#/admin/employees"]').count() == 0)
        pg.evaluate("()=>document.body.classList.remove('navopen')")
        go(pg, '/admin/employees'); rec('メニュー担当：他の管理画面はホームに戻される', pg.evaluate("()=>location.hash") in ('#/home', ''))
        pg.close()

    section('メニュー担当', s115)
    # 5. 古いメニューの自動削除・カレンダー未登録の知らせ
    def s126():
        pg, errs = start(b)
        pg.evaluate("""async()=>{ const t=L.jst().date; const bl=new Blob(['x'],{type:'image/png'});
          await Store.uploadMenu({date_from:L.addDays(t,-19),date_to:L.addDays(t,-15),title:'old'},bl); await Store.uploadMenu({date_from:L.addDays(t,-20),date_to:L.addDays(t,-14),title:'recent'},bl); await Store.uploadMenu({date_from:t,date_to:L.addDays(t,6),title:'now'},bl);
          for (const d of Object.keys(await Store.calendar('2000-01-01','2100-12-31'))) await Store.setCalendarDay(d,null);
          localStorage.removeItem('bento_menu_clean'); }""")
        go(pg, '/admin/settings', 300); go(pg, '/home', 1500)
        titles = pg.evaluate("async()=>(await Store.menus()).map(m=>m.title)")
        rec('最後の日から2週間を過ぎたメニュー表は自動で消え、ちょうど14日のものと今週分は残る', 'old' not in titles and 'recent' in titles and 'now' in titles, titles)
        rec('会社カレンダー未登録の知らせが出る', '会社カレンダー' in pg.locator('#calWarn').inner_text())
        rec('ここまでエラーなし（メニュー・カレンダー）', not errs, '; '.join(errs[:2])); pg.close()
    section('メニュー・カレンダー', s126)
    # 6. PCの左メニュー：下の方を選んでも先頭に戻らない
    def s_side():
        pg, errs = start(b, 'tA', (1366, 500))
        pg.evaluate("()=>{document.querySelector('nav.side').scrollTop=9999}"); pg.wait_for_timeout(200)
        before = pg.evaluate("()=>document.querySelector('nav.side').scrollTop")
        pg.click('nav.side a[href="#/admin/employees"]'); pg.wait_for_timeout(900)
        after = pg.evaluate("()=>document.querySelector('nav.side').scrollTop")
        rec('PC左メニュー：選んでも先頭に戻らない', before > 0 and before - after <= 20 and pg.evaluate("()=>App.route().path") == '/admin/employees', f'{before}→{after}')
        pg.close()
    if not DEVICE: section('PC左メニュー', s_side)
    # 7. キャンセル後に頼み直した注文は、日別注文者一覧に頼み直した時刻が出る
    def s_reorder():
        pg, errs = start(b, 'tA', (1366, 768))
        r = pg.evaluate("""async()=>{ await Store.createEmployee({emp_no:'0998',name:'サンプル ハナコ',alias:'',role:'user',site_id:'1'},'abcd').catch(()=>{});
          const d=L.addDays(L.jst().date,1); const who={name:'サンプル ハナコ',dept_id:'1'};
          await L.placeOrders(Store.me(),{emp:'0998',site_id:'1',items:[{date:d,type_id:'1'}],adminOverride:true,who});
          let o=(await Store.ordersRange(d,d)).find(x=>x.emp==='0998'); await L.cancelOrder(Store.me(),o,'テスト');
          await L.placeOrders(Store.me(),{emp:'0998',site_id:'1',items:[{date:d,type_id:'1'}],adminOverride:true,who});
          o=(await Store.ordersRange(d,d)).find(x=>x.emp==='0998'); const okNew=o.status==='active' && o.created_at===L.orderedAt(o);
          await Store.updateOrder(o.id,{created_at:'2026-01-01 00:00:00'});  // 直す前の古い注文と同じ状態にする
          return {d, okNew, at:L.orderedAt(o).slice(5,16)}; }""")
        go(pg, f"/admin/daily?date={r['d']}", 1200)
        txt = pg.locator('#main').inner_text()
        rec('キャンセル後の頼み直し：注文日時が新しくなり、前からある注文も一覧に頼み直した時刻が出る', r['okNew'] and r['at'] in txt and '01-01 00:00' not in txt, r)
        rec('ここまでエラーなし（頼み直し）', not errs, '; '.join(errs[:2])); pg.close()
    section('頼み直し', s_reorder)
    # 8. 受け取り忘れの通知：ホームとマイページでオン・オフできる（テストモードでは本物の通知は送らない）
    def s_push():
        pg, errs = start(b, 'tU')
        go(pg, '/home', 1000)
        card = pg.locator('#pushCard').count() == 1
        pg.click('#pushOn'); pg.wait_for_timeout(900)
        on = pg.evaluate("()=>Store.pushState()") == 'on' and pg.locator('#pushCard').count() == 0
        pg.evaluate("()=>Store.logout()"); pg.wait_for_timeout(700); pg.click('#tU'); pg.wait_for_timeout(900)
        keep = pg.evaluate("()=>Store.pushState()") == 'on'
        go(pg, '/mypage', 1000)
        txt = pg.locator('#pushBox').inner_text()
        pg.click('#pushOff2'); pg.wait_for_timeout(800)
        off = pg.evaluate("()=>Store.pushState()") == 'off' and pg.locator('#pushOn2').count() == 1
        go(pg, '/home', 1000); pg.click('#pushLater'); pg.wait_for_timeout(300)
        later = pg.locator('#pushCard').count() == 0
        go(pg, '/mypage', 500); go(pg, '/home', 1000); later = later and pg.locator('#pushCard').count() == 0
        rec('通知：ホームの案内からオンにでき、マイページでオフにできる・「今はしない」で案内が消える', card and on and 'オンになっています' in txt and off and later, dict(card=card, on=on, off=off, later=later))
        rec('通知：しばらく使わず自動でログアウトしても、オンのまま（毎回押さなくてよい）', keep)
        go(pg, '/mypage', 800); pg.click('#pushOn2'); pg.wait_for_timeout(700)
        pg.click('button:has-text("ログアウト")'); pg.wait_for_timeout(300); msg = pg.inner_text('.modal'); pg.click('.modal [data-a=no]'); pg.wait_for_timeout(500)
        stay = pg.evaluate("()=>!!App.me && Store.pushState()") == 'on' and pg.locator('.modal').count() == 0
        go(pg, '/home', 700); pg.click('.menubtn'); pg.wait_for_timeout(400); pg.click('nav.side a:has-text("ログアウト")'); pg.wait_for_timeout(300)
        top = pg.evaluate("()=>{const b=document.querySelector('.modal [data-a=ok]').getBoundingClientRect();const e=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return !!e&&e.dataset.a==='ok'}")
        rec('ログアウト：確認が出て、通知もオフになると書いてある・「戻る」ならログインも通知もそのまま', '通知もオフ' in msg and stay and top, dict(msg=msg[:60], stay=stay, top=top))
        pg.click('.modal [data-a=ok]'); pg.wait_for_timeout(700); pg.click('#tU'); pg.wait_for_timeout(900)
        rec('通知：自分で「ログアウト」を押した時はオフになる', pg.evaluate("()=>Store.pushState()") == 'off')
        pg.evaluate("()=>{App.logout()}"); pg.wait_for_timeout(300); m2 = pg.inner_text('.modal'); pg.click('.modal [data-a=ok]'); pg.wait_for_timeout(700)
        rec('ログアウト：通知がオフの人には通知の話を出さない・押せばログイン画面に戻る', '通知' not in m2 and pg.locator('#tU').count() == 1, m2[:60])
        rec('ここまでエラーなし（通知）', not errs, '; '.join(errs[:2])); pg.close()
    section('通知', s_push)
    # 9. 管理者の従業員一覧：通知をオンにしている人に🔔が付き、「通知オンの人」で絞れる
    def s_pushmark():
        pg, errs = start(b, 'tU')
        emp = pg.evaluate("async()=>{ await Store.pushOn(); return Store.me().emp }")
        pg.evaluate("()=>Store.logout()"); pg.wait_for_timeout(700); pg.click('#tA'); pg.wait_for_timeout(900)  # 自動ログアウトと同じ（通知はオンのまま）
        go(pg, '/admin/employees', 1200)
        pg.select_option('#fs', 'push'); pg.wait_for_timeout(800)
        txt = pg.locator('#main').inner_text()
        rec('従業員一覧：通知オンの人に🔔が付き、絞り込みでその人だけ出る', ('🔔' in txt) and (emp in txt) and pg.locator('#fs option[value=push]').inner_text().startswith('通知オンの人'), emp)
        rec('ここまでエラーなし（通知オンの印）', not errs, '; '.join(errs[:2])); pg.close()
    if not DEVICE: section('通知オンの印', s_pushmark)
    # 10. 管理者のホーム：前の日を選んでも、受け取りの印（✔ 時刻）が出る
    def s_pastpick():
        pg, errs = start(b, 'tA')
        y = pg.evaluate("""async()=>{ const y=L.addDays(L.jst().date,-1); const me=Store.me();
          await L.placeOrders(me,{emp:me.emp,site_id:'1',items:[{date:y,type_id:'1'}],adminOverride:true,who:{name:me.name,dept_id:me.dept_id||'1'}});
          const o=(await Store.ordersRange(y,y)).find(x=>x.emp===me.emp); await Store.updateOrder(o.id,{pickup_at:y+' 12:10:00',pickup_by:me.emp}); return y; }""")
        go(pg, '/home', 1200)
        pg.click('[data-mv="-1"]'); pg.wait_for_timeout(1200)
        pg.click('#phoneBox details.site summary'); pg.wait_for_timeout(400)
        txt = pg.locator('#phoneBox').inner_text()
        rec('管理者のホーム：前の日でも受け取りの印（✔ 12:10）が出る', '✔ 12:10' in txt and '受け取り 1/' in txt, y)
        rec('ここまでエラーなし（前の日の受け取り）', not errs, '; '.join(errs[:2])); pg.close()
    section('前の日の受け取り', s_pastpick)
    # 11. 電波がない時：上に知らせが出て、つながったら消える。読み込みが長いと「もう一度読み込む」が出る
    def s_net():
        pg, errs = start(b, 'tU')
        go(pg, '/home', 800)
        pg.context.set_offline(True); pg.wait_for_timeout(500)
        shown = pg.locator('#netBanner').count() == 1 and '電波がありません' in pg.locator('#netBanner').inner_text()
        pg.context.set_offline(False); pg.wait_for_timeout(500)
        gone = pg.locator('#netBanner').count() == 0
        rec('電波が切れると上に「電波がありません」が出て、つながると消える', shown and gone, dict(shown=shown, gone=gone))
        pg.evaluate("()=>{ App.$('#main').innerHTML='<p class=\"muted\">読み込み中…</p>'; App.slowCheck(); }")
        note = pg.locator('#slowNote').count() == 1 and '電波が弱い' in pg.locator('#slowNote').inner_text()
        pg.click('#slowRetry'); pg.wait_for_timeout(900)
        back = pg.locator('#slowNote').count() == 0 and '読み込み中' not in pg.locator('#main').inner_text()
        rec('読み込みが長い時は「電波が弱いようです」と「もう一度読み込む」が出て、押すと読み直す', note and back, dict(note=note, back=back))
        rec('ここまでエラーなし（電波）', not errs, '; '.join(errs[:2])); pg.close()
    section('電波', s_net)
    # 12. 見た目の改善：従業員は「編集・その他」だけ／カレンダーは特別な日だけ／締切は24時間で選ぶ／受け取り後の大きな表示／PCの上に日付
    def s_visual():
        pg, errs = start(b, 'tA')
        go(pg, '/admin/employees', 1000)
        row_btns = pg.evaluate("()=>[...document.querySelectorAll('#main [data-pw],#main [data-off],#main [data-on],#main [data-rm]')].filter(x=>x.offsetParent).length")
        eds = pg.locator('#main [data-ed]:visible')
        target = pg.evaluate("()=>{ const b=[...document.querySelectorAll('#main [data-ed]')].find(x=>x.offsetParent && x.dataset.ed!==App.me.emp); return b? b.dataset.ed : null }")
        oneline = pg.evaluate("()=>[...document.querySelectorAll('.mlist .it')].filter(x=>x.offsetParent).every(it=>{ const bt=it.querySelector('[data-ed]'); const nm=it.querySelector('b'); return bt && bt.getBoundingClientRect().top < nm.getBoundingClientRect().bottom + 30 })")
        if pg.locator('.mlist .it:visible').count(): rec('従業員（スマホ）：「編集・その他」は名前の右に並ぶ（1人分が短い）', oneline)
        pg.click(f'#main [data-ed="{target}"]:visible'); pg.wait_for_timeout(500)
        inmodal = pg.evaluate("()=>[...document.querySelectorAll('.modal [data-x]')].map(x=>x.textContent)")
        rec('従業員一覧のボタンは「編集・その他」だけ、パスワード再登録・無効化は編集画面の中', row_btns == 0 and eds.count() > 0 and 'パスワード再登録' in inmodal and ('無効化' in inmodal or '有効化' in inmodal), dict(row=row_btns, modal=inmodal))
        pg.click('.modal [data-x="pw"]'); pg.wait_for_timeout(400)
        conf = pg.locator('.modal').last.inner_text()
        rec('編集画面の「パスワード再登録」を押すと、確認が出る（すぐには消さない）', 'パスワード再登録' in conf and '使えなくします' in conf, conf[:40])
        close_modals(pg)
        # カレンダー：平日の普通の日は空白、休みと土日の出勤だけ書く
        go(pg, '/admin/calendar', 1000)
        cal = pg.evaluate("""()=>{ const r={weekdayWork:0,written:0,hol:0}; document.querySelectorAll('.cal .day[data-date]').forEach(d=>{ const w=new Date(d.dataset.date+'T00:00:00').getDay(); const st=d.querySelector('.st').textContent.trim(); if(!d.classList.contains('hol') && w>0 && w<6 && st==='') r.weekdayWork++; if(!d.classList.contains('hol') && w>0 && w<6 && st==='出勤') r.written++; if(d.classList.contains('hol') && st) r.hol++; }); return r }""")
        rec('会社カレンダー：平日のふつうの出勤日は何も書かず、休みの日には書いてある', cal['weekdayWork'] > 0 and cal['written'] == 0 and cal['hol'] > 0, cal)
        # 設定：時刻を24時間で選んで保存
        go(pg, '/admin/settings', 1000)
        hours = pg.evaluate("()=>[...document.querySelectorAll('.tsel')[0].querySelectorAll('[data-p=h] option')].map(o=>o.value)")
        pg.locator('.tsel').nth(0).locator('[data-p=h]').select_option('09'); pg.locator('.tsel').nth(0).locator('[data-p=m]').select_option('45')
        pg.click('#sf button.pri'); pg.wait_for_timeout(900)
        saved = pg.evaluate("async()=>{ const M=await Store.master(true); return [M.settings.deadline, M.settings.deadline_min] }")
        rec('設定：締切の時刻は 00〜23 の24時間で選べて、09:45 が保存される', len(hours) == 24 and hours[13] == '13' and saved == ['09:45', 585], dict(n=len(hours), saved=saved))
        pg.evaluate("async()=>{ await Store.saveSettings({deadline:'08:30',deadline_min:510}); await Store.master(true); }")
        go(pg, '/admin/daily', 1200)
        cv = pg.locator('.dcards .dcard:visible').count(); tv = pg.locator('#tbl table:visible').count()
        if pg.evaluate("()=>innerWidth") < 700: rec('日別注文者一覧（スマホ）：1人1枚のカードで出て、横長の表は出ない', cv > 0 and tv == 0, dict(cards=cv, table=tv))
        else: rec('日別注文者一覧（タブレット以上）：表で出て、カードは出ない', cv == 0 and tv == 1, dict(cards=cv, table=tv, dev=DEVICE))
        go(pg, '/admin', 1200)
        rec('ダッシュボード：業者に伝える数は出さず、ホームへの案内がある', pg.locator('#main .card.phone').count() == 0 and 'ホームに出ています' in pg.locator('#main').inner_text())
        pg.close()
        # PC：上の帯に今日の日付。スマホでは出さない
        pg2, errs2 = start(b, 'tA', (1366, 768))
        dt = pg2.locator('.topbar .tdate'); today = pg2.evaluate("()=>{ const d=L.jst().date; return Number(d.slice(5,7))+'月'+Number(d.slice(8))+'日' }")
        wide = pg2.evaluate("()=>innerWidth") >= 900  # 機種を再現している時は画面の幅が機種のものになる
        if wide: rec('PCの上の帯に今日の日付が出る', dt.is_visible() and today in dt.inner_text(), dt.inner_text())
        else: rec('幅の狭い機種では上の帯の日付は出さない', not dt.is_visible() and today in dt.inner_text(), DEVICE)
        go(pg2, '/admin/employees', 1000)
        n2 = pg2.evaluate("()=>[...document.querySelectorAll('#main [data-pw],#main [data-off],#main [data-on],#main [data-rm]')].filter(x=>x.offsetParent).length")
        e2 = pg2.locator('#main [data-ed]:visible').count()
        rec('広い画面の従業員の表も、ボタンは「編集・その他」だけ', n2 == 0 and e2 > 0, dict(row=n2, ed=e2))
        pg2.close()
        pg3, errs3 = start(b, 'tU')
        rec('スマホでは上の帯の日付は出さない（名前が切れないように）', not pg3.locator('.topbar .tdate').is_visible())
        # 受け取り後：大きな「✔ HH:MM 受け取り済み」
        pg3.evaluate("""async()=>{ const me=App.me; const d=L.jst().date; let o=(await Store.ordersRange(d,d)).find(x=>x.emp===me.emp && x.status==='active');
          if(!o){ await L.placeOrders(me,{emp:me.emp,site_id:'1',items:[{date:d,type_id:'1'}],adminOverride:true,who:{name:me.name,dept_id:me.dept_id||'1'}}); o=(await Store.ordersRange(d,d)).find(x=>x.emp===me.emp && x.status==='active'); }
          if(o.pickup_at) await Store.updateOrder(o.id,{pickup_at:null,pickup_by:null}); }""")
        go(pg3, '/pickup', 1000)
        what = pg3.evaluate("()=>{ const t=document.querySelector('.pkwhat .pkt'); return t? [t.textContent, parseFloat(getComputedStyle(t).fontSize)] : null }")
        rec('受け取り確認：自分のお弁当の種類が大きく出る（取り間違い防止）', bool(what) and what[0] and what[1] >= 28, what)
        pg3.click('#pk'); pg3.wait_for_timeout(1000)
        big = pg3.locator('.pkdone .pkbig')
        import re as _re
        rec('受け取りを押すと、大きく「✔ 時刻 受け取り済み」と出る', big.count() == 1 and bool(_re.match(r'^✔ \d\d:\d\d 受け取り済み$', big.inner_text().strip())), big.inner_text() if big.count() else '')
        go(pg3, '/history', 1000)
        h = pg3.evaluate("()=>{ const it=[...document.querySelectorAll('#main .list .it')]; return [it.length, it.filter(x=>x.querySelector('details')).length] }")
        rec('注文履歴：変更のない注文には「変更履歴」を出さない', h[0] > 0 and h[1] < h[0], h)
        go(pg3, '/menu', 1000)
        rec('メニュー表：まだない時は「まだです」の表示', pg3.locator('#main .empty').count() >= 1 or pg3.locator('#main img').count() >= 1)
        go(pg3, '/mypage', 1000)
        first = pg3.evaluate("()=>document.querySelector('#main .card').innerText.slice(0,40)")
        rec('マイページ：一番上は今月の金額、自分の情報は下', '分' in first and '氏名' not in first and pg3.locator('#main dl.kv').count() == 1, first)
        rec('ここまでエラーなし（見た目の改善）', not (errs + errs2 + errs3), '; '.join((errs + errs2 + errs3)[:2])); pg3.close()
    section('見た目の改善', s_visual)

    # 13. 長い名前の人がいても崩れない／字の濃さ
    def s_long():
        pg, errs = start(b, 'tA')
        name = 'マリア クリスティーナ サントス デラクルス'
        pg.evaluate("""async(name)=>{ await Store.createEmployees([{emp_no:'L0001',name,role:'user',dept_id:'1'}]); await Store.updateEmployee('L0001',{role:'admin',menu_editor:true}); const pe=Store.pushEmps.bind(Store); Store.pushEmps=async()=>{const r=await pe(); r.add ? r.add('L0001') : r.push('L0001'); return r}; await Store.master(true); const d=L.jst().date;
          await L.placeOrders(App.me,{emp:'L0001',site_id:'1',items:[{date:d,type_id:'1'}],adminOverride:true,who:{name,dept_id:'1'}}); }""", name)
        go(pg, '/admin/daily', 1200)
        r = pg.evaluate("""()=>{ const W=innerWidth; const bs=[...document.querySelectorAll('#tbl [data-a]')].filter(x=>x.offsetParent);
          const wrap=[...document.querySelectorAll('#tbl .tablewrap')].find(x=>x.offsetParent); const right=wrap?wrap.getBoundingClientRect().right:W;
          const nm=[...document.querySelectorAll('#tbl b')].filter(x=>x.offsetParent && x.textContent.includes('デラクルス'));
          return {n:bs.length, out:bs.filter(x=>x.getBoundingClientRect().right>right+1).length, nm:nm.length, cut:nm.filter(x=>{const q=x.parentElement;return q.scrollWidth>q.clientWidth+1}).length} }""")
        rec('日別一覧：長い名前の人がいても、操作ボタンが画面の外に出ない', r['n'] > 0 and r['out'] == 0, r)
        rec('日別一覧：長い名前が途中で切れない', r['nm'] >= 1 and r['cut'] == 0, r)
        go(pg, '/admin/employees', 1000)
        c = pg.evaluate("()=>{ const x=[...document.querySelectorAll('#main .pname')].filter(x=>x.offsetParent && x.textContent.includes('デラクルス')); return [x.length, x.filter(q=>q.scrollWidth>q.clientWidth+1 || !q.textContent.includes('L0001')).length] }")
        w = pg.evaluate("()=>{ const x=[...document.querySelectorAll('#main .tablewrap')].find(x=>x.offsetParent); return x ? [x.scrollWidth, x.clientWidth] : null }")
        if w: rec('従業員（表）：札がたくさん付いた人がいても、横にずらさず全部見える', w[0] <= w[1] + 1, w)
        if c[0]: rec('従業員（スマホ）：長い名前でも切れず、社員番号も見える', c[1] == 0, c)
        lo = pg.evaluate("""()=>{ const lum=h=>{const f=[1,3,5].map(i=>parseInt(h.substr(i,2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*f[0]+.7152*f[1]+.0722*f[2]};
          return App.TYPE_COLORS.slice(0,3).map(c=>+(1.05/(lum(c.c)+.05)).toFixed(2)) }""")
        rec('お弁当の種類の色：白い字との明るさの差が4.5倍以上（読みやすさ）', min(lo) >= 4.5, lo)
        rec('ここまでエラーなし（長い名前）', not errs, '; '.join(errs[:2])); pg.close()
        for wd in (900, 1161, 1366):  # PCの窓の幅ごと（機種の再現時は機種の幅になる）
            pg2, e2 = start(b, 'tA', (wd, 768))
            pg2.evaluate("""async(name)=>{ await Store.createEmployees([{emp_no:'L0001',name,role:'user',dept_id:'3'}]); await Store.updateEmployee('L0001',{role:'admin',menu_editor:true}); Store.pushEmps=async()=>new Set(['L0001']); }""", name)
            go(pg2, '/admin/employees', 1000)
            w = pg2.evaluate("()=>{ const x=[...document.querySelectorAll('#main .tablewrap')].find(x=>x.offsetParent); return x ? [x.scrollWidth, x.clientWidth, innerWidth] : null }")
            if w: rec(f'従業員（表・幅{wd}）：横にずらさず「編集」まで見える', w[0] <= w[1] + 1, w)
            pg2.close()
    section('長い名前', s_long)

    # 13-2. 管理者の表は、どの幅の窓でも横にずらさず見える（長い名前・長い取消理由があっても）
    def s_tables():
        for wd in ((768,) if DEVICE else (768, 900, 1024, 1160, 1366)):  # 機種の再現時は幅が機種のものになるので1回だけ
            pg, errs = start(b, 'tA', (wd, 768))
            pg.add_style_tag(content='.tablewrap::-webkit-scrollbar{width:16px;height:16px}')
            pg.evaluate("""async()=>{ const N='マリア クリスティーナ サントス デラクルス'; const d=L.jst().date; await Store.createEmployees([['L1',N,'3'],['L2','村上 珠子','4']].map(([emp_no,name,dept_id])=>({emp_no,name,role:'user',dept_id}))); await Store.employees(true);
              for(const [emp,name] of [['L1',N],['L2','村上 珠子']]) await L.placeOrders(App.me,{emp,site_id:'2',items:[{date:d,type_id:'3'}],adminOverride:true,who:{name,dept_id:'3'}});
              await L.cancelOrder(App.me,(await Store.ordersRange(d,d)).find(o=>o.emp==='L2'),'急な体調不良で休むと電話があったため'); }""")
            M = "()=>[...document.querySelectorAll('#main .tablewrap')].filter(x=>x.offsetParent).map(x=>x.scrollWidth-x.clientWidth)"
            res = {}
            for path in ('/admin/daily', '/admin/monthly', '/admin/employees', '/admin/sheet'):
                go(pg, path, 800)
                if path == '/admin/daily':
                    pg.evaluate("()=>{ const c=[...document.querySelectorAll('.check')].find(x=>x.innerText.includes('キャンセルした人')).querySelector('input'); if(!c.checked) c.click() }"); pg.wait_for_timeout(400)
                res[path] = pg.evaluate(M)
                if path == '/admin/monthly':
                    for g in ('部署別', '届け先別'): pg.locator(f'#main button:has-text("{g}")').first.click(); pg.wait_for_timeout(400); res[path] += pg.evaluate(M)
            rec(f'管理者の表（幅{wd}）：横スライドが出ない', all(x <= 1 for v in res.values() for x in v) and not errs, res); pg.close()
    section('表の横幅', s_tables)
    # 13-3. マイページの通知の説明：管理者にだけ「まとめ」の一文が出る
    def s_admnote():
        for who, want in (('tA', True), ('tU', False)):
            pg, errs = start(b, who); go(pg, '/mypage', 900); t = pg.locator('#pushBox').inner_text()
            rec(f"通知の説明：{'管理者には' if want else '一般の人には'}まとめの一文が{'出る' if want else '出ない'}", ('何人いるか' in t) == want and not errs); pg.close()
    section('管理者のまとめ', s_admnote)
    # 14. 月別集計：締め日から7日間は締めたばかりの月、8日目から今の月
    def s_close():
        pg, errs = start(b, 'tA')
        for day, want in [('2027-01-15','1月分'),('2027-01-16','1月分'),('2027-01-22','1月分'),('2027-01-23','2月分')]:
            pg.evaluate("(d)=>{ window._j = window._j || L.jst; L.jst = (...a)=>({...window._j(...a), date:d, ym:d.slice(0,7)}); App.go('/home') }", day); pg.wait_for_timeout(500)
            go(pg, '/admin/monthly', 900); t = pg.locator('#main').inner_text()
            got = next((x for x in ('1月分','2月分','12月分') if x in t.replace('12月分','#') ), '12月分')
            rec(f'月別集計：{day} に開くと {want} が先に出る', got == want, got)
        rec('ここまでエラーなし（月別集計）', not errs, '; '.join(errs[:2])); pg.close()
    section('月別集計の期間', s_close)
    b.close()

bad = [r for r in R if not r[1]]
print(f'合計 {len(R)}件・成功 {len(R) - len(bad)}・失敗 {len(bad)}')
sys.exit(1 if bad else 0)
