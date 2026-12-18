"""Run locally with Python Playwright and Chromium against isolated responses."""
import os
from pathlib import Path
import subprocess
from urllib.request import urlopen
import json
import time

from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
url = 'http://127.0.0.1:4320'
html = '<!doctype html><html><head></head><body><h1>Existing application</h1><button>Run</button></body></html>'
env = {**os.environ, 'MODEL_PROVIDER': 'ollama', 'PUBLIC_MODE': '0', 'ENABLE_DEMO_MODES': '1'}
server = subprocess.Popen(['node', 'qa/fixture.mjs'], cwd=root, env=env)
try:
    for _ in range(40):
        try:
            with urlopen(url, timeout=1):
                break
        except OSError:
            if server.poll() is not None:
                raise RuntimeError('Fixture server did not start')
            time.sleep(.1)
    else:
        raise RuntimeError('Fixture server did not become ready')

    with sync_playwright() as engine:
        browser = engine.chromium.launch(channel=os.getenv('PW_CHANNEL') or 'chrome')
        page = browser.new_page(viewport={'width': 1280, 'height': 800})
        page.goto(url)
        result = page.evaluate("""async html => {
          const { preparePreview } = await import('/preview.js');
          const stage = document.createElement('div');
          stage.style.cssText = 'display:none;width:480px;height:260px;position:relative';
          document.body.append(stage);
          let state = 'waiting';
          const pending = preparePreview({ stage, html, initial: [], onChange() {} })
            .then(preview => { state = 'ready'; preview.dispose(); }, error => { state = error.message; });
          await new Promise(resolve => setTimeout(resolve, 5200));
          const hiddenState = state;
          stage.style.display = 'block';
          await pending;
          stage.remove();
          return [hiddenState, state];
        }""", html)
        assert result == ['waiting', 'ready'], result
        print('1 passed: zero-sized parent waits beyond timeout and validates once laid out')

        page.evaluate("""html => {
          localStorage.setItem('idea-workshop.projects.v2', JSON.stringify({
            selected: 'second', pending: null,
            versions: [
              {id:'second',number:2,idea:'Second',html,data:[]},
              {id:'first',number:1,idea:'First',html,data:[]}
            ]
          }));
        }""", html)
        page.evaluate("history.replaceState(null, '', '#/p/default')")  # refresh on the project page
        page.reload()
        field = page.get_by_role('textbox', name='描述你想做的应用')
        expect(page.get_by_role('button', name='提交修改')).to_be_enabled()
        page.get_by_role('button', name='新想法').click()
        field.fill('Unfinished new idea')

        def failed_build(route):
            if route.request.post_data_json['stage'] == 'plan':
                route.fulfill(status=200, json={'plan': {'name': 'New', 'features': ['Build'], 'checks': ['Check']}})
            else:
                route.fulfill(status=504, json={'code': 'timeout', 'error': '这次生成时间有点长，请重试。'})

        page.route('**/api/generate', failed_build)
        page.get_by_role('button', name='生成应用').click()
        expect(page.get_by_role('button', name='重试')).to_be_visible()
        expect(field).to_have_value('Unfinished new idea')
        page.get_by_role('button', name='修改当前应用').click()
        expect(page.get_by_role('button', name='提交修改')).to_be_enabled()
        expect(field).to_have_value('')
        page.get_by_role('button', name='版本 1 · First').click()
        expect(page.get_by_role('button', name='提交修改')).to_be_enabled()
        page.reload()
        expect(page.get_by_role('button', name='提交修改')).to_be_enabled()
        page.get_by_role('button', name='继续未完成的新需求').click()
        expect(field).to_have_value('Unfinished new idea')
        page.get_by_role('button', name='修改当前应用').click()
        page.unroute('**/api/generate', failed_build)
        print('2 passed: failed build draft and edit mode survive version switching and refresh')

        requests = []

        def model(route):
            body = route.request.post_data_json
            requests.append(body)
            if body['stage'] == 'edit':
                route.fulfill(status=422, json={'code': 'invalid_output', 'error': 'Invalid model response'})
            else:
                route.fulfill(status=200, json={'html': html.replace('Existing application', 'Repaired application')})

        page.route('**/api/generate', model)
        field.fill('Adjust visible heading')
        page.get_by_role('button', name='提交修改').click()
        expect(page.frame_locator('iframe:not(.staging)').get_by_role('heading', name='Repaired application')).to_be_visible()
        assert [item['stage'] for item in requests] == ['edit', 'repair'], requests
        assert requests[1]['html'] == html
        print('3 passed: repair receives full base HTML when edit returns no candidate')
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
