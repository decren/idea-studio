"""Browser regressions for page addresses, loading state, project rename and version deletion."""
import json
import re
import sys

from playwright.sync_api import expect

from _harness import URL, run

KEY = 'idea-workshop.projects.v2'
ARCHIVE = 'idea-workshop.archive.v1'
HOME = '你想做点什么？'
HTML = '<!doctype html><html><head></head><body><h1>{title}</h1><button type="button">OK</button></body></html>'


def version(pid, number, title):
    return {'id': f'{pid}-v{number}', 'number': number, 'idea': title, 'title': title,
            'html': HTML.format(title=title), 'data': []}


def project(pid, title, saved_at, versions=1):
    items = [version(pid, n, f'{title} v{n}') for n in range(versions, 0, -1)]
    return {'id': pid, 'selected': items[0]['id'], 'pending': None, 'savedAt': saved_at, 'versions': items}


def no_cloud(page):
    page.route(re.compile(r'.*/api(/v1)?/projects.*'), lambda route: route.fulfill(status=404, json={}))


def seed(page, current, archive=None):
    """Store the projects before the first page load only, so reloads keep later changes."""
    data = json.dumps({'key': KEY, 'archiveKey': ARCHIVE, 'current': current, 'archive': archive})
    page.add_init_script(f"""(() => {{
      if (window.top !== window || sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const s = {data};
      localStorage.setItem(s.key, JSON.stringify(s.current));
      if (s.archive) localStorage.setItem(s.archiveKey, JSON.stringify({{ projects: s.archive }}));
    }})()""")


def heading(page, title):
    return page.frame_locator('iframe:not(.staging)').get_by_role('heading', name=title)


def stored(page, key):
    return json.loads(page.evaluate('key => localStorage.getItem(key)', key) or 'null')


def home_refresh_case(page):
    no_cloud(page)
    seed(page, project('p1', 'Ledger', 1000))
    page.goto(URL)
    expect(page.get_by_role('heading', name=HOME)).to_be_visible()
    expect(page.get_by_role('heading', name='我的项目')).to_be_visible()
    page.reload()
    expect(page.get_by_role('heading', name=HOME)).to_be_visible()
    expect(page.locator('#workspace')).to_be_hidden()
    print('refreshing the home page stays on the home page with the project list')


def project_url_case(page):
    no_cloud(page)
    seed(page, project('p1', 'Ledger', 1000), [project('p2', 'Todo', 500)])
    page.goto(URL)
    page.locator('#projects').get_by_role('button', name=re.compile('^Todo')).click()
    expect(heading(page, 'Todo v1')).to_be_visible()
    assert page.url.endswith('#/p/p2'), page.url
    page.reload()
    expect(heading(page, 'Todo v1')).to_be_visible()
    page.go_back()
    expect(page.get_by_role('heading', name=HOME)).to_be_visible()
    assert '#/p/' not in page.url, page.url
    print('a project has its own address, survives refresh, and Back returns home')


def missing_case(page):
    no_cloud(page)
    seed(page, project('p1', 'Ledger', 1000))
    page.goto(f'{URL}/#/p/gone-project')
    expect(page.get_by_role('heading', name=HOME)).to_be_visible()
    expect(page.get_by_text('这个项目不存在或已删除')).to_be_visible()
    print('an unknown project address falls back to home with a message')


def loading_case(page):
    seen = []

    def slow(route):
        seen.append(page.evaluate("""() => ({
          loading: !!document.querySelector('#loading:not([hidden])'),
          landing: !document.getElementById('landing').hidden,
          workspace: !document.getElementById('workspace').hidden })"""))
        route.fulfill(status=200, json={'projects': []})
    page.route(re.compile(r'.*/api(/v1)?/projects$'), slow)
    seed(page, project('p1', 'Ledger', 1000))
    page.goto(f'{URL}/#/p/p1')
    expect(heading(page, 'Ledger v1')).to_be_visible()
    assert seen and seen[-1] == {'loading': True, 'landing': False, 'workspace': False}, seen
    expect(page.locator('#loading')).to_be_hidden()
    print('only the loading message shows while projects are read')


def workspace_entry_case(page):
    no_cloud(page)
    seed(page, project('p1', 'Ledger', 1000))
    page.goto(f'{URL}/#/p/p1')
    expect(heading(page, 'Ledger v1')).to_be_visible()
    page.get_by_role('button', name='我的项目').click()
    expect(page.get_by_role('heading', name='我的项目')).to_be_visible()
    assert '#/p/' not in page.url, page.url
    print('the workspace has a My projects entry back to the list')


def rename_case(page):
    uploads = []

    def cloud(route):
        if route.request.method == 'PUT':
            uploads.append(route.request.post_data_json)
            route.fulfill(status=200, json={'ok': True})
        elif route.request.url.endswith('/projects'):
            route.fulfill(status=200, json={'projects': []})
        else:
            route.fulfill(status=404, json={})
    page.route(re.compile(r'.*/api(/v1)?/projects.*'), cloud)
    seed(page, project('p1', 'Ledger', 1000))
    page.goto(URL)
    page.locator('#projects li').first.get_by_role('button', name=re.compile('^更多操作')).click()
    page.get_by_role('menuitem', name='重命名').click()
    page.get_by_role('textbox', name='项目名称').fill('我的账本')
    page.get_by_role('textbox', name='项目名称').press('Enter')
    expect(page.locator('#projects li').first).to_contain_text('我的账本')
    page.reload()
    expect(page.locator('#projects li').first).to_contain_text('我的账本')
    page.wait_for_timeout(1500)
    assert any((body.get('project') or body).get('name') == '我的账本' for body in uploads), uploads[-1:] 
    print('a renamed project keeps its name after refresh and uploads it')


def delete_version_case(page):
    no_cloud(page)
    seed(page, project('p1', 'Ledger', 1000, versions=2))
    page.goto(f'{URL}/#/p/p1')
    expect(heading(page, 'Ledger v2')).to_be_visible()
    versions = page.locator('#versions')
    # Every row has the same menu; the current version cannot be deleted.
    expect(versions.get_by_role('button', name=re.compile('^更多操作'))).to_have_count(2)
    versions.get_by_role('button', name='更多操作 版本 2').click()
    expect(page.get_by_role('menuitem', name=re.compile('^删除版本'))).to_be_disabled()
    page.keyboard.press('Escape')
    expect(page.get_by_role('menu')).to_be_hidden()
    versions.get_by_role('button', name='更多操作 版本 1').click()
    page.get_by_role('menuitem', name='删除版本').click()
    dialog = page.get_by_role('dialog', name='删除版本 1？')
    dialog.get_by_role('button', name='取消').click()
    expect(versions.get_by_role('button', name=re.compile('^版本'))).to_have_count(2)
    versions.get_by_role('button', name='更多操作 版本 1').click()
    page.get_by_role('menuitem', name='删除版本').click()
    dialog.get_by_role('button', name='删除', exact=True).click()
    expect(versions.get_by_role('button', name=re.compile('^版本'))).to_have_count(1)
    page.reload()
    expect(versions.get_by_role('button', name=re.compile('^版本'))).to_have_count(1)
    assert [v['number'] for v in stored(page, KEY)['versions']] == [2]
    print('versions use a … menu; deletion asks in a dialog; the current one cannot be deleted')


cases = {'home-refresh': home_refresh_case, 'project-url': project_url_case, 'missing': missing_case,
         'loading': loading_case, 'workspace-entry': workspace_entry_case, 'rename': rename_case,
         'delete-version': delete_version_case}
run(cases, sys.argv[1:])
