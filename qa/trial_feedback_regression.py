"""Browser regressions for progress, trial errors, preview width and download."""
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:4320'
KEY = 'idea-workshop.projects.v2'
GOOD = """<!doctype html><html><head></head><body><h1>Fixed app</h1><button id="add">Add</button>
<output id="count"></output><script>
const out = document.getElementById('count');
out.textContent = localStorage.getItem('count') || '0';
document.getElementById('add').onclick = () => {
  out.textContent = Number(out.textContent) + 1; localStorage.setItem('count', out.textContent);
};
</script></body></html>"""
BROKEN = GOOD.replace('Fixed app', 'Broken app').replace(
    '<output', '<input id="note" aria-label="note"><button id="bad">Break</button><output').replace(
    '</script>', "document.getElementById('bad').onclick = () => { missingHandler(); };</script>")


def seed(page, html=BROKEN):
    page.goto(URL)
    page.evaluate("""({key, html}) => localStorage.setItem(key, JSON.stringify({
      selected:'one', pending:null, versions:[{id:'one',number:1,idea:'Seed idea',title:'预算/工具',html,data:[]}]
    }))""", {'key': KEY, 'html': html})
    page.evaluate("id => history.replaceState(null, '', '#/p/' + id)", 'default')  # refresh on the project page
    page.reload()
    expect(page.locator('#preview-tag')).to_have_text('可试用')
    return page.frame_locator('iframe:not(.staging)')


def states(page):
    return page.locator('#steps li').evaluate_all('items => items.map(i => [i.dataset.step, i.dataset.state])')


def progress_case(page):
    page.goto(URL)
    held = []
    page.route('**/api/generate', lambda route: held.append(route))
    page.get_by_role('textbox', name='描述你想做的应用').fill('Progress example')
    page.get_by_role('button', name='生成应用').click()
    expect(page.locator('#steps li[data-step="plan"]')).to_have_attribute('data-state', 'active')
    assert states(page) == [['plan', 'active'], ['build', 'waiting'], ['check', 'waiting']], states(page)
    expect(page.locator('#elapsed')).to_have_text(re.compile('已等待 [2-9] 秒'), timeout=5000)
    held.pop(0).fulfill(status=200, json={'plan': {'name': 'P', 'features': ['Point one'], 'checks': ['C']}})
    expect(page.locator('#steps li[data-step="build"]')).to_have_attribute('data-state', 'active')
    expect(page.locator('#waiting-plan').get_by_text('Point one', exact=True)).to_be_visible()
    held.pop(0).fulfill(status=422, json={'code': 'invalid_output', 'error': 'bad'})
    expect(page.locator('#steps li[data-step="repair"]')).to_have_attribute('data-state', 'active')
    held.pop(0).fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
    expect(page.get_by_role('button', name='重试', exact=True)).to_be_visible()
    expect(page.locator('#elapsed')).to_be_hidden()
    expect(page.locator('#steps')).to_be_hidden()
    print('steps follow real requests and elapsed time stops on failure')


def waiting_plan_case(page):
    page.set_viewport_size({'width': 375, 'height': 812})
    page.goto(URL)
    held = []
    page.route('**/api/generate', lambda route: held.append(route))
    card = page.locator('#waiting-plan')

    def start(idea):
        held.clear()
        page.get_by_role('textbox', name='描述你想做的应用').fill(idea)
        page.get_by_role('button', name='生成应用').click()
        expect(page.locator('#steps li[data-step="plan"]')).to_have_attribute('data-state', 'active')
        expect(card).to_be_hidden()

    start('Waiting plan')
    features = ['按类别录入每一笔支出并填写用途说明', '审核通过或拒绝', '<b>汇总</b>已通过的金额']
    checks = ['录入两笔后核对总额', '拒绝一笔后总额减少', '刷新后记录还在']
    held.pop(0).fulfill(status=200, json={'plan': {'name': '活动预算审核', 'features': features, 'checks': checks}})
    expect(card).to_be_visible()
    expect(page.locator('#plan-panel')).to_be_hidden()
    for text in ['活动预算审核', *features, '做好后可以试试', *checks]:
        expect(card.get_by_text(text, exact=True)).to_be_visible()
    stage, box = page.locator('#preview-stage').bounding_box(), card.bounding_box()
    assert box['y'] >= stage['y'] and box['y'] + box['height'] <= stage['y'] + stage['height'], (stage, box)
    assert page.evaluate('document.documentElement.scrollWidth') <= 375
    held.pop(0).fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
    expect(page.get_by_role('button', name='重试', exact=True)).to_be_visible()
    expect(card).to_be_hidden()
    expect(page.locator('#plan-panel')).to_contain_text('审核通过或拒绝')

    start('No plan')
    held.pop(0).fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
    expect(page.locator('#steps li[data-step="build"]')).to_have_attribute('data-state', 'active')
    expect(card).to_be_hidden()
    held.pop(0).fulfill(status=200, json={'html': GOOD})
    expect(page.locator('#preview-tag')).to_have_text('可试用')
    expect(card).to_be_hidden()
    print('waiting area shows the plan, fits a phone, and hides without a plan or after finishing')


