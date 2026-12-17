"""Run the browser audit against an already running local audit server."""
import os
import sys
import time
from playwright.sync_api import sync_playwright

path = sys.argv[1] if len(sys.argv) > 1 else '/audit'
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel=os.getenv('PW_CHANNEL') or 'chrome')
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.goto('http://127.0.0.1:4319' + path)
    page.get_by_role('button', name='开始验收').click()
    seen = set()
    deadline = time.monotonic() + 1800
    while time.monotonic() < deadline:
        lines = page.locator('#results').inner_text().splitlines()
        for line in lines:
            if line and line not in seen:
                print(line, flush=True)
                seen.add(line)
        if '验收运行结束' in seen:
            break
        time.sleep(2)
    else:
        raise RuntimeError('Audit did not finish within 30 minutes')
    browser.close()
