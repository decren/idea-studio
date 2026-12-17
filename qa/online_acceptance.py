"""Online acceptance A2 / A6 / A9 against a deployed Idea Studio with the real model.

Usage: python3 qa/online_acceptance.py <base-url> [a2|a6|a9 ...]
  base-url: the page URL, e.g. https://example.com/idea-studio/index.html

The checks are heuristics run inside the generated app (fill visible inputs, press the
main action, look for a visible change). Screenshots are written to qa/out/ so a person
can review every verdict. Nothing here reads or prints secrets.
"""
import json
import os
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

URL = sys.argv[1]  # or 'probe' followed by saved HTML files
OUT = Path(__file__).resolve().parent / 'out'
OUT.mkdir(exist_ok=True)
CATEGORIES = {
    'steps': '做一个员工入职办理向导：分四步填写基本信息、选择部门、勾选需要的设备，最后确认提交，可以返回上一步修改。',
    'views': '做一个小店库存工作台：一个视图登记进货和出货，另一个视图查看库存余额和低库存提醒，两个视图的数据保持同步。',
    'summary': '做一个家庭记账本：录入日期、类别、金额和收支类型，按类别汇总，显示本月收入、支出和结余。',
}
ACTION = re.compile(r'添加|保存|提交|新增|登记|记录|确认|记一笔|加入|入库|出库|下一步|完成')
EDIT_1 = '给每个事项加上优先级（高、中、低），新增事项时可以选择优先级，默认中。'
EDIT_2 = '按刚才加的优先级排序，高优先级排在最上面，并用不同颜色标出三种优先级。'


def app_frame(page):
    return page.locator('iframe:not(.staging)').element_handle().content_frame()


def wait_ready(page, timeout=240_000):
    expect(page.locator('#preview-tag:not([hidden])')).to_have_text('可试用', timeout=timeout)
    expect(page.locator('#generate')).to_be_enabled(timeout=timeout)


def submit(page, text, timeout=240_000):
    page.get_by_role('textbox', name='描述你想做的应用').fill(text)
    started = time.monotonic()
    page.locator('#generate').click()
    page.wait_for_timeout(500)
    deadline = time.time() + timeout / 1000
    while time.time() < deadline:
        if page.locator('#status.error:not([hidden])').count():
            return False, time.monotonic() - started, page.locator('#status-text').inner_text()
        if page.locator('#preview-tag:not([hidden])').inner_text() == '可试用' and page.locator('#generate').is_enabled():
            return True, time.monotonic() - started, ''
        page.wait_for_timeout(500)
    return False, time.monotonic() - started, 'timeout'


def visible_text(frame):
    return frame.evaluate('document.body.innerText')


def fill_inputs(frame, seed):
    """Fill every visible input with a value that fits its type and its label/placeholder hints."""
    return frame.evaluate("""(seed) => {
      let n = 0;
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      const hint = (e) => [e.placeholder, e.name, e.id, e.getAttribute('aria-label'), ...(e.labels ? [...e.labels].map(l => l.innerText) : []),
        e.closest('label')?.innerText, e.previousElementSibling?.tagName === 'LABEL' ? e.previousElementSibling.innerText : ''].filter(Boolean).join(' ');
      const set = (e, v) => { const proto = Object.getPrototypeOf(e); Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v);
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); n++; };
      const radios = new Set();
      for (const e of document.querySelectorAll('input, textarea, select')) {
        if (!vis(e) || e.disabled || e.readOnly) continue;
        const t = (e.type || '').toLowerCase(), h = hint(e);
        if (e.tagName === 'SELECT') { if (e.options.length > 1 && !e.value) { e.selectedIndex = 1; } else if (e.options.length > 1 && e.selectedIndex === 0 && /请选择|选择/.test(e.options[0].text)) { e.selectedIndex = 1; }
          e.dispatchEvent(new Event('change', { bubbles: true })); n++; continue; }
        if (t === 'radio') { if (!radios.has(e.name)) { radios.add(e.name); if (!document.querySelector(`input[name="${e.name}"]:checked`)) { e.click(); n++; } } continue; }
        if (t === 'checkbox') { if (!e.checked) { e.click(); n++; } continue; }
        if (['button', 'submit', 'hidden', 'file', 'range', 'color', 'search'].includes(t)) continue;
        if (t === 'date' || /日期|YYYY|date/i.test(h)) set(e, `2026-12-${String(10 + seed).padStart(2, '0')}`);
        else if (t === 'month') set(e, '2026-12');
        else if (t === 'time') set(e, '09:30');
        else if (t === 'number' || /金额|数量|人数|价格|单价|库存|预算|阈值|件|元|￥|¥/.test(h)) set(e, String(10 * seed + 5));
        else if (t === 'email' || /邮箱|mail/i.test(h)) set(e, `user${seed}@example.test`);
        else if (t === 'tel' || /手机|电话|phone/i.test(h)) set(e, '13800000000');
        else set(e, `测试项${seed}`);
      }
      return n;
    }""", seed)


