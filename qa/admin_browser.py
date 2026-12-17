"""Chromium smoke test of the admin form against an isolated fake gateway."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
url = "http://127.0.0.1:4321/admin"
token = "admin-browser-fixture-only-at-least-32"
script = """
import { createAppServer } from './server.mjs';
createAppServer({admin: {
  token: process.env.FIXTURE_TOKEN,
  path: process.env.FIXTURE_SETTINGS,
  allowlist: ['https://gateway.example/v1'],
  fetchModel: async () => Response.json({choices:[{message:{content:'OK'}}]}),
}}).listen(4321, '127.0.0.1');
"""
with TemporaryDirectory() as directory:
    env = {**os.environ, "FIXTURE_TOKEN": token, "FIXTURE_SETTINGS": f"{directory}/settings.json", "MODEL_PROVIDER": "ollama"}
    server = subprocess.Popen(["node", "--input-type=module", "-e", script], cwd=root, env=env)
    try:
        for _ in range(40):
            try:
                with urlopen(url, timeout=1):
                    break
            except OSError:
                if server.poll() is not None:
                    raise RuntimeError("Admin fixture did not start")
                time.sleep(.1)
        else:
            raise RuntimeError("Admin fixture did not respond")
        with sync_playwright() as engine:
            browser = engine.chromium.launch(channel=os.getenv("PW_CHANNEL") or "chrome")
            page = browser.new_page()
            page.goto(url)
            page.get_by_label("管理员访问令牌").fill(token)
            page.get_by_role("button", name="登录").click()
            page.get_by_label("模型网关").select_option("https://gateway.example/v1")
            page.get_by_label("模型 ID").fill("test-cloud")
            page.get_by_label("上下文上限").fill("128000")
            page.get_by_label("输出上限").fill("12000")
            page.get_by_label("API Key").fill("fixture-secret")
            page.get_by_role("button", name="测试连接").click()
            expect(page.get_by_role("status")).to_have_text("连接成功。")
            page.get_by_role("button", name="保存设置").click()
            expect(page.get_by_role("status")).to_contain_text("设置已保存")
            expect(page.get_by_label("API Key")).to_have_value("")
            expect(page.get_by_text("· 已配置", exact=True)).to_be_visible()
            page.get_by_role("button", name="退出管理").click()
            expect(page.get_by_label("管理员访问令牌")).to_be_visible()
            expect(page.get_by_label("模型网关")).to_be_hidden()
            browser.close()
            print("Admin browser smoke passed: login, probe, save, redaction, logout.")
    finally:
        server.terminate()
        server.wait(timeout=10)
