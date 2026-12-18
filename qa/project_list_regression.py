"""Browser regressions for the project list ("我的项目").

Model calls and the Atoms project API are simulated with page.route.
"""
import json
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
ARCHIVE = 'idea-workshop.archive.v1'
HTML = """<!doctype html><html><head></head><body><h1>{title}</h1>
<button id="add">Add</button><output id="count"></output><script>
const out = document.getElementById('count');
out.textContent = localStorage.getItem('count') || '0';
document.getElementById('add').onclick = () => {{
  out.textContent = Number(out.textContent) + 1;
  localStorage.setItem('count', out.textContent);
}};
</script></body></html>"""


def version(vid, title, count=None):
    data = [['count', str(count)]] if count is not None else []
    return {'id': vid, 'number': 1, 'idea': title, 'title': title, 'html': HTML.format(title=title), 'data': data}


def project(pid, title, saved_at, count=None):
    return {'id': pid, 'selected': f'{pid}-v1', 'pending': None, 'savedAt': saved_at,
            'versions': [version(f'{pid}-v1', title, count)]}


def no_cloud(page):
    page.route(re.compile(r'.*/api(/v1)?/projects.*'), lambda route: route.fulfill(status=404, json={}))


def seed(page, current, archive=None):
    page.goto(URL)
    page.evaluate("""({key, archiveKey, current, archive}) => {
      localStorage.setItem(key, JSON.stringify(current));
      if (archive) localStorage.setItem(archiveKey, JSON.stringify({ projects: archive }));
    }""", {'key': KEY, 'archiveKey': ARCHIVE, 'current': current, 'archive': archive})
    page.evaluate("id => history.replaceState(null, '', '#/p/' + id)", current.get('id', 'default'))  # refresh on the project page
    page.reload()


def frame(page):
    return page.frame_locator('iframe:not(.staging)')


def heading(page, title):
    return frame(page).get_by_role('heading', name=title)


def home(page):
    page.locator('#home-link').click()
    expect(page.get_by_role('heading', name='你想做点什么？')).to_be_visible()


def entry(page, title):
    return page.locator('#projects').get_by_role('button', name=re.compile('^' + re.escape(title)))


def stored(page, key):
    return json.loads(page.evaluate('key => localStorage.getItem(key)', key) or 'null')


def build_new(page, title, calls=None):
    def route_generate(route):
        body = route.request.post_data_json
        if calls is not None:
            calls.append(body['stage'])
        if body['stage'] == 'plan':
            route.fulfill(status=200, json={'plan': {'name': title, 'features': ['F'], 'checks': ['C']}})
        else:
            route.fulfill(status=200, json={'html': HTML.format(title=title)})
    page.route('**/api/generate', route_generate)
    page.get_by_role('button', name='新想法').click()
    page.get_by_role('textbox', name='描述你想做的应用').fill(f'Make {title}')
    page.get_by_role('button', name='生成应用').click()
    expect(heading(page, title)).to_be_visible()
    expect(page.locator('#preview-tag')).to_have_text('可试用')
    page.unroute('**/api/generate')


def new_case(page):
    no_cloud(page)
    seed(page, project('p1', 'Old app', 1000, count=2))
    expect(heading(page, 'Old app')).to_be_visible()
    build_new(page, 'New app')
    expect(page.locator('#versions').get_by_role('button', name=re.compile('^版本'))).to_have_count(1)
    expect(page.get_by_role('button', name=re.compile('^版本 1 · New app'))).to_be_visible()
    home(page)
    expect(page.get_by_role('heading', name='我的项目')).to_be_visible()
    expect(page.locator('#projects li')).to_have_count(2)
    expect(page.locator('#projects li').first).to_contain_text('New app')
    expect(page.locator('#projects li').first).to_contain_text('当前')
    expect(entry(page, 'Old app')).to_contain_text('1 个版本')
    archive = stored(page, ARCHIVE)['projects']
    assert [p['id'] for p in archive] == ['p1'], archive
    assert archive[0]['versions'][0]['data'] == [['count', '2']], archive
    assert stored(page, KEY)['id'] not in ('p1', None)
    print('a new idea becomes its own project and the old one moves to the list')


