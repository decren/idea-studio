"""Check the standalone prototype shows agent steps and plan points."""
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

page_url = (Path(__file__).resolve().parents[1] / 'docs/assets/idea-studio-prototype.html').as_uri()
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome')
    for width in (1280, 375):
        for has_uuid in (True, False):
            page = browser.new_page(viewport={'width': width, 'height': 800})
            failures = []
            page.on('pageerror', lambda error: failures.append(str(error)))
            if not has_uuid:
                page.add_init_script("Object.defineProperty(crypto, 'randomUUID', {value: undefined})")
            page.goto(page_url)
            page.evaluate("""() => {
              window.seen = [];
              new MutationObserver(() => {
                const step = document.querySelector('#steps li[data-state=active]')?.textContent;
                const entry = step && [step, !document.getElementById('plan-note').hidden];
                if (entry && window.seen.at(-1)?.[0] !== step) window.seen.push(entry);
              }).observe(document.getElementById('work'), {subtree: true, childList: true, attributes: true});
            }""")
            page.get_by_role('button', name='旅行行程规划').click()
            page.get_by_role('button', name='生成应用').click()
            expect(page.locator('#plan')).to_contain_text('按日期添加行程')
            expect(page.locator('#badge')).to_have_text('可试用 · V1')
            expect(page.locator('#steps')).to_be_hidden()
            assert page.evaluate('document.documentElement.scrollWidth') == width
            page.locator('#edit').fill('突出待处理项目')
            page.get_by_role('button', name='提交修改').click()
            expect(page.locator('#badge')).to_have_text('可试用 · V2')
            seen = page.evaluate('window.seen')
            assert seen == [['梳理需求', False], ['制作应用', True], ['检查运行', True],
                            ['修改应用', True], ['检查运行', True]], seen
            page.reload()
            expect(page.locator('#badge')).to_have_text('可试用 · V2')
            expect(page.locator('#plan')).to_contain_text('标记准备完成')
            assert not failures, failures
            page.close()
    browser.close()
print('prototype steps, plan points, edits and refresh work at both widths, with and without randomUUID')
