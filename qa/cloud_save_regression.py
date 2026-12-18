"""Browser regressions for saving the project to the Atoms cloud by visitor cookie.

The project API is simulated with page.route, so this runs without Atoms.
"""
import json
import re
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
SAVED = '已保存到云端'
FAILED = '云端保存失败，已保存在本机'
HTML = """<!doctype html><html><head></head><body><h1>{title}</h1>
<button id="add">Add</button><output id="count"></output><script>
const out = document.getElementById('count');
out.textContent = localStorage.getItem('count') || '0';
document.getElementById('add').onclick = () => {{
  out.textContent = Number(out.textContent) + 1;
  localStorage.setItem('count', out.textContent);
}};
</script></body></html>"""


def version(vid, title, data=None):
    return {'id': vid, 'number': 1, 'idea': title, 'html': HTML.format(title=title), 'data': data or []}


class Cloud:
    """In-memory stand-in for /api(/v1)/projects; a project saved before the list existed has id "default"."""

    def __init__(self, project=None, fail=False):
        self.project = project
        self.fail = fail
        self.paths = []
        self.puts = []

    def handle(self, route):
        request = route.request
        path = request.url.split('127.0.0.1:4320')[1]
        self.paths.append(path)
        if self.fail:
            route.fulfill(status=500, json={'code': 'server_error', 'error': 'down'})
            return
        pid = path.split('?')[0].rsplit('/projects', 1)[1].lstrip('/')
        if request.method == 'GET' and not pid:
            summary = [{'id': 'default', 'title': 'x', 'savedAt': self.project['savedAt'],
                        'versionCount': len(self.project['versions'])}] if self.project else []
            route.fulfill(status=200, json={'projects': summary})
            return
        if request.method == 'GET':
            route.fulfill(status=200, json={'project': self.project})
            return
        assert pid == 'default', pid
        body = request.post_data_json
        self.puts.append(body)
        self.project = body
        route.fulfill(status=200, json={'savedAt': body['savedAt']})


def attach(page, cloud):
    page.route(re.compile(r'.*/api(/v1)?/projects(/[^/?]*)?(\?.*)?$'), cloud.handle)


def heading(page, title):
    return page.frame_locator('iframe:not(.staging)').get_by_role('heading', name=title)


def seed_local(page, project):
    page.goto(URL)
    page.evaluate('({key, project}) => localStorage.setItem(key, JSON.stringify(project))',
                  {'key': KEY, 'project': project})
    page.evaluate("id => history.replaceState(null, '', '#/p/' + id)", project.get('id', 'default'))  # refresh on the project page


def upload_case(page):
    cloud = Cloud()
    seed_local(page, {'selected': 'a', 'pending': None, 'savedAt': 1000, 'versions': [version('a', 'Local app')]})
    attach(page, cloud)
    page.reload()
    expect(heading(page, 'Local app')).to_be_visible()
    expect(page.get_by_text(SAVED, exact=True)).to_be_visible(timeout=5000)
    assert cloud.puts and [v['id'] for v in cloud.puts[-1]['versions']] == ['a']
    assert cloud.puts[-1]['selected'] == 'a'
    assert 'pending' not in cloud.puts[-1] and 'buildDraft' not in cloud.puts[-1]
    count = len(cloud.puts)
    page.frame_locator('iframe:not(.staging)').get_by_role('button', name='Add').click()
    deadline = time.time() + 5
    while time.time() < deadline and len(cloud.puts) == count:
        page.wait_for_timeout(200)
    assert len(cloud.puts) > count, 'data change was not uploaded'
    assert cloud.puts[-1]['versions'][0]['data'], 'uploaded version is missing app data'
    print('local project uploads to an empty cloud, and app data changes are uploaded again')


def restore_case(page):
    cloud = Cloud({'selected': 'c', 'savedAt': 5000,
                   'versions': [version('c', 'Cloud app', [['count', '3']])]})
    attach(page, cloud)
    page.goto(URL)
    # The home page lists the restored project; opening it shows its data.
    page.locator('#projects').get_by_role('button', name=re.compile('^Cloud app')).click()
    expect(heading(page, 'Cloud app')).to_be_visible()
    expect(page.frame_locator('iframe:not(.staging)').locator('#count')).to_have_text('3')
    stored = json.loads(page.evaluate('key => localStorage.getItem(key)', KEY))
    assert stored['selected'] == 'c' and stored['versions'][0]['id'] == 'c'
    print('empty browser restores versions, selection and app data from the cloud')


def newer_case(page):
    cloud = Cloud({'selected': 'c', 'savedAt': 9000, 'versions': [version('c', 'Cloud app')]})
    seed_local(page, {'selected': 'a', 'pending': None, 'savedAt': 1000, 'versions': [version('a', 'Local app')]})
    attach(page, cloud)
    page.reload()
    expect(heading(page, 'Cloud app')).to_be_visible()

    cloud.project['savedAt'] = 1
    cloud.puts.clear()
    seed_local(page, {'selected': 'a', 'pending': None, 'savedAt': 8000, 'versions': [version('a', 'Local app')]})
    page.reload()
    expect(heading(page, 'Local app')).to_be_visible()
    expect(page.get_by_text(SAVED, exact=True)).to_be_visible(timeout=5000)
    assert cloud.puts and cloud.puts[-1]['versions'][0]['id'] == 'a'
    print('the newer of cloud and browser wins, and a newer browser copy is uploaded')


def failure_case(page):
    cloud = Cloud(fail=True)
    seed_local(page, {'selected': 'a', 'pending': None, 'savedAt': 1000, 'versions': [version('a', 'Local app')]})
    attach(page, cloud)
    page.reload()
    expect(heading(page, 'Local app')).to_be_visible()
    page.frame_locator('iframe:not(.staging)').get_by_role('button', name='Add').click()
    expect(page.get_by_text(FAILED, exact=True)).to_be_visible(timeout=5000)
    stored = json.loads(page.evaluate('key => localStorage.getItem(key)', KEY))
    assert stored['versions'][0]['data'], 'local copy must still be updated'
    print('cloud failure keeps working locally and tells the visitor')


def prefix_case(page):
    cloud = Cloud()
    public = ROOT / 'public'

    def serve(route):
        name = route.request.url.split('/idea-studio/')[1].split('?')[0] or 'index.html'
        kind = {'html': 'text/html', 'js': 'text/javascript', 'css': 'text/css'}[name.rsplit('.', 1)[1]]
        route.fulfill(status=200, body=(public / name).read_bytes(), content_type=f'{kind}; charset=utf-8')
    page.route('**/idea-studio/**', serve)
    generate = []
    page.route('**/api/v1/generate', lambda route: (generate.append(1), route.fulfill(
        status=200, json={'code': 'model_error', 'error': '生成服务暂时不可用，请稍后重试。'}))[1])
    attach(page, cloud)
    page.goto(URL + '/idea-studio/index.html')
    expect(page.get_by_role('heading', name='你想做点什么？')).to_be_visible()
    page.get_by_role('textbox', name='描述你想做的应用').fill('做一个记账本')
    page.get_by_role('button', name='生成应用').click()
    expect(page.get_by_text('生成服务暂时不可用，请稍后重试。').first).to_be_visible()
    assert any(p.startswith('/api/v1/projects') for p in cloud.paths), cloud.paths
    assert generate, 'generate must use the /api/v1 prefix under /idea-studio/'
    print('under /idea-studio/ the page loads with relative assets and uses /api/v1; 200 with code is a failure')


cases = {'upload': upload_case, 'restore': restore_case, 'newer': newer_case,
         'failure': failure_case, 'prefix': prefix_case}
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