ERROR_TEXT = re.compile(r'应为|格式不|必填|请输入|不能为空|请填写|请选择|无效|有误|错误')


def click_action(frame, prefer=None):
    """Press the most likely main action. Tabs and navigation are skipped."""
    found = frame.evaluate("""(prefer) => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      const tabLike = (e) => e.getAttribute('role') === 'tab' || e.hasAttribute('aria-selected') || /(^|[-_ ])tab/i.test(String(e.className)) || /库存余额|看板|概览|总览|报表/.test(e.innerText || '');
      const label = (e) => (e.innerText || e.value || '').trim();
      const all = [...document.querySelectorAll('button, input[type=submit]')].filter(e => vis(e) && !e.disabled && !tabLike(e));
      const order = [prefer, '提交|确认|完成', '添加|保存|新增|登记|记录|记一笔|加入|入库|出库', '下一步'].filter(Boolean);
      for (const pattern of order) {
        const re = new RegExp(pattern);
        const hit = all.find(e => e.type === 'submit' && re.test(label(e))) || all.find(e => re.test(label(e)));
        if (hit) { hit.setAttribute('data-qa-click', '1'); return label(hit); }
      }
      return null;
    }""", prefer)
    if found:
        target = frame.locator('[data-qa-click]').first
        try:
            target.click(timeout=3000)
        except Exception:
            target.evaluate('e => e.click()')
        frame.evaluate("document.querySelectorAll('[data-qa-click]').forEach(e => e.removeAttribute('data-qa-click'))")
    return found


def core_operation(frame, key):
    """Run the category's core task; returns (passed, notes)."""
    wait = lambda ms: frame.wait_for_timeout(ms) if hasattr(frame, 'wait_for_timeout') else frame.page.wait_for_timeout(ms)
    notes = []
    if key == 'steps':
        for _ in range(8):
            fill_inputs(frame, 1)
            label = click_action(frame, '提交|确认提交|完成办理|完成')
            if not label:
                break
            notes.append(label)
            wait(400)
            if re.search(r'提交成功|已提交|办理完成|入职成功|成功提交|已完成|提交完成', visible_text(frame)):
                return True, notes
        return False, notes + [visible_text(frame)[-160:]]
    for seed in (1, 2):
        fill_inputs(frame, seed)
        notes.append(click_action(frame, '添加|保存|登记|记录|记一笔|新增|入库|提交'))
        wait(400)
    text = visible_text(frame)
    saved = '测试项1' in text and '测试项2' in text
    if key == 'views':
        texts = [text]
        tabs = frame.locator('[role=tab]:visible, button:visible, a:visible').filter(has_text=re.compile('库存|余额|总览|概览|看板|提醒|报表|列表'))
        seen = False
        for i in range(min(tabs.count(), 4)):
            try:
                tabs.nth(i).click(timeout=3000)
            except Exception:
                continue
            wait(300)
            texts.append(visible_text(frame))
            seen = seen or '测试项' in texts[-1]
        everywhere = ' '.join(texts)
        saved = '测试项1' in everywhere and '测试项2' in everywhere
        notes.append(f'saved={saved} seen_in_other_view={seen}')
        return saved and seen, notes
    numbers = re.findall(r'\d+(?:\.\d+)?', text.replace(',', ''))
    notes.append('numbers: ' + ' '.join(numbers[:16]))
    return saved and any(float(n) in (40.0, 15.0, 25.0, -10.0, 10.0) for n in numbers if n.replace('.', '').isdigit()), notes


