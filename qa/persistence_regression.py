"""Browser regressions for failed instructions and local storage quota."""
import os
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:4320'
KEY = 'idea-workshop.projects.v2'
HTML = """<!doctype html><html><head></head><body><h1>Current app</h1>
<button id="add">Add</button><output id="count"></output><script>
const out = document.getElementById('count');
out.textContent = localStorage.getItem('count') || '0';
document.getElementById('add').onclick = () => {
  out.textContent = Number(out.textContent) + 1;
  localStorage.setItem('count', out.textContent);
};
</script></body></html>"""


def seed(page, selected='second'):
    page.goto(URL)
    page.evaluate("""({key, html, selected}) => localStorage.setItem(key, JSON.stringify({
      selected, pending:null, versions:[
        {id:'third',number:3,idea:'Third',html,data:[]},
        {id:'second',number:2,idea:'Second',html,data:[]},
        {id:'first',number:1,idea:'First',html:html.replace('Current app', 'First app'),data:[]}
      ]
    }))""", {'key': KEY, 'html': HTML, 'selected': selected})
    page.evaluate("id => history.replaceState(null, '', '#/p/' + id)", 'default')  # refresh on the project page
    page.reload()
    expect(page.get_by_text('可试用', exact=True)).to_be_visible()


def failure_case(page):
    seed(page)
    calls = []

    def route_generate(route):
        body = route.request.post_data_json
        calls.append(body)
        if len(calls) == 1:
            route.fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
        else:
            route.fulfill(status=200, json={'html': HTML.replace('Current app', 'Updated app')})
    page.route('**/api/generate', route_generate)
    field = page.get_by_role('textbox', name='描述你想做的应用')
    field.fill('Change heading after timeout')
    page.get_by_role('button', name='提交修改').click()
    retry = page.get_by_role('button', name='重试', exact=True)
    failed = page.get_by_text('Change heading after timeout · 未完成', exact=True)
    expect(retry).to_be_visible()
    expect(failed).to_be_visible()
    page.reload()
    expect(failed).to_be_visible(timeout=3000)
    expect(field).to_have_value('Change heading after timeout')
    expect(retry).to_be_visible()
    page.get_by_role('button', name='版本 1 · First').click()
    expect(page.get_by_role('button', name='版本 1 · First')).to_have_attribute('aria-current', 'true')
    expect(failed).to_be_hidden()
    expect(retry).to_be_hidden()
    page.get_by_role('button', name='版本 2 · Second').click()
    expect(failed).to_be_visible()
    retry.click()
    expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='Updated app')).to_be_visible()
    expect(page.get_by_text('Change heading after timeout · 已应用', exact=True)).to_be_visible()
    assert len(calls) == 2 and [request['idea'] for request in calls] == ['Change heading after timeout'] * 2
    print('failed edit survives refresh and switching; retry runs exactly once on its original version')


def initial_failure_case(page):
    page.goto(URL)
    calls = []

    def route_generate(route):
        stage = route.request.post_data_json['stage']
        if stage == 'plan':
            route.fulfill(status=200, json={'plan': {'name': 'New app', 'features': ['A'], 'checks': ['B']}})
            return
        calls.append(stage)
        if len(calls) == 1:
            route.fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
        else:
            route.fulfill(status=200, json={'html': HTML})
    page.route('**/api/generate', route_generate)
    field = page.get_by_role('textbox', name='描述你想做的应用')
    field.fill('Build a first application')
    page.get_by_role('button', name='生成应用').click()
    expect(page.get_by_role('button', name='重试', exact=True)).to_be_visible()
    page.reload()
    expect(field).to_have_value('Build a first application')
    expect(page.get_by_text('Build a first application · 未完成', exact=True)).to_be_visible(timeout=3000)
    page.get_by_role('button', name='重试', exact=True).click()
    expect(page.get_by_text('Build a first application · 已应用', exact=True)).to_be_visible()
    assert calls == ['build', 'build']
    print('first failed build survives refresh with its retry')


