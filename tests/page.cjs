'use strict';
// node tests/page.cjs  (requires Playwright and Chromium). No API key or network.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.route('**/*', route => route.abort());
    await page.setContent(`
      <main>
        <h1>Welcome</h1>
        <p id="intro">Read <a href="#chapter">this</a> with <strong>care</strong>.</p>
        <p><a id="link" href="#chapter">Start here</a></p>
        <p>现有中文不翻译。</p><p>文字が見えます。</p>
        <p id="later" hidden>Not visible yet</p>
        <p style="opacity:0">Invisible</p><p style="visibility:hidden">Hidden</p>
        <p translate="no">No translate</p><p data-private>Do not disclose</p>
        <article contenteditable><p>Editable message</p></article>
        <form><div>Private form</div><input value="Personal"></form>
        <pre>Technical data</pre><p>example@domain.example</p>
        <p>credential ${'sk-'+'a'.repeat(20)}</p>
        <div class="ytp-caption-segment">Subtitle content</div>
        <div data-ds-ignore>Assistant overlay</div>
        <div style="height:2000px"></div><p id="far">Far away</p>
      </main>`);
    await page.addScriptTag({ path: path.join(__dirname, '../extension/page.js') });
    await page.evaluate(() => {
      window.batches = [];
      window.failures = [];
      window.settings = { mode: 'bilingual', target: 'zh-CN' };
      window.originalLink = document.querySelector('#intro a');
      window.moduleUnderTest = createPageTranslator({
        settings: () => settings,
        changed() {},
        error(e) { failures.push(e.message); },
        async translate(texts, kind) {
          if (kind !== 'page' || texts.length > 8 || texts.join('').length > 2800 ||
              texts.some(s => !s.trim() || s.length > 1200)) throw Error('batch limits');
          batches.push(texts);
          if (window.fail) throw Error('test failure');
          if (window.defer) await new Promise(resolve => { window.release = resolve; });
          return texts.map(s => '译·' + s);
        }
      });
      moduleUnderTest.start();
      moduleUnderTest.start();
    });
    const calls = () => page.evaluate(() => batches.flat());
    const content = selector => page.locator(selector).textContent();
    await page.waitForFunction(() => moduleUnderTest.status().done === 4);
    assert.deepEqual((await calls()).sort(),
      ['Welcome', 'Read this with care.', 'Start here', '文字が見えます。'].sort());
    assert.equal(await content('#intro'), 'Read this with care.译·Read this with care.');
    await page.evaluate(() => moduleUnderTest.setMode('translation'));
    assert.equal(await content('#intro'), '译·Read this with care.');
    assert.equal(await content('#link'), '译·Start here');
    await page.locator('#intro .dsrd-copy').click();
    assert.equal(await content('#intro'), 'Read this with care.译·Read this with care.');
    await page.locator('#intro .dsrd-copy').click();
    await page.evaluate(() => {
      originalLink.firstChild.data = 'that';
      document.querySelector('#later').hidden = false;
      const added = document.createElement('section');
      const nested = document.createElement('p');
      nested.textContent = 'Inserted dynamically';
      added.append(nested);
      document.querySelector('main').prepend(added);
    });
    await page.waitForFunction(() => moduleUnderTest.status().done === 6);
    assert.equal(await content('#intro'), '译·Read that with care.');
    assert.equal(await content('#later'), '译·Not visible yet');
    await page.evaluate(async () => {
      const node = document.querySelector('#later').firstChild;
      for (const data of ['Streaming', 'Streaming two', 'Streaming finished']) {
        node.data = data;
        await new Promise(resolve => setTimeout(resolve, 130));
      }
    });
    await page.waitForFunction(() => document.querySelector('#later').textContent === '译·Streaming finished');
    assert.deepEqual((await calls()).filter(s => s.startsWith('Streaming')), ['Streaming finished']);
    await page.locator('#far').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('#far .dsrd-copy'));
    assert.equal((await calls()).filter(s => s === 'Far away').length, 1);
    await page.evaluate(() => moduleUnderTest.stop());
    assert.equal(await content('#intro'), 'Read that with care.');
    assert.equal(await content('#link'), 'Start here');
    assert.equal(await content('#later'), 'Streaming finished');
    assert.equal(await page.evaluate(() => document.querySelector('#intro a') === originalLink), true);
    assert.equal(await page.locator('.dsrd-copy').count(), 0);

    // A late response must never put a translation back on a restored page.
    await page.evaluate(() => {
      scrollTo(0, 0);
      window.defer = true;
      moduleUnderTest.start();
    });
    await page.waitForFunction(() => !!window.release);
    await page.evaluate(() => { moduleUnderTest.stop(); window.defer = false; release(); });
    assert.equal(await page.locator('.dsrd-copy').count(), 0);
    await page.evaluate(() => {
      document.body.replaceChildren();
      for (let i = 0; i < 18; i++) {
        const el = document.createElement('p');
        el.textContent = i === 17 ? 'Sentence. '.repeat(710) : 'Sample ' + i;
        document.body.append(el);
      }
      window.fail = true;
      moduleUnderTest.start();
    });
    await page.waitForFunction(() => failures.length > 0);
    await page.evaluate(() => { window.fail = false; moduleUnderTest.refresh(); });
    await page.waitForFunction(() => moduleUnderTest.status().done === 18);
    assert.deepEqual(await page.evaluate(() => failures), ['test failure']);
    assert.equal(await page.locator('.dsrd-copy').count(), 18);
    await page.evaluate(() => moduleUnderTest.stop());
    assert.equal(await page.locator('.dsrd-copy').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Page translation passed (headless Chromium, mocked translations).');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
