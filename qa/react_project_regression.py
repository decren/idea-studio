"""Browser regressions for generated React projects: build, partial edit, compile repair, file tree, zip, legacy HTML."""
import io
import json
import re
import sys
import zipfile

from playwright.sync_api import expect

from _harness import URL, run

KEY = 'idea-workshop.projects.v2'
PLAN = {'name': '计数器', 'features': ['点击加一'], 'checks': ['数字会增加']}
APP = """import { useState, useEffect } from 'react';
import Counter from './components/Counter.jsx';
import Extra from './components/Extra.jsx';
import './index.css';

export default function App() {
  const [count, setCount] = useState(() => Number(localStorage.getItem('count') || 0));
  useEffect(() => { localStorage.setItem('count', String(count)); }, [count]);
  return <main><h1>计数器</h1><Counter value={count} onAdd={() => setCount(count + 1)} /><Extra /></main>;
}
"""
COUNTER = """export default function Counter({ value, onAdd }) {
  return <p><output aria-label="当前数字">{value}</output> <button type="button" onClick={onAdd}>加一</button></p>;
}
"""
EXTRA = 'export default function Extra() { return <p>附加说明</p>; }\n'
APP_WITHOUT_EXTRA = APP.replace("import Extra from './components/Extra.jsx';\n", '').replace('<Extra />', '')
LEGACY = '<!doctype html><html><head></head><body><h1>旧版页面</h1><button type="button">OK</button></body></html>'


def files(**items):
    return [{'path': path, 'content': content} for path, content in items.items()]


def project_files():
    return files(**{'src/App.jsx': APP, 'src/components/Counter.jsx': COUNTER,
                    'src/components/Extra.jsx': EXTRA, 'src/index.css': 'main { font-family: sans-serif; }'})


def no_cloud(page):
    page.route(re.compile(r'.*/api(/v1)?/projects.*'), lambda route: route.fulfill(status=404, json={}))


def frame(page):
    return page.frame_locator('iframe:not(.staging)')


def generate(page, replies, requests):
    """Answer each stage from `replies` (stage -> list of bodies) and record the requests."""
    def handle(route):
        body = route.request.post_data_json
        requests.append(body)
        queue = replies.get(body['stage']) or []
        if queue:
            route.fulfill(status=200, json=queue.pop(0))
        else:
            route.fulfill(status=502, json={'code': 'model', 'error': f'unexpected {body["stage"]}'})
    page.route('**/api/generate', handle)


def build(page, requests):
    generate(page, {'plan': [{'plan': PLAN}], 'build': [{'files': project_files()}]}, requests)
    page.goto(URL)
    page.get_by_role('textbox', name='描述你想做的应用').fill('做一个计数器')
    page.get_by_role('button', name='生成应用').click()
    expect(frame(page).get_by_role('heading', name='计数器')).to_be_visible(timeout=15000)


def build_case(page):
    no_cloud(page)
    requests = []
    build(page, requests)
    assert requests[1]['format'] == 'react', requests[1]
    frame(page).get_by_role('button', name='加一').click()
    expect(frame(page).get_by_label('当前数字')).to_have_text('1')
    stored = json.loads(page.evaluate('key => localStorage.getItem(key)', KEY))
    assert [f['path'] for f in stored['versions'][0]['files']][0] == 'src/App.jsx', stored['versions'][0].keys()
    assert 'html' not in stored['versions'][0]
    page.reload()
    expect(frame(page).get_by_label('当前数字')).to_have_text('1', timeout=15000)
    print('a new idea becomes a React project that runs, keeps its data and survives refresh')