def quota_case(page):
    seed(page, 'first')
    page.evaluate("""key => {
      const write = Storage.prototype.setItem;
      window.quotaMode = 'evict';
      Storage.prototype.setItem = function(name, value) {
        if (name === key && (window.quotaMode === 'full' ||
          (window.quotaMode === 'evict' && JSON.parse(value).versions.length > 2))) {
          throw new DOMException('Storage is full', 'QuotaExceededError');
        }
        return write.call(this, name, value);
      };
    }""", KEY)
    preview = page.frame_locator('iframe:not(.staging)')
    preview.get_by_role('button', name='Add').click()
    expect(page.get_by_role('button', name='版本 2 · Second')).to_be_hidden()
    expect(page.get_by_role('button', name='版本 1 · First')).to_have_attribute('aria-current', 'true')
    expect(page.get_by_role('button', name='版本 3 · Third')).to_be_visible()
    assert page.evaluate("(key) => JSON.parse(localStorage.getItem(key)).versions.map(v => v.id)", KEY) == ['third', 'first']
    context = page.context
    reopened = context.new_page()
    page.close()
    page = reopened
    page.goto(URL + '/#/p/default')
    preview = page.frame_locator('iframe:not(.staging)')
    expect(preview.locator('#count')).to_have_text('1')
    page.evaluate("""key => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(name, value) {
        if (name === key) throw new DOMException('Storage is full', 'QuotaExceededError');
        return write.call(this, name, value);
      };
    }""", KEY)
    preview.get_by_role('button', name='Add').click()
    expect(preview.locator('#count')).to_have_text('2')
    expect(page.get_by_text('浏览器存储空间不足，刷新后无法恢复本次更新。', exact=True)).to_be_visible(timeout=3000)
    expect(page.get_by_role('button', name='版本 3 · Third')).to_be_visible()
    page.reload()
    expect(preview.locator('#count')).to_have_text('1')
    expect(page.get_by_role('button', name='版本 3 · Third')).to_be_visible()
    print('quota cleanup keeps current version; full storage retains the last saved snapshot')


def input_case(page):
    page.goto(URL)
    stages = []

    def route_generate(route):
        stage = route.request.post_data_json['stage']
        stages.append(stage)
        if stage == 'plan':
            route.fulfill(status=200, json={'plan': {'name': 'Input example', 'features': ['First action'], 'checks': ['Check']}})
        else:
            route.fulfill(status=200, json={'html': HTML})

    page.route('**/api/generate', route_generate)
    field = page.get_by_role('textbox', name='描述你想做的应用')
    page.get_by_role('button', name='生成应用').click()
    page.get_by_role('button', name='活动报名审核').click()
    assert len(field.input_value()) > 0 and stages == []
    field.dispatch_event('keydown', {'key': 'Enter', 'isComposing': True})
    assert stages == []
    page.evaluate("""() => {
      const form = document.querySelector('form.idea-form:not([hidden])');
      form.requestSubmit();
      form.requestSubmit();
    }""")
    expect(page.locator('#plan-panel').get_by_text('First action')).to_be_visible()
    expect(page.get_by_text('可试用', exact=True)).to_be_visible()
    assert stages == ['plan', 'build'], stages
    print('empty input, example filling, composing Enter and duplicate submits verified')


