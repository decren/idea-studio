"""Browser regressions for the workspace side panel: pinned composer, artifact entry, merged failures."""
import json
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
<button id="add">Add</button><output id="count">0</output><script>
document.getElementById('add').onclick = () => {
  const out = document.getElementById('count');
  out.textContent = Number(out.textContent) + 1;
  localStorage.setItem('count', out.textContent);
};
</script></body></html>"""
HINT = '生成成功后可查看源码'


def no_cloud(page):
    page.route('**/api/projects**', lambda route: route.fulfill(status=404, json={}))


def seed_long_history(page):
    activity = [{'idea': f'Change number {i} with a fairly long instruction text', 'result': '已应用'} for i in range(10)]
    page.goto(URL)
    page.evaluate('({key, project}) => localStorage.setItem(key, JSON.stringify(project))', {'key': KEY, 'project': {
        'selected': 'a', 'pending': None, 'savedAt': 1,
        'versions': [{'id': 'a', 'number': 1, 'idea': 'Seed', 'html': HTML, 'data': [], 'activity': activity}]}})
    page.evaluate("id => history.replaceState(null, '', '#/p/' + id)", 'default')  # refresh on the project page
    page.reload()
    expect(page.get_by_text('可试用', exact=True)).to_be_visible()


def box(page, selector):
    return page.locator(selector).bounding_box()


def desktop_case(page):
    no_cloud(page)
    seed_long_history(page)
    field = page.get_by_role('textbox', name='描述你想做的应用')
    expect(field).to_be_visible()
    composer = box(page, '.idea-form')
    history = box(page, '#history-panel')
    assert composer['y'] + composer['height'] <= 800, f'composer is below the window: {composer}'
    assert composer['y'] > 800 - 260, f'composer should sit at the bottom of the side panel: {composer}'
    assert history['y'] < composer['y'], 'history must be above the composer'
    page.mouse.wheel(0, 2000)
    composer_after = box(page, '.idea-form')
    assert composer_after['y'] + composer_after['height'] <= 800, 'composer must stay in view after scrolling'
    print('desktop: composer pinned at the bottom of the side panel, history scrolls above it')


def phone_case(page):
    page.set_viewport_size({'width': 375, 'height': 800})
    no_cloud(page)
    seed_long_history(page)
    preview = box(page, '.preview')
    composer = box(page, '.idea-form')
    history = box(page, '#history-panel')
    assert composer['y'] >= preview['y'] + preview['height'] - 1, 'composer must follow the preview'
    assert composer['y'] < history['y'], 'composer must come before the history'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal scroll at 375px'
    print('phone: composer follows the preview and comes before the history, no horizontal scroll')


def failure_case(page):
    no_cloud(page)
    calls = []

    def route_generate(route):
        calls.append(route.request.post_data_json['stage'])
        route.fulfill(status=504, json={'code': 'timeout', 'error': '模拟超时'})
    page.route('**/api/generate', route_generate)
    page.goto(URL)
    page.get_by_role('textbox', name='描述你想做的应用').fill('Plan a trip')
    page.get_by_role('button', name='生成应用').click()
    retry = page.get_by_role('button', name='重试', exact=True)
    expect(retry).to_be_visible()
    artifact = page.get_by_role('button', name='生成产物', exact=True)
    expect(artifact).to_be_visible()
    expect(artifact).to_be_disabled()
    expect(page.get_by_text(HINT, exact=True)).to_be_visible()
    retry.click()
    expect(retry).to_be_visible()
    retry.click()
    expect(retry).to_be_visible()
    rows = page.locator('#history li')
    expect(rows).to_have_count(1)
    expect(rows.first).to_have_text('Plan a trip · 未完成 · 已尝试 3 次')
    page.reload()
    expect(page.locator('#history li')).to_have_count(1)
    expect(page.locator('#history li').first).to_have_text('Plan a trip · 未完成 · 已尝试 3 次')
    expect(page.get_by_role('button', name='生成产物', exact=True)).to_be_disabled()
    assert calls.count('build') == 3, calls

    page.unroute('**/api/generate')
    page.route('**/api/generate', lambda route: route.fulfill(status=200, json={'html': HTML}))
    page.get_by_role('button', name='重试', exact=True).click()
    artifact = page.get_by_role('button', name='生成产物', exact=True)
    expect(artifact).to_be_enabled()
    expect(page.get_by_text(HINT, exact=True)).to_be_hidden()
    expect(page.locator('#history li')).to_have_count(2)
    expect(page.locator('#history li').last).to_have_text('Plan a trip · 已应用')
    artifact.click()
    expect(page.get_by_role('dialog', name='生成产物')).to_be_visible()
    print('artifact entry stays visible and disabled until a version exists; repeated failures merge into one row')


cases = {'desktop': desktop_case, 'phone': phone_case, 'failure': failure_case}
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