def open_case(page):
    no_cloud(page)
    seed(page, project('p2', 'Second app', 2000), [project('p1', 'Old app', 1000, count=2)])
    expect(heading(page, 'Second app')).to_be_visible()
    calls = []
    page.route('**/api/generate', lambda route: (calls.append(1), route.abort())[1])
    home(page)
    entry(page, 'Old app').click()
    expect(heading(page, 'Old app')).to_be_visible()
    expect(frame(page).locator('#count')).to_have_text('2')
    expect(page.get_by_role('button', name='提交修改')).to_be_visible()
    page.reload()
    expect(heading(page, 'Old app')).to_be_visible()
    expect(frame(page).locator('#count')).to_have_text('2')
    home(page)
    expect(page.locator('#projects li').first).to_contain_text('Old app')
    expect(entry(page, 'Second app')).to_be_visible()
    assert not calls, 'opening a project must not call the model'
    assert stored(page, KEY)['id'] == 'p1'
    print('opening an older project restores its version and data, also after reload')


def delete_case(page):
    no_cloud(page)
    seed(page, project('p2', 'Second app', 2000), [project('p1', 'Old app', 1000)])
    expect(heading(page, 'Second app')).to_be_visible()
    home(page)
    page.get_by_role('button', name='更多操作 Old app', exact=True).click()
    page.get_by_role('menuitem', name='删除项目').click()
    dialog = page.get_by_role('dialog', name='删除「Old app」？')
    expect(dialog).to_contain_text('不可恢复')
    dialog.get_by_role('button', name='取消').click()
    expect(dialog).to_be_hidden()
    expect(entry(page, 'Old app')).to_be_visible()
    page.get_by_role('button', name='更多操作 Old app', exact=True).click()
    page.get_by_role('menuitem', name='删除项目').click()
    dialog.get_by_role('button', name='删除', exact=True).click()
    expect(entry(page, 'Old app')).to_have_count(0)
    expect(entry(page, 'Second app')).to_be_visible()
    page.reload()
    expect(page.get_by_role('heading', name='你想做点什么？')).to_be_visible()
    expect(entry(page, 'Second app')).to_be_visible()
    expect(entry(page, 'Old app')).to_have_count(0)
    assert stored(page, ARCHIVE)['projects'] == []
    print('deleting asks in a dialog, cancel keeps the project, and it stays gone after reload')


def limit_case(page):
    no_cloud(page)
    archive = [project(f'a{i}', f'Archived {i}', i * 10) for i in range(1, 10)]
    seed(page, project('cur', 'Current app', 5000), archive)
    expect(heading(page, 'Current app')).to_be_visible()
    build_new(page, 'Eleventh app')
    home(page)
    expect(page.locator('#projects li')).to_have_count(10)
    expect(entry(page, 'Archived 1')).to_have_count(0)
    expect(entry(page, 'Archived 2')).to_be_visible()
    expect(entry(page, 'Current app')).to_be_visible()
    print('the eleventh project removes the least recently updated one')


def migrate_case(page):
    no_cloud(page)
    legacy = project('x', 'Legacy app', 1000)
    del legacy['id']
    seed(page, legacy)
    expect(heading(page, 'Legacy app')).to_be_visible()
    home(page)
    expect(entry(page, 'Legacy app')).to_be_visible()
    assert stored(page, KEY)['id'] == 'default'
    print('a project saved before the list existed gets the id "default"')


