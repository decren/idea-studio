"""Browser regression for the home-page privacy notice."""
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
CLOUD = '生成的应用和数据会保存到云端，请勿填写真实账号、密码等敏感信息。'
LOCAL = '数据保存在当前浏览器，请勿填写真实账号、密码等敏感信息。'
PROJECTS = re.compile(r'.*/api(/v1)?/projects.*')


def cloud_case(page):
    page.route(PROJECTS, lambda route: route.fulfill(status=200, json={'projects': []}))
    page.goto(URL)
    expect(page.locator('#privacy-note')).to_have_text(CLOUD)
    print('cloud notice shown when the project API answers')


def local_case(page):
    page.route(PROJECTS, lambda route: route.fulfill(status=404, json={}))
    page.goto(URL)
    expect(page.locator('#privacy-note')).to_have_text(LOCAL)
    print('browser-only notice shown when there is no project API')


def narrow_case(page):
    page.set_viewport_size({'width': 375, 'height': 800})
    page.route(PROJECTS, lambda route: route.fulfill(status=200, json={'projects': []}))
    page.goto(URL)
    note = page.locator('#privacy-note')
    expect(note).to_be_visible()
    expect(note).to_be_in_viewport()
    assert page.evaluate('document.documentElement.scrollWidth') == 375
    print('notice fits at 375 px without horizontal scrolling')


cases = {'cloud': cloud_case, 'local': local_case, 'narrow': narrow_case}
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
                print(f'{case}: {str(error)[:200]}', flush=True)
            finally:
                context.close()
        browser.close()
        if errors:
            raise SystemExit(f'Failed: {", ".join(errors)}')
finally:
    server.terminate()
    server.wait(timeout=10)
