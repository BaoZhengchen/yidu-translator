'use strict';
// node tests/hover.cjs — isolated Chromium with mock translations and clipboard.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 760 }, colorScheme: 'light' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => route.abort());
    page.setDefaultTimeout(4000);
    await page.setContent(`
      <style>body{font:16px/26px system-ui} p,form,div{margin:0}</style>
      <p id="first">Read <strong>this</strong> carefully.</p>
      <p id="lines">First line<br><span>Second line</span></p>
      <p id="private" data-sensitive>Do not send</p>
      <form><p id="form">Private information</p></form>
      <p id="editable" contenteditable>Draft message</p>
      <p class="ytp-caption-segment">YouTube subtitle</p>
      <p id="token">Bearer ${'a'.repeat(26)}</p>
      <p id="chinese">这是中文，无需翻译。</p>
      <p id="translated">Already translated<span class="dsrd-copy" data-ds-ignore>已翻译</span></p>
      <p id="late">Stale request</p>
      <p id="other">Other text</p>
      <section style="background:#141928;color:#eee">
        <p id="night">Night reading</p>
      </section>`);
    for (const file of ['page.js', 'hover.js']) {
      await page.addScriptTag({ path: path.join(__dirname, '../extension', file) });
    }
    await page.evaluate(() => {
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        const root = attach.call(this, options);
        if (this.dataset.dsIgnore === 'hover') window.testRoot = root;
        return root;
      };
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async value => { window.copied = value; } }
      });
      window.calls = [];
      window.failures = [];
      window.translation = () => testRoot.querySelector('article').textContent;
      window.background = () => getComputedStyle(testRoot.querySelector('section')).backgroundColor;
      window.hoverTest = createHoverTranslator({
        settings: () => ({ target: 'zh-CN' }),
        error: e => failures.push(e.message),
        async translate(texts, kind) {
          if (kind !== 'selection' || texts.length !== 1) throw Error('wrong translation kind');
          const [text] = texts;
          calls.push(text);
          if (window.delayResult) await new Promise(resolve => { window.release = resolve; });
          return ['译·' + text];
        }
      });
    });
    const alt = () => page.keyboard.down('Alt');
    const up = () => page.keyboard.up('Alt');
    const pause = () => page.waitForTimeout(480);
    const calls = () => page.evaluate(() => calls);
    const point = async selector => {
      const rect = await page.locator(selector).boundingBox();
      await page.mouse.move(rect.x + 4, rect.y + rect.height / 2);
    };
    const close = async () => page.evaluate(() => testRoot.querySelectorAll('button')[1].click());
    await alt(); await point('#first'); await pause(); await up();
    await page.evaluate(() => { hoverTest.start(); hoverTest.start(); });
    await point('#first strong'); await pause();
    await alt(); await page.waitForTimeout(180); await up(); await pause();
    assert.deepEqual(await calls(), []);
    await alt();
    await page.waitForFunction(() => hoverTest.status().done === 1);
    assert.equal(await page.evaluate(() => translation()), '译·Read this carefully.');
    assert.equal(await page.evaluate(() => background()), 'rgb(252, 252, 249)');
    await point('#first'); await pause(); await up();
    assert.deepEqual(await calls(), ['Read this carefully.']);
    await page.evaluate(() => testRoot.querySelector('button').click());
    assert.equal(await page.evaluate(() => copied), '译·Read this carefully.');
    await close();
    await alt();
    for (const selector of ['#private', '#form', '#editable', '.ytp-caption-segment',
      '#token', '#chinese', '#translated']) {
      await point(selector);
      await pause();
    }
    assert.deepEqual(await calls(), ['Read this carefully.']);
    await point('#lines span');
    await page.waitForFunction(() => hoverTest.status().done === 2);
    assert.equal(await page.evaluate(() => translation()), '译·Second line');
    await page.evaluate(() => { window.delayResult = true; });
    await point('#late');
    await page.waitForFunction(() => !!window.release);
    await page.evaluate(() => { window.delayResult = false; });
    await point('#other');
    await page.waitForFunction(() => hoverTest.status().done === 3);
    await page.evaluate(() => release());
    assert.equal(await page.evaluate(() => translation()), '译·Other text');
    await point('#night');
    await page.waitForFunction(() => hoverTest.status().done === 4);
    assert.equal(await page.evaluate(() => background()), 'rgb(25, 41, 36)');
    await up(); await close();
    await page.emulateMedia({ colorScheme: 'dark' });
    await point('#first'); await alt();
    await page.waitForFunction(() => hoverTest.status().done === 5);
    assert.equal(await page.evaluate(() => background()), 'rgb(25, 41, 36)');
    await page.emulateMedia({ colorScheme: 'light' });
    assert.equal(await page.evaluate(() => background()), 'rgb(252, 252, 249)');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-ds-ignore=hover]').count(), 0);
    await point('#other');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await pause(); await up();
    assert.equal(await page.evaluate(() => hoverTest.status().done), 5);
    await page.evaluate(() => hoverTest.refresh());
    assert.deepEqual(await page.evaluate(() => hoverTest.status()), { enabled: true, done: 0 });
    await page.evaluate(() => { hoverTest.stop(); hoverTest.refresh(); });
    assert.deepEqual(await page.evaluate(() => hoverTest.status()), { enabled: false, done: 0 });
    assert.deepEqual(await page.evaluate(() => failures), []);
    assert.deepEqual(errors, []);
    console.log('Alt-hover translation passed (headless Chromium, mock translations).');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