def repair_case(page):
    frame = seed(page)
    calls = []

    def route_generate(route):
        calls.append(route.request.post_data_json)
        if len(calls) == 1:
            route.fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
        else:
            route.fulfill(status=200, json={'html': GOOD})
    page.route('**/api/generate', route_generate)
    issue = page.locator('#runtime-issue')
    expect(issue).to_be_hidden()
    frame.get_by_role('button', name='Add').click()
    frame.get_by_role('button', name='Break').click()
    expect(issue).to_be_visible(timeout=3000)
    assert 'missingHandler' not in issue.inner_text()
    assert calls == []
    issue.get_by_role('button', name='让智能体修复').click()
    retry = page.get_by_role('button', name='重试', exact=True)
    expect(retry).to_be_visible()
    expect(frame.get_by_role('heading', name='Broken app')).to_be_visible()
    page.reload()
    expect(retry).to_be_visible()
    retry.click()
    expect(frame.get_by_role('heading', name='Fixed app')).to_be_visible()
    expect(frame.locator('#count')).to_have_text('1')
    assert [c['stage'] for c in calls] == ['repair', 'repair'], calls
    assert all(c['html'] == BROKEN and 'missingHandler' in c['issue'] and c['originalIdea'] == 'Seed idea' for c in calls)
    expect(issue).to_be_hidden()
    expect(page.get_by_role('button', name=re.compile('^版本 2'))).to_have_attribute('aria-current', 'true')
    print('trial error is repaired on request, survives retry after refresh, and keeps data')


def ignore_case(page):
    frame = seed(page)
    calls = []
    page.route('**/api/generate', lambda route: calls.append(route))
    issue = page.locator('#runtime-issue')
    frame.get_by_role('button', name='Break').click()
    expect(issue).to_be_visible(timeout=3000)
    issue.get_by_role('button', name='忽略').click()
    frame.get_by_role('button', name='Break').click()
    page.wait_for_timeout(300)
    expect(issue).to_be_hidden()
    frame.get_by_role('button', name='Add').click()
    expect(frame.locator('#count')).to_have_text('1')
    assert calls == []
    print('ignored trial error stays quiet and never calls the model')


def width_case(page):
    frame = seed(page)
    frame.get_by_label('note').fill('keep me')
    phone = page.get_by_role('button', name='手机', exact=True)
    phone.click()
    expect(phone).to_have_attribute('aria-pressed', 'true')
    assert page.locator('iframe:not(.staging)').bounding_box()['width'] == 375
    expect(frame.get_by_label('note')).to_have_value('keep me')
    page.get_by_role('button', name='桌面', exact=True).click()
    assert page.locator('iframe:not(.staging)').bounding_box()['width'] > 600
    expect(frame.get_by_label('note')).to_have_value('keep me')
    page.set_viewport_size({'width': 375, 'height': 800})
    assert page.evaluate('document.documentElement.scrollWidth') == 375
    print('preview width switches without reloading the app')


def download_case(page):
    seed(page)
    page.get_by_role('button', name='生成产物', exact=True).click()
    with page.expect_download(timeout=3000) as info:
        page.get_by_role('button', name='下载 HTML', exact=True).click()
    assert Path(info.value.path()).read_text(encoding='utf-8') == BROKEN
    assert info.value.suggested_filename == '预算-工具-v1.html', info.value.suggested_filename
    print('download matches the current version')


cases = {'progress': progress_case, 'waiting': waiting_plan_case, 'repair': repair_case, 'ignore': ignore_case,
         'width': width_case, 'download': download_case}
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
            page.set_default_timeout(8000)
            try:
                cases[case](page)
            except Exception as error:
                errors.append(case)
                print(f'{case}: {type(error).__name__} {str(error)[:400]}', flush=True)
            finally:
                context.close()
        browser.close()
        if errors:
            raise SystemExit(f'Failed: {", ".join(errors)}')
finally:
    server.terminate()
    server.wait(timeout=10)
