"""Browser regression for the access code that gates generation."""
import sys

from playwright.sync_api import expect

from _harness import URL, run

CODE = 'fixture-code-7Q4K'
KEY = 'idea-workshop.access-code'


def no_cloud(page):
    page.route('**/api/**/projects**', lambda route: route.fulfill(status=404, json={}))
    page.route('**/api/projects**', lambda route: route.fulfill(status=404, json={}))


def submit(page, idea):
    page.get_by_role('textbox', name='描述你想做的应用').fill(idea)
    page.get_by_role('button', name='生成应用').click()


def prompt_case(page):
    no_cloud(page)
    sent = []
    page.on('request', lambda request: request.url.endswith('/api/generate') and sent.append(request.headers.get('x-access-code')))
    page.goto(URL)
    submit(page, '做一个活动记录')
    expect(page.locator('#status-text')).to_contain_text('体验码')
    code = page.get_by_role('textbox', name='体验码')
    expect(code).to_be_visible()
    code.fill('wrong-code')
    page.get_by_role('button', name='确认并重试').click()
    expect(page.locator('#status-text')).to_contain_text('体验码')
    code.fill(CODE)
    page.get_by_role('button', name='确认并重试').click()
    expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='活动记录 初版')).to_be_visible()
    assert page.evaluate('key => localStorage.getItem(key)', KEY) == CODE
    assert sent[0] is None and sent[-1] == CODE, sent
    print('generation asks for the code, rejects a wrong one, then continues the same idea')


def remembered_case(page):
    no_cloud(page)
    page.goto(URL)
    page.evaluate('([key, code]) => localStorage.setItem(key, code)', [KEY, CODE])
    page.reload()
    sent = []
    page.on('request', lambda request: request.url.endswith('/api/generate') and sent.append(request.headers.get('x-access-code')))
    submit(page, '做一个活动记录')
    expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='活动记录 初版')).to_be_visible()
    expect(page.get_by_role('textbox', name='体验码')).to_be_hidden()
    assert sent and all(code == CODE for code in sent), sent
    print('a saved code is sent without asking again')


cases = {'prompt': prompt_case, 'remembered': remembered_case}
run(cases, sys.argv[1:], {'ACCESS_CODE': CODE})
