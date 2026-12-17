"""Browser regression with fixed model responses and the real local QA runner."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
html = """<!doctype html><html><head></head><body>
<label>记录<input id="record-value"></label><button id="save-record">保存</button>
<ul id="record-list"></ul>
<script>
const input = document.querySelector('#record-value');
const list = document.querySelector('#record-list');
async function render() {
  const rows = await atomsRecords.list();
  list.replaceChildren(...rows.map(row => {
    const li = document.createElement('li');
    li.textContent = row.data.value;
    return li;
  }));
}
document.querySelector('#save-record').onclick = async () => {
  await atomsRecords.add({value: input.value}, crypto.randomUUID());
  await render();
};
render();
</script></body></html>"""
bootstrap = """
import {createAppServer} from './server.mjs';
const html=FIXTURE_HTML;
const server=createAppServer({
  fullstackDirectory:process.env.FULLSTACK_DATA_PATH,
  runModel:async stage=>stage==='plan'
    ?JSON.stringify({name:'测试记录台',features:['保存记录'],checks:['从服务端读取']})
    :html,
});
server.listen(0,'127.0.0.1',()=>console.log(server.address().port));
""".replace("FIXTURE_HTML", json.dumps(html))

with tempfile.TemporaryDirectory(prefix="atoms-platform-test-") as directory:
    environment = {**os.environ, "FULLSTACK_DATA_PATH": directory, "MODEL_PROVIDER": "ollama",
                   "PUBLIC_MODE": "0", "ENABLE_FULLSTACK": "1"}
    with subprocess.Popen(["node", "--input-type=module", "-e", bootstrap], cwd=root,
                          env=environment, stdout=subprocess.PIPE, text=True) as server:
        try:
            port = int(server.stdout.readline().strip())
            with sync_playwright() as engine:
                browser = engine.chromium.launch(channel="chrome")
                page = browser.new_page()
                page.goto(f"http://127.0.0.1:{port}/platform")
                page.locator("#idea").fill("创建一个用于验证的记录台")
                page.get_by_role("button", name="开始构建").click()
                expect(page.get_by_text("此版本通过了当前预览检查。")).to_be_visible(timeout=35_000)
                expect(page.locator("iframe")).not_to_have_attribute("inert", "")
                frame = page.frame_locator("iframe")
                frame.locator("#record-value").fill("已保存的浏览器回归记录")
                with page.expect_response(
                    lambda response: response.url.endswith("/records") and response.request.method == "POST",
                    timeout=5000,
                ) as saved:
                    frame.locator("#save-record").click()
                assert saved.value.ok, saved.value.text()
                expect(frame.locator("#record-list")).to_contain_text("已保存的浏览器回归记录")
                page.reload()
                expect(frame.locator("#record-list")).to_contain_text("已保存的浏览器回归记录")
                page.get_by_role("button", name="确认发布此版本").click()
                expect(page.locator("#notice")).to_have_text("尚未配置可用的发布目标。")
                browser.close()
        finally:
            server.terminate()
print("Passed: browser QA, server persistence, reload and deployment guard")