def new_preview_case(page):
    seed(page)
    stages = []
    deferred = []

    def route_generate(route):
        stage = route.request.post_data_json['stage']
        stages.append(stage)
        deferred.append(route)

    page.route('**/api/generate', route_generate)
    page.get_by_role('button', name='新想法').click()
    page.get_by_role('textbox', name='描述你想做的应用').fill('A completely different application')
    page.get_by_role('button', name='生成应用').click()
    expect(page.locator('#status')).to_contain_text('正在梳理需求')
    expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='Current app')).to_be_hidden(timeout=3000)
    expect(page.locator('#preview-tag')).to_have_text('生成中')
    expect(page.locator('#saved-idea')).to_be_hidden()
    expect(page.get_by_role('tab', name='生成产物', exact=True)).to_be_disabled()
    status_bottom = page.locator('#status').evaluate('(el) => el.getBoundingClientRect().bottom')
    stage_top = page.locator('#preview-stage').evaluate('(el) => el.getBoundingClientRect().top')
    assert status_bottom <= stage_top
    deferred.pop(0).fulfill(status=200, json={'plan': {'name': 'New plan', 'features': ['New feature'], 'checks': ['Check']}})
    expect(page.locator('#status')).to_contain_text('正在制作应用')
    expect(page.locator('#waiting-plan').get_by_text('New feature', exact=True)).to_be_visible()
    deferred.pop(0).fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
    expect(page.locator('#preview-tag')).to_have_text('上一版本')
    expect(page.locator('#saved-idea')).to_be_visible()
    expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='Current app')).to_be_visible()
    assert stages == ['plan', 'build']
    page.get_by_role('button', name='重试', exact=True).click()
    expect(page.locator('#status')).to_contain_text('正在梳理需求')
    deferred.pop(0).fulfill(status=200, json={'plan': {'name': 'New plan', 'features': ['New feature'], 'checks': ['Check']}})
    expect(page.locator('#status')).to_contain_text('正在制作应用')
    deferred.pop(0).fulfill(status=200, json={'html': HTML.replace('Current app', 'New app')})
    expect(page.locator('#status')).to_contain_text('正在检查能否运行')
    expect(page.locator('#preview-tag')).to_have_text('可试用')
    expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='New app')).to_be_visible()
    print('new-build progress is visible above the preview, with an explicit previous-version fallback')


def artifact_case(page):
    seed(page)
    open_artifact = page.get_by_role('tab', name='生成产物', exact=True)
    preview_tab = page.get_by_role('tab', name='应用预览', exact=True)
    panel = page.get_by_role('tabpanel', name='生成产物')
    for width in (375, 1280):
        page.set_viewport_size({'width': width, 'height': 800})
        expect(panel).to_be_hidden()
        open_artifact.click()
        expect(panel).to_be_visible()
        expect(preview_tab).to_have_attribute('aria-selected', 'false')
        expect(page.get_by_role('dialog', name='生成产物')).to_have_count(0)
        expect(panel.get_by_text('index.html', exact=True)).to_be_visible()
        expect(panel.locator('pre')).to_have_text(HTML)
        expect(panel.locator('script')).to_have_count(0)
        assert page.evaluate('document.documentElement.scrollWidth') == width
        preview_tab.click()
        expect(panel).to_be_hidden()
    page.get_by_role('button', name='版本 1 · First').click()
    expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='First app')).to_be_visible()
    open_artifact.click()
    expect(panel).to_be_visible()
    expect(panel.locator('pre')).to_have_text(HTML.replace('Current app', 'First app'))
    print('generated HTML is inspectable in the artifact tab at both widths and follows version changes')


cases = {'failure': failure_case, 'initial': initial_failure_case, 'quota': quota_case,
         'input': input_case, 'preview': new_preview_case, 'artifact': artifact_case}
env = {**os.environ, 'MODEL_PROVIDER': 'ollama', 'PUBLIC_MODE': '0', 'ENABLE_DEMO_MODES': '1'}
server = subprocess.Popen(['node', 'qa/fixture.mjs'], cwd=ROOT, env=env)
try:
    for _ in range(40):
        if server.poll() is not None:
            raise RuntimeError('Fixture server did not start')
        try:
            with urlopen(URL, timeout=1):
                break
        except OSError:
            time.sleep(.1)
    else:
        raise RuntimeError('Fixture server not ready')
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.getenv('PW_CHANNEL') or 'chrome')
        errors = []
        for case in sys.argv[1:] or cases:
            context = browser.new_context(viewport={'width': 1280, 'height': 800})
            page = context.new_page()
            try:
                cases[case](page)
            except Exception as error:
                errors.append(case)
                print(f'{case}: {error}', flush=True)
            finally:
                context.close()
        browser.close()
        if errors:
            raise SystemExit(f'Failed: {", ".join(errors)}')
finally:
    server.terminate()
    server.wait(timeout=10)
