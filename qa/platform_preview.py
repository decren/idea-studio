"""Run trusted, layout-independent baseline checks against a generated application."""
import json
import sys

from playwright.sync_api import expect, sync_playwright


class VerificationFailure(Exception):
    pass


def open_preview(page, url):
    page.goto(url, wait_until="domcontentloaded")
    page.evaluate("""async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Preview artifact unavailable');
      const {html} = await response.json();
      const {mountPlatformPreview} = await import('/platform-preview.js');
      const mount = document.createElement('main');
      document.body.replaceChildren(mount);
      mountPlatformPreview(mount, html, url + '/records');
      mount.querySelector('iframe').style.width = '100%';
      mount.querySelector('iframe').style.height = '700px';
    }""", url)
    return page.frame_locator("iframe")


def verify(url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        try:
            page = browser.new_page()
            page.set_default_timeout(5000)
            frame = open_preview(page, url)
            frame.locator("#record-value").fill("测试验收记录")
            frame.locator("#save-record").click()
            try:
                expect(frame.locator("#record-list")).to_contain_text("测试验收记录", timeout=5000)
            except AssertionError as error:
                records = page.request.get(url + "/records").json()
                if any(row["data"].get("value") == "测试验收记录" for row in records):
                    raise VerificationFailure("后端确实保存了记录，但保存后列表未更新。请在新增成功后重新调用 atomsRecords.list() 并渲染。") from error
                raise VerificationFailure("点击保存后业务 API 没有保存记录。请检查按钮事件、atomsRecords.add() 和提交的数据。") from error
            records = page.request.get(url + "/records").json()
            if not any(row["data"].get("value") == "测试验收记录" for row in records):
                raise VerificationFailure("界面显示了记录，服务端查不到对应数据。请先确认业务 API 保存成功。")
            page.close()
            fresh = browser.new_page()
            fresh.set_default_timeout(5000)
            frame = open_preview(fresh, url)
            expect(frame.locator("#record-list")).to_contain_text("测试验收记录", timeout=5000)
        finally:
            browser.close()


if __name__ == "__main__":
    try:
        verify(sys.argv[1])
    except VerificationFailure as error:
        print(json.dumps({"status": "failed", "evidence": [str(error)]}, ensure_ascii=False))
    except Exception as error:
        if "BrowserType.launch" in str(error):
            print(json.dumps({"status": "blocked", "evidence": ["验收浏览器不可用。"]}, ensure_ascii=False))
        else:
            print(json.dumps({"status": "failed", "evidence": [
                "浏览器未能通过保存并重新读取记录的检查。检查 #record-value、#save-record、#record-list 和 atomsRecords 接口。"
            ]}, ensure_ascii=False))
    else:
        print(json.dumps({"status": "passed", "evidence": [
            "浏览器填写并保存测试记录。",
            "业务 API 返回已保存的数据。",
            "独立浏览器会话从服务端读取测试记录。"
        ]}, ensure_ascii=False))