def artifact_case(page):
    no_cloud(page)
    build(page, [])
    preview_tab = page.get_by_role('tab', name='应用预览', exact=True)
    artifact_tab = page.get_by_role('tab', name='生成产物', exact=True)
    expect(preview_tab).to_have_attribute('aria-selected', 'true')
    expect(artifact_tab).to_be_visible()
    frame(page).get_by_role('button', name='加一').click()
    expect(frame(page).get_by_label('当前数字')).to_have_text('1')
    artifact_tab.click()
    expect(artifact_tab).to_have_attribute('aria-selected', 'true')
    expect(preview_tab).to_have_attribute('aria-selected', 'false')
    expect(page.get_by_role('dialog', name='生成产物')).to_have_count(0)
    panel = page.get_by_role('tabpanel', name='生成产物')
    expect(panel).to_be_visible()
    expect(page.locator('iframe:not(.staging)')).to_be_hidden()
    expect(panel).to_contain_text('React + Vite 工程')
    tree = page.get_by_role('navigation', name='文件目录')
    for name in ['package.json', 'vite.config.js', 'index.html', 'README.md', 'main.jsx', 'App.jsx', 'Counter.jsx']:
        expect(tree.get_by_role('button', name=name, exact=True)).to_be_visible()
    components = tree.get_by_role('button', name='components', exact=True)
    expect(components).to_have_attribute('aria-expanded', 'true')
    components.click()
    expect(components).to_have_attribute('aria-expanded', 'false')
    expect(tree.get_by_role('button', name='Counter.jsx', exact=True)).to_be_hidden()
    expect(tree.get_by_role('button', name='package.json', exact=True)).to_be_visible()
    components.click()
    expect(components).to_have_attribute('aria-expanded', 'true')
    expect(tree.get_by_role('button', name='Counter.jsx', exact=True)).to_be_visible()
    src = tree.get_by_role('button', name='src', exact=True)
    src.click()
    expect(tree.get_by_role('button', name='App.jsx', exact=True)).to_be_hidden()
    expect(tree.get_by_role('button', name='package.json', exact=True)).to_be_visible()
    src.click()
    expect(tree.get_by_role('button', name='App.jsx', exact=True)).to_be_visible()
    tree.get_by_role('button', name='Counter.jsx', exact=True).click()
    expect(page.locator('#artifact-path')).to_have_text('src/components/Counter.jsx')
    expect(page.locator('#artifact-code')).to_contain_text('export default function Counter')
    with page.expect_download() as info:
        page.get_by_role('button', name='下载工程').click()
    download = info.value
    assert download.suggested_filename.endswith('.zip'), download.suggested_filename
    archive = zipfile.ZipFile(io.BytesIO(open(download.path(), 'rb').read()))
    names = set(archive.namelist())
    root = sorted(names)[0].split('/')[0]
    for path in ['package.json', 'vite.config.js', 'index.html', 'README.md', 'src/main.jsx', 'src/App.jsx',
                 'src/components/Counter.jsx', 'src/index.css']:
        assert f'{root}/{path}' in names, (path, names)
    package = json.loads(archive.read(f'{root}/package.json'))
    assert package['dependencies']['react'] == '18.3.1' and 'vite' in package['devDependencies'], package
    assert archive.read(f'{root}/src/App.jsx').decode() == APP
    preview_tab.click()
    expect(preview_tab).to_have_attribute('aria-selected', 'true')
    expect(panel).to_be_hidden()
    expect(frame(page).get_by_label('当前数字')).to_have_text('1')
    print('the artifact is a peer tab of the preview, its file tree collapses folders and downloads a complete Vite project')


def edit_case(page):
    no_cloud(page)
    requests = []
    build(page, requests)
    page.unroute('**/api/generate')
    changed = COUNTER.replace('加一', '加 1')
    generate(page, {'edit': [{'files': files(**{'src/components/Counter.jsx': changed, 'src/App.jsx': APP_WITHOUT_EXTRA}),
                              'deleted': ['src/components/Extra.jsx']}]}, requests)
    page.get_by_role('textbox', name='描述你想做的应用').fill('按钮改成加 1，去掉附加说明')
    page.get_by_role('button', name='提交修改').click()
    expect(frame(page).get_by_role('button', name='加 1')).to_be_visible(timeout=15000)
    expect(frame(page).get_by_text('附加说明')).to_have_count(0)
    edit = requests[-1]
    assert edit['format'] == 'react' and 'html' not in edit, edit.keys()
    assert {f['path'] for f in edit['files']} == {f['path'] for f in project_files()}, edit['files']
    stored = json.loads(page.evaluate('key => localStorage.getItem(key)', KEY))
    latest, first = stored['versions'][0], stored['versions'][1]
    assert {f['path'] for f in latest['files']} == {'src/App.jsx', 'src/components/Counter.jsx', 'src/index.css'}
    assert any(f['path'] == 'src/components/Extra.jsx' for f in first['files'])
    print('an edit merges changed files, deletes removed ones and leaves the previous version intact')


