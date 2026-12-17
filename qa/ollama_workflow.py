"""Exercise one real Ollama flow in an isolated browser and server."""
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import mkdtemp
import time
from urllib.request import urlopen
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
port = os.getenv('ATOMS_QA_PORT', '4322')
url = f'http://127.0.0.1:{port}/'
out = Path(mkdtemp(prefix='atoms-ollama-workflow-'))
saved_build = os.getenv('ATOMS_QA_REPLAY_BUILD')
saved_edit = os.getenv('ATOMS_QA_REPLAY_EDIT_ONE')
idea = """做一个中文活动预算审核工具。用紧凑单页实现。输入 #name、数字 #amount、类别下拉 #category（物料、场地），点击 #add 把正数金额新增为待审。#rows 列表内每笔显示名称、金额、类别、状态，可点「通过」「拒绝」；可通过 data-name 属性定位每条。#total 只汇总通过的金额，必须显示数值。localStorage budget 保存记录，刷新恢复。拒绝无效金额，有移动布局。尽量简洁。"""
edit_one = """在 #rows 上方添加类别下拉 #filter，选项为全部、物料、场地。选择场地时，#rows 中只出现类别为场地的记录。渲染每笔时可跳过不匹配类别的记录，保留该笔原来在 budget 数组中的下标，审核按钮仍操作正确的记录。保持 #total 的原有计算公式，用完整的 budget 数组汇总全部类别的通过项。验收：已通过物料 120 元、已拒绝场地 380 元，选场地时只显示场地记录，总计仍是 120。保留原控件 ID 和 localStorage 数据。"""
edit_two = """沿用上一条指令新增的筛选。这一次改掉上一条「保持总计不变」的要求，列表筛选保留，汇总也跟随同一个筛选。请实际更新 renderRows 内给 #total 的值，让汇总只计算当前类别里已经通过的记录，全部仍汇总所有类别。验收：现有通过的物料 120 元和拒绝的场地 380 元，切到场地显示 0，切到物料显示 120。保留原有记录、审核和控件 ID。"""
env = {**os.environ, 'MODEL_PROVIDER': 'ollama', 'OPENAI_MODEL': 'qwen3:8b',
       'PUBLIC_MODE': '0', 'OPENAI_REQUEST_TIMEOUT_MS': os.getenv('ATOMS_QA_TIMEOUT_MS', '180000')}
