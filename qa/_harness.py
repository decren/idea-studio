"""Shared runner for the browser regressions that use qa/fixture.mjs."""
import os
import subprocess
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:4320'


def run(cases, selected, extra_env=None):
    env = {**os.environ, 'MODEL_PROVIDER': 'ollama', 'PUBLIC_MODE': '0', 'ENABLE_DEMO_MODES': '1', **(extra_env or {})}
    server = subprocess.Popen(['node', 'qa/fixture.mjs'], cwd=ROOT, env=env)
    try:
        for _ in range(50):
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
            for case in selected or cases:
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