def repair_case(page):
    no_cloud(page)
    requests = []
    broken = APP.replace("import { useState, useEffect } from 'react';", "import { useState, useEffect } from 'react';\nimport axios from 'axios';")
    generate(page, {'plan': [{'plan': PLAN}],
                    'build': [{'files': files(**{'src/App.jsx': broken, 'src/components/Counter.jsx': COUNTER,
                                                  'src/components/Extra.jsx': EXTRA})}],
                    'repair': [{'files': files(**{'src/App.jsx': APP}), 'deleted': []}]}, requests)
    page.goto(URL)
    page.get_by_role('textbox', name='描述你想做的应用').fill('做一个计数器')
    page.get_by_role('button', name='生成应用').click()
    expect(frame(page).get_by_role('heading', name='计数器')).to_be_visible(timeout=15000)
    repair = requests[-1]
    assert repair['stage'] == 'repair' and repair['format'] == 'react', repair
    assert 'axios' in repair['issue'] and 'src/App.jsx' in repair['issue'], repair['issue']
    assert any(f['path'] == 'src/App.jsx' and 'axios' in f['content'] for f in repair['files'])
    print('an import of an unavailable package is caught before running and repaired with the file named')


def partial_case(page):
    no_cloud(page)
    requests = []
    partial = files(**{'src/components/Counter.jsx': COUNTER, 'src/components/Extra.jsx': EXTRA})

    def handle(route):
        body = route.request.post_data_json
        requests.append(body)
        if body['stage'] == 'plan':
            route.fulfill(status=200, json={'plan': PLAN})
        elif body['stage'] == 'build':
            route.fulfill(status=422, json={'code': 'invalid_output', 'error': '这次没有生成完整的工程，缺少 src/App.jsx 或文件不完整。', 'candidate': partial})
        else:
            route.fulfill(status=200, json={'files': files(**{'src/App.jsx': APP, 'src/index.css': 'main {}'}), 'deleted': []})
    page.route('**/api/generate', handle)
    page.goto(URL)
    page.get_by_role('textbox', name='描述你想做的应用').fill('做一个计数器')
    page.get_by_role('button', name='生成应用').click()
    expect(frame(page).get_by_role('button', name='加一')).to_be_visible(timeout=15000)
    repair = requests[-1]
    assert repair['stage'] == 'repair' and repair['format'] == 'react', repair
    assert {f['path'] for f in repair['files']} == {'src/components/Counter.jsx', 'src/components/Extra.jsx'}, repair
    print('an incomplete build is repaired from the files it did finish')


def legacy_case(page):
    no_cloud(page)
    page.add_init_script(f"""(() => {{
      if (window.top !== window || sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('{KEY}', JSON.stringify({{ id: 'old', selected: 'v1', pending: null, savedAt: 1,
        versions: [{{ id: 'v1', number: 1, idea: '旧版', html: {json.dumps(LEGACY)}, data: [] }}] }}));
    }})()""")
    page.goto(URL + '/#/p/old')
    expect(frame(page).get_by_role('heading', name='旧版页面')).to_be_visible(timeout=15000)
    page.get_by_role('tab', name='生成产物', exact=True).click()
    expect(page.get_by_role('tabpanel', name='生成产物')).to_contain_text('单文件版本')
    expect(page.get_by_role('button', name='下载 HTML')).to_be_visible()
    expect(page.locator('#artifact-code')).to_contain_text('旧版页面')
    print('single-file versions still open and download as HTML')


cases = {'build': build_case, 'artifact': artifact_case, 'edit': edit_case, 'repair': repair_case, 'partial': partial_case, 'legacy': legacy_case}
run(cases, sys.argv[1:])
