'use strict';
// node tests/reader.cjs — local fixture, no API key, no user browser profile.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    page.setDefaultTimeout(5800);
    await page.setContent(`
      <style>body {font:20px/1.2 system-ui} h1,p{margin:0} reader-card{display:block}</style>
      <header>Site branding</header><nav>Navigation menu</nav>
      <p id="outside">Outside introduction</p>
      <main>
        <article>
          <header><h1>Article title</h1></header>
          <p id="lead">Read <strong>this</strong> now.</p>
          <reader-card id="card" style="background:#1d2526;color:#eee"></reader-card>
          <aside>Sidebar topics</aside><div class="ads">Buy this</div>
          <p id="tail">Final paragraph</p>
          <div data-private><reader-card id="private"></reader-card></div>
          <reader-card id="closed"></reader-card>
        </article>
      </main>
      <footer>Site footer</footer>`);
    await page.evaluate(() => {
      const shadow = document.querySelector('#card').attachShadow({ mode: 'open' });
      shadow.innerHTML = '<p>Component text</p><reader-card></reader-card><p data-sensitive>Secret content</p>';
      shadow.querySelector('reader-card').attachShadow({ mode: 'open' }).innerHTML = '<p>Nested text</p>';
      document.querySelector('#private').attachShadow({ mode: 'open' }).innerHTML = '<p>Secret details</p>';
      document.querySelector('#closed').attachShadow({ mode: 'closed' }).innerHTML = '<p>Closed details</p>';
      const own = new CSSStyleSheet();
      own.replaceSync('p { margin:0; }');
      shadow.adoptedStyleSheets = [own];
      window.savedShadow = shadow;
    });
    for (const file of ['page.js', 'hover.js']) {
      await page.addScriptTag({ path: path.join(__dirname, '../extension', file) });
    }
    await page.evaluate(() => {
      window.sent = [];
      window.failures = [];
      const api = {
        settings: () => ({ target: 'zh-CN', mode: 'bilingual', reader: { scope: 'article' } }),
        changed() {}, error(e) { failures.push(e.message); },
        async translate(texts, kind) {
          sent.push(...texts.map(text => ({ kind, text })));
          return texts.map(text => '译·' + text);
        }
      };
      window.reader = createPageTranslator(api);
      window.altHover = createHoverTranslator(api);
      window.originals = () => reader.history().map(row => row.original);
      window.cssOf = el => {
        const css = getComputedStyle(el.querySelector('.dsrd-copy'));
        return [css.borderInlineStartWidth, css.fontSize, css.backgroundColor, css.color];
      };
      reader.start();
    });
    const base = ['Article title', 'Read this now.', 'Component text', 'Nested text', 'Final paragraph'];
    const rows = () => page.evaluate(() => originals());
    const sent = () => page.evaluate(() => sent.map(entry => entry.text));
    await page.waitForFunction(() => reader.status().done === 5);
    assert.deepEqual(await rows(), base);
    assert.deepEqual((await sent()).sort(), [...base].sort());
    assert.deepEqual(await page.evaluate(() => reader.history()[1]),
      { original: 'Read this now.', translation: '译·Read this now.' });
    assert.deepEqual(await page.evaluate(() => cssOf(document.querySelector('#lead')).slice(0, 2)), ['2px', '20px']);
    await page.evaluate(() => reader.setReader({ style: 'tint', scale: 1.25 }));
    const tinted = await page.evaluate(() => [cssOf(document.querySelector('#lead')), cssOf(savedShadow)]);
    for (const [border, size, background] of tinted) {
      assert.equal(border, '0px'); assert.equal(size, '25px');
      assert.notEqual(background, 'rgba(0, 0, 0, 0)');
    }
    assert.equal(tinted[1][3], 'rgb(238, 238, 238)');
    await page.evaluate(() => { reader.setReader({ style: 'plain', scale: 3 }); reader.setMode('translation'); });
    assert.deepEqual(await page.evaluate(() => cssOf(savedShadow).slice(0, 3)), ['0px', '28px', 'rgba(0, 0, 0, 0)']);
    assert.deepEqual(await rows(), base);
    assert.equal((await sent()).length, 5);
    await page.evaluate(() => { reader.setMode('bilingual'); reader.setReader({ scope: 'all' }); });
    await page.waitForFunction(() => reader.status().done === 11);
    const all = await rows();
    assert.equal(all[0], 'Site branding');
    assert.equal(all.at(-1), 'Site footer');
    assert.equal((await sent()).length, 11);
    await page.evaluate(() => reader.setReader({ scope: 'article' }));
    assert.deepEqual(await rows(), base);
    await page.evaluate(() => reader.setReader({ scope: 'all' }));
    await page.waitForFunction(() => reader.status().done === 11);
    assert.equal((await sent()).length, 11);
    await page.evaluate(() => {
      reader.setReader({ scope: 'article' });
      const paragraph = document.createElement('p');
      paragraph.textContent = 'Dynamic inside shadow';
      savedShadow.prepend(paragraph);
    });
    await page.waitForFunction(() => originals().includes('Dynamic inside shadow'));
    assert.equal((await rows())[2], 'Dynamic inside shadow');
    await page.evaluate(() => document.querySelector('#card').setAttribute('data-sensitive', ''));
    await page.waitForFunction(() => reader.status().done === 3);
    assert.equal(await page.evaluate(() => savedShadow.querySelector('.dsrd-copy')), null);
    await page.evaluate(() => document.querySelector('#card').removeAttribute('data-sensitive'));
    await page.waitForFunction(() => reader.status().done === 6);
    assert.equal((await sent()).length, 12);
    await page.evaluate(() => { reader.stop(); altHover.start(); });
    assert.equal(await page.evaluate(() => savedShadow.adoptedStyleSheets.length), 1);
    assert.deepEqual(await rows(), []);
    const box = await page.locator('#card p').first().boundingBox();
    await page.keyboard.down('Alt');
    await page.mouse.move(box.x + 8, box.y + box.height / 2);
    await page.waitForFunction(() => altHover.status().done === 1);
    await page.keyboard.up('Alt');
    assert.deepEqual(await page.evaluate(() => sent.at(-1)), { kind: 'selection', text: 'Dynamic inside shadow' });
    await page.evaluate(() => {
      altHover.stop();
      document.querySelector('main').replaceChildren();
      reader.start();
    });
    await page.waitForFunction(() => reader.status().done === 1);
    assert.deepEqual(await rows(), ['Outside introduction']);
    await page.evaluate(() => {
      const main = document.querySelector('main');
      main.innerHTML = '<p>New article</p>';
    });
    await page.waitForFunction(() => originals()[0] === 'New article');
    assert.deepEqual(await rows(), ['New article']);
    await page.evaluate(() => {
      const batch = document.createDocumentFragment();
      for (let i = 0; i < 2001; i++) {
        const el = document.createElement('p');
        el.style.cssText = 'position:absolute;top:10px';
        el.textContent = 'New article';
        batch.append(el);
      }
      document.querySelector('main').append(batch);
    });
    await page.waitForFunction(() => reader.status().done === 2002, null, { timeout: 12000 });
    assert.equal((await rows()).length, 2000);
    assert.equal((await sent()).filter(s => s === 'New article').length, 1);
    await page.evaluate(() => reader.stop());
    assert.deepEqual(await page.evaluate(() => failures), []);
    assert.deepEqual(errors, []);
    console.log('Reader settings, scope, open shadow DOM and bilingual export passed.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