server = subprocess.Popen(['node', 'server.mjs', '--port', port], cwd=root, env=env)
events = []
try:
    for _ in range(60):
        try:
            with urlopen(url, timeout=1):
                break
        except OSError:
            if server.poll() is not None:
                raise RuntimeError('Local workflow server stopped')
            time.sleep(.1)
    else:
        raise RuntimeError('Local workflow server did not start')

    with sync_playwright() as p:
        browser = p.chromium.launch(channel=os.getenv('PW_CHANNEL') or 'chrome')
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        page.goto(url)
        field = page.get_by_role('textbox', name='描述你想做的应用')
        frame = page.frame_locator('iframe:not(.staging)')
        injected = False

        def observe(response):
            if not response.url.endswith('/api/generate'):
                return
            request = response.request.post_data_json
            result = response.json()
            events.append({'stage': request['stage'], 'status': response.status, 'idea': request['idea'],
                           'history': request.get('history', []), 'code': result.get('code'),
                           'source': result.get('qaSource', 'ollama')})
            if result.get('html'):
                (out / f'{len(events):02d}-{request["stage"]}.html').write_text(result['html'], encoding='utf-8')
            print(json.dumps(events[-1], ensure_ascii=False), flush=True)

        def inject(route):
            global injected
            data = route.request.post_data_json
            if saved_build and data['stage'] == 'build':
                route.fulfill(status=200, json={'html': Path(saved_build).read_text(encoding='utf-8'),
                                                'qaSource': 'previous Ollama output'})
            elif saved_edit and data['stage'] == 'edit' and data['idea'] == edit_one:
                route.fulfill(status=200, json={'html': Path(saved_edit).read_text(encoding='utf-8'),
                                                'qaSource': 'previous Ollama edit output'})
            elif data['idea'] == edit_two and not injected:
                injected = True
                route.fulfill(status=504, json={'code': 'timeout', 'error': '这次生成时间有点长，请重试。',
                                                'qaSource': 'injected timeout'})
            else:
                route.continue_()

        def submit(text, action, index):
            field.fill(text)
            start = time.monotonic()
            page.get_by_role('button', name=action, exact=False).click()
            wait_for_version(index)
            print(f'version {index}: {time.monotonic()-start:.1f}s', flush=True)

        def wait_for_version(index):
            version = page.get_by_role('button', name=re.compile(fr'^版本 {index} ·'))
            retry = page.get_by_role('button', name='重试', exact=True)
            expect(version.or_(retry).first).to_be_visible(timeout=540_000)
            assert version.is_visible(), page.locator('#status-text').inner_text()

        def record(name, amount, category):
            frame.locator('#name').fill(name)
            frame.locator('#amount').fill(str(amount))
            frame.locator('#category').select_option(label=category)
            frame.locator('#add').click()
            return frame.locator('#rows').get_by_text(name, exact=True).locator('xpath=ancestor::*[.//button[normalize-space()="通过"]][1]')

        def total(value):
            expect(frame.locator('#total')).to_contain_text(re.compile(fr'(?<!\d){value}(?:\.0+)?(?!\d)'))

        page.on('response', observe)
        page.route('**/api/generate', inject)
        submit(idea, '生成应用', 1)
        record('演示物料', 120, '物料').get_by_role('button', name='通过', exact=True).click()
        record('演示场地', 380, '场地').get_by_role('button', name='拒绝', exact=True).click()
        total(120)
        print('Initial workflow passed: recorded 120 and 380; only approved 120 counted', flush=True)

        submit(edit_one, '提交修改', 2)
        frame.locator('#filter').select_option(label='场地')
        expect(frame.locator('#rows')).to_contain_text('演示场地')
        expect(frame.locator('#rows')).not_to_contain_text('演示物料')
        total(120)
        print('First edit passed: list filters independently of approved total', flush=True)

        field.fill(edit_two)
        page.get_by_role('button', name='提交修改').click()
        expect(page.get_by_role('button', name='重试', exact=True)).to_be_visible()
        expect(page.get_by_text(edit_two + ' · 未完成', exact=True)).to_be_visible()
        frame.locator('#filter').select_option(label='场地')
        total(120)
        page.get_by_role('button', name='重试', exact=True).click()
        wait_for_version(3)
        assert any(edit_one in event['history'] for event in events if event['idea'] == edit_two)
        frame.locator('#filter').select_option(label='场地')
        total(0)
        frame.locator('#filter').select_option(label='物料')
        total(120)
        print('Retry and dependent edit passed: previous version stayed usable; new total follows the filter', flush=True)

        before = len(events)
        page.reload()
        expect(page.get_by_role('button', name=re.compile(r'^版本 3 ·'))).to_have_attribute('aria-current', 'true')
        expect(frame.locator('#rows')).to_contain_text('演示物料')
        frame.locator('#filter').select_option(label='场地')
        expect(frame.locator('#rows')).to_contain_text('演示场地')
        total(0)
        assert len(events) == before
        print('Refresh passed: active version and data restored without a model call', flush=True)

        issues = []
        for width in (375, 1280):
            page.set_viewport_size({'width': width, 'height': 900})
            host_width = page.evaluate('document.documentElement.scrollWidth')
            embedded = frame.locator('html').evaluate('(el) => [el.clientWidth, el.scrollWidth]')
            frame.locator('#filter').select_option(label='场地')
            total(0)
            page.screenshot(path=out / f'workshop-{width}.png', full_page=True)
            print(f'viewport {width}: workbench scrollWidth={host_width}; app viewport/content={embedded}; filter works', flush=True)
            if host_width > width or embedded[1] > embedded[0]:
                issues.append(width)

        generated = page.evaluate("""() => {
          const p=JSON.parse(localStorage.getItem('idea-workshop.projects.v2'));
          return p.versions.find(v=>v.id===p.selected);
        }""")
        for width in (375, 1280):
            check = browser.new_page(viewport={'width': width, 'height': 900})
            check.goto(url)
            awaitable = {'version': generated, 'width': width}
            check.evaluate("""async ({version,width}) => {
              const {preparePreview}=await import('/preview.js');
              const stage=document.createElement('div');
              stage.style.cssText='position:relative;width:100%;height:800px;';
              document.body.replaceChildren(stage);
              const view=await preparePreview({stage,width,html:version.html,initial:version.data,onChange(){}});
              view.activate();
            }""", awaitable)
            generated_frame = check.frame_locator('iframe')
            embedded = generated_frame.locator('html').evaluate('(el) => [innerWidth,el.scrollWidth]')
            generated_frame.locator('#filter').select_option(label='场地')
            expect(generated_frame.locator('#total')).to_contain_text('0')
            check.screenshot(path=out / f'application-{width}.png', full_page=True)
            print(f'app at exact width {width}: viewport/content={embedded}; filter works', flush=True)
            if embedded[0] != width or embedded[1] > width:
                issues.append(width)
            check.close()
        browser.close()
        assert not issues, f'Horizontal overflow at widths: {issues}'
        print('Workflow passed', flush=True)
finally:
    (out / 'events.json').write_text(json.dumps(events, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Local evidence: {out}', flush=True)
    server.terminate()
    server.wait(timeout=10)