class Cloud:
    """In-memory stand-in for /api(/v1)/projects and /projects/{id}."""

    def __init__(self, projects=None):
        self.projects = {p['id']: p for p in projects or []}
        self.calls = []

    def handle(self, route):
        request = route.request
        path = request.url.split('127.0.0.1:4320')[1].split('?')[0]
        pid = path.rsplit('/projects', 1)[1].lstrip('/')
        self.calls.append((request.method, pid))
        if request.method == 'GET' and not pid:
            summaries = sorted(({'id': p['id'], 'title': p['versions'][0].get('title') or p['versions'][0]['idea'],
                                 'savedAt': p['savedAt'], 'versionCount': len(p['versions'])}
                                for p in self.projects.values()), key=lambda s: -s['savedAt'])
            route.fulfill(status=200, json={'projects': summaries})
        elif request.method == 'GET':
            found = self.projects.get(pid)
            if found:
                route.fulfill(status=200, json={'project': {k: found[k] for k in ('versions', 'selected', 'savedAt')}})
            else:
                route.fulfill(status=404, json={'code': 'not_found'})
        elif request.method == 'PUT':
            body = request.post_data_json
            self.projects[pid] = {'id': pid, **body}
            route.fulfill(status=200, json={'savedAt': body['savedAt']})
        elif request.method == 'DELETE':
            self.projects.pop(pid, None)
            route.fulfill(status=200, json={'deleted': True})


def attach(page, cloud):
    page.route(re.compile(r'.*/api(/v1)?/projects(/[^/?]*)?(\?.*)?$'), cloud.handle)


def cloud_restore_case(page):
    cloud = Cloud([project('p1', 'Old app', 1000, count=2), project('p2', 'Second app', 2000)])
    attach(page, cloud)
    page.goto(URL)
    # The home page lists the restored projects instead of opening one.
    expect(page.locator('#projects li')).to_have_count(2)
    expect(page.locator('#projects li').first).to_contain_text('Second app')
    entry(page, 'Old app').click()
    expect(heading(page, 'Old app')).to_be_visible()
    expect(frame(page).locator('#count')).to_have_text('2')
    home(page)
    page.get_by_role('button', name='更多操作 Second app', exact=True).click()
    page.get_by_role('menuitem', name='删除项目').click()
    page.get_by_role('dialog').get_by_role('button', name='删除', exact=True).click()
    expect(entry(page, 'Second app')).to_have_count(0)
    deadline = time.time() + 5
    while time.time() < deadline and 'p2' in cloud.projects:
        page.wait_for_timeout(200)
    assert ('DELETE', 'p2') in cloud.calls and 'p2' not in cloud.projects, cloud.calls
    print('an empty browser restores every cloud project, and deletes reach the cloud')


def cloud_upload_case(page):
    cloud = Cloud()
    page.goto(URL)
    page.evaluate("""({key, archiveKey, current, archive}) => {
      localStorage.setItem(key, JSON.stringify(current));
      localStorage.setItem(archiveKey, JSON.stringify({ projects: archive }));
    }""", {'key': KEY, 'archiveKey': ARCHIVE, 'current': project('p2', 'Second app', 2000),
           'archive': [project('p1', 'Old app', 1000)]})
    page.evaluate("id => history.replaceState(null, '', '#/p/' + id)", 'p2')  # refresh on the project page
    attach(page, cloud)
    page.reload()
    expect(heading(page, 'Second app')).to_be_visible()
    deadline = time.time() + 5
    while time.time() < deadline and len(cloud.projects) < 2:
        page.wait_for_timeout(200)
    assert sorted(cloud.projects) == ['p1', 'p2'], cloud.calls
    assert 'pending' not in cloud.projects['p2']
    print('every browser project missing from the cloud is uploaded under its own id')


cases = {'new': new_case, 'open': open_case, 'delete': delete_case, 'limit': limit_case,
         'migrate': migrate_case, 'cloud-restore': cloud_restore_case, 'cloud-upload': cloud_upload_case}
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
            page.set_default_timeout(5000)
            try:
                cases[case](page)
            except Exception as error:
                errors.append(case)
                print(f'{case}: {str(error)[:300]}', flush=True)
            finally:
                context.close()
        browser.close()
        if errors:
            raise SystemExit(f'Failed: {", ".join(errors)}')
finally:
    server.terminate()
    server.wait(timeout=10)