def save_html(page, name):
    html = page.evaluate("""() => { const p = JSON.parse(localStorage.getItem('idea-workshop.projects.v2'));
      const v = p.versions.find(x => x.id === p.selected) || p.versions[0]; return v.html; }""")
    (OUT / f'{name}.html').write_text(html)


def probe_offline(browser, paths):
    """Re-run the core checks on saved HTML files without calling the model."""
    for path in paths:
        key = Path(path).name.split('-')[1]
        page = browser.new_page(viewport={'width': 1280, 'height': 860})
        page.goto(Path(path).resolve().as_uri())
        page.wait_for_timeout(500)
        try:
            done, notes = core_operation(page.main_frame, key)
        except Exception as error:
            done, notes = False, [f'probe error: {str(error)[:120]}']
        print('PROBE', Path(path).name, done, json.dumps(notes, ensure_ascii=False)[:300], flush=True)
        page.screenshot(path=str(OUT / (Path(path).stem + '-probe.png')))
        page.close()


def page_errors(page):
    issue = page.locator('#runtime-issue')
    return issue.is_visible()


def no_overflow(frame):
    return frame.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1')


def new_page(browser):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 860})
    page = ctx.new_page()
    page.set_default_timeout(15_000)
    page.goto(URL)
    expect(page.locator('#generate')).to_be_enabled(timeout=20_000)
    return ctx, page


def a2(browser, runs=int(os.environ.get("RUNS", 5))):
    results = {}
    for key, idea in [(k, v) for k, v in CATEGORIES.items() if k in os.environ.get("CATS", k)]:
        rows = []
        for n in range(runs):
            ctx, page = new_page(browser)
            ok, secs, error = submit(page, idea)
            row = {'run': n + 1, 'generated': ok, 'seconds': round(secs), 'error': error}
            if ok:
                save_html(page, f'a2-{key}-{n + 1}')
                frame = app_frame(page)
                empty_ok = len(visible_text(frame).strip()) > 10
                try:
                    done, notes = core_operation(frame, key)
                except Exception as error:
                    done, notes = False, [f'probe error: {str(error)[:120]}']
                row.update(core=done, notes=notes, empty_state=empty_ok, runtime_issue=page_errors(page),
                           error_text=bool(ERROR_TEXT.search(visible_text(frame))))
                page.screenshot(path=str(OUT / f'a2-{key}-{n + 1}.png'))
            rows.append(row)
            print('A2', key, json.dumps(row, ensure_ascii=False), flush=True)
            ctx.close()
        passed = sum(1 for r in rows if r.get('core') and not r.get('runtime_issue'))
        results[key] = {'passed': passed, 'runs': runs, 'rows': rows}
        print(f'A2 {key}: {passed}/{runs}', flush=True)
    return results


def a6(browser, runs=int(os.environ.get('RUNS', 5))):
    rows = []
    for n in range(runs):
        ctx, page = new_page(browser)
        row = {'run': n + 1}
        ok, secs, error = submit(page, '做一个待办清单，可以添加事项、勾选完成和删除事项。')
        row['build'] = (ok, round(secs), error)
        if ok:
            frame = app_frame(page)
            fill_inputs(frame, 1); click_action(frame); page.wait_for_timeout(300)
            fill_inputs(frame, 2); click_action(frame); page.wait_for_timeout(800)
            seeded = all(f'测试项{i}' in visible_text(frame) for i in (1, 2))
            row['seeded'] = seeded
            ok1, secs1, err1 = submit(page, EDIT_1)
            row['edit1'] = (ok1, round(secs1), err1)
            if ok1:
                save_html(page, f'a6-{n + 1}-edit1')
                frame = app_frame(page)
                text1 = visible_text(frame)
                has_priority = bool(frame.locator('select:visible, input[type=radio]:visible').count()) or '优先级' in text1
                row['edit1_kept_data'] = all(f'测试项{i}' in text1 for i in (1, 2))
                row['edit1_priority'] = has_priority
                fill_inputs(frame, 3)
                frame.evaluate("""() => { const s = [...document.querySelectorAll('select')].find(e => [...e.options].some(o => o.text.includes('高')));
                  if (s) { s.value = [...s.options].find(o => o.text.includes('高')).value; s.dispatchEvent(new Event('change', { bubbles: true })); }
                  const r = [...document.querySelectorAll('input[type=radio]')].find(e => (e.labels?.[0]?.innerText || e.value).includes('高')); if (r) r.click(); }""")
                click_action(frame); page.wait_for_timeout(800)
                ok2, secs2, err2 = submit(page, EDIT_2)
                row['edit2'] = (ok2, round(secs2), err2)
                if ok2:
                    save_html(page, f'a6-{n + 1}-edit2')
                    frame = app_frame(page)
                    items = frame.evaluate("""() => [...document.querySelectorAll('li, tr, [class*=item], [class*=task], [class*=todo]')]
                      .map(e => e.innerText.trim()).filter(t => /测试项\\d/.test(t) && t.length < 200)""")
                    first = next((t for t in items if '测试项' in t), '')
                    row['edit2_kept_data'] = all(f'测试项{i}' in visible_text(frame) for i in (1, 2, 3))
                    row['edit2_high_first'] = '测试项3' in first
                    page.screenshot(path=str(OUT / f'a6-{n + 1}.png'))
        row['passed'] = bool(row.get('edit2_kept_data') and row.get('edit1_priority') and row.get('edit2_high_first'))
        rows.append(row)
        print('A6', json.dumps(row, ensure_ascii=False), flush=True)
        ctx.close()
    print(f"A6: {sum(r['passed'] for r in rows)}/{runs}", flush=True)
    return rows


def a9(browser):
    """One app per category: empty state, empty submit, 375 and 1280 widths."""
    rows = []
    files = os.environ.get('A9_FILES', '').split()
    for key, idea in CATEGORIES.items():
        saved = next((f for f in files if f'-{key}-' in f), None)
        if saved:  # reuse a page generated during A2; no model call
            ctx = browser.new_context(viewport={'width': 1280, 'height': 860})
            page = ctx.new_page()
            page.goto(Path(saved).resolve().as_uri())
            page.wait_for_timeout(500)
            ok, secs, error = True, 0, ''
        else:
            ctx, page = new_page(browser)
            ok, secs, error = submit(page, idea)
        row = {'category': key, 'source': Path(saved).name if saved else 'generated', 'generated': ok, 'seconds': round(secs), 'error': error}
        if ok:
            frame = page.main_frame if saved else app_frame(page)
            row['empty_state_text'] = visible_text(frame).strip()[:80].replace('\n', ' / ')
            before = visible_text(frame)
            label = click_action(frame)  # press the main action with every field empty
            page.wait_for_timeout(500)
            after = visible_text(frame)
            row['invalid_input'] = {'action': label, 'changed_text': after != before,
                                    'runtime_issue': page_errors(page)}
            for width in (375, 1280):
                page.set_viewport_size({'width': width, 'height': 860})
                page.wait_for_timeout(400)
                row[f'overflow_free_{width}'] = no_overflow(page.main_frame if saved else app_frame(page))
                page.screenshot(path=str(OUT / f'a9-{key}-{width}.png'), full_page=True)
        rows.append(row)
        print('A9', json.dumps(row, ensure_ascii=False), flush=True)
        ctx.close()
    return rows


with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome')
    report = {}
    if sys.argv[1] == 'probe':
        probe_offline(browser, sys.argv[2:])
        sys.exit(0)
    for name in sys.argv[2:] or ['a2', 'a6', 'a9']:
        report[name] = {'a2': a2, 'a6': a6, 'a9': a9}[name](browser)
    (OUT / f'online-acceptance-{int(time.time())}.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    browser.close()
