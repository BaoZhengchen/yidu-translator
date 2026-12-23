'use strict';
// Offline geometry checks for the common subtitle overlay and popup preview.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function main() {
  const browser = await chromium.launch({
    channel: 'chromium', headless: true,
    args: ['--disable-background-networking', '--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider']
  });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1400, height: 830 } });
    await page.route('**/*', route => route.abort());
    await page.setContent('<style>body{margin:0;background:#fbfaf4}</style>');
    await page.addScriptTag({ path: path.resolve(__dirname, '../extension/layer-styles.js') });
    await page.evaluate(() => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;text-align:center;line-height:1.36';
      document.body.append(host);
      const root = host.attachShadow({ mode: 'closed' });
      const box = document.createElement('div');
      const original = document.createElement('div'), translation = document.createElement('div');
      root.append(box);
      box.append(original, translation);
      const sentence = 'A small camera follows the rider\nacross the bridge and into the city.';
      const translated = '小小的摄影机一直跟着骑手，\n过了桥，进入了城市。';
      window.draw = ({
        first = sentence, second = translated, preview = false, size = 34,
        width = 1200, height = 675, left = 80, top = 65, background = 0,
        bottom = 9, reverse = true, a = {}, b = {}
      } = {}) => {
        const rect = new DOMRect(left, top, width, height);
        const options = { bottom, background, color: 'warm',
          layers: { reverse, original: { size: 80, ...a }, translation: { size: 105, ...b } } };
        Object.assign(host.style, { left: left + 'px', width: width + 'px',
          top: (preview ? top : rect.bottom - height * bottom / 100) + 'px',
          height: preview ? height + 'px' : 'auto', transform: preview ? 'none' : 'translateY(-100%)' });
        Object.assign(box.style, { left: preview ? '50%' : 'auto', bottom: preview ? bottom + '%' : 'auto',
          transform: preview ? 'translateX(-50%)' : 'none' });
        if (original.textContent !== first) original.textContent = first;
        if (translation.textContent !== second) translation.textContent = second;
        styleYiduCaptions({ host, box, original, translation, rect, first, second, options, size, preview });
        const frame = { left: Math.max(left, 0), right: Math.min(innerWidth, rect.right),
          top: Math.max(0, top), bottom: Math.min(innerHeight, rect.bottom) };
        const rows = [original, translation].map((node, index) => {
          const css = getComputedStyle(node);
          if (css.display === 'none') return null;
          const bounds = node.getBoundingClientRect(), range = document.createRange();
          range.selectNodeContents(node);
          const fragments = [...range.getClientRects()].filter(r => r.width > 0);
          const visibleLines = new Set(fragments.map(r => Math.round((r.top + r.bottom) / 2))).size;
          return {
            box: bounds.toJSON(), text: range.getBoundingClientRect().toJSON(),
            font: parseFloat(css.fontSize), visibleLines, wrap: css.whiteSpace, ink: css.color,
            edge: css.webkitTextStrokeWidth, shadow: css.textShadow,
            complete: node.textContent === (index === 0 ? first : second) && css.textOverflow !== 'ellipsis'
          };
        });
        return { frame, rows };
      };
      window.watch = () => {
        const edits = new MutationObserver(() => {});
        edits.observe(box, { subtree: true, childList: true, attributes: true, characterData: true });
        for (let i = 0; i < 12; i++) draw();
        const count = edits.takeRecords().length;
        edits.disconnect();
        return count;
      };
    });
    async function draw(input = {}) {
      const { frame, rows } = await page.evaluate(cfg => window.draw(cfg), input);
      for (const line of rows.filter(Boolean)) {
        assert.equal(line.wrap, 'nowrap');
        assert.equal(line.visibleLines, 1, 'one physical baseline per language');
        assert(line.complete, 'no missing text or ellipsis');
        for (const r of [line.box, line.text]) {
          assert(r.left >= frame.left - .15 && r.right <= frame.right + .15, 'inside horizontal player bounds');
          assert(r.top >= frame.top - .15 && r.bottom <= frame.bottom + .15, 'inside vertical player bounds');
        }
      }
      if (rows.every(Boolean)) {
        const [a, b] = rows.map(r => r.box);
        assert(a.bottom < b.top || b.bottom < a.top, 'no collision between lines');
      }
      return rows;
    }
    const sample = await draw();
    assert(sample[0].box.top > sample[1].box.top);
    assert(sample[0].font > 20 && sample[1].font > 31);
    assert(parseFloat(sample[1].edge) > 0, 'edge contrast on a bright, transparent background');
    assert.equal(await page.evaluate(() => window.watch()), 0, 'no layout writes on steady frames');
    for (const reverse of [false, true]) {
      const pending = await draw({ second: '', reverse });
      const ready = await draw({ reverse });
      assert.equal(pending[1], null);
      assert(Math.abs(pending[0].box.top - ready[0].box.top) < .1, 'waiting for a translation keeps the source baseline');
      const reversed = await draw({ first: '', reverse });
      assert.equal(reversed[0], null);
    }
    const single = await draw({ first: 'ABC', second: '译文', a: { size: 145, opacity: 0 }, b: { size: 65 } });
    assert(single[0].font > single[1].font && single[0].shadow === 'none');
    assert.equal(parseFloat(single[0].edge), 0);
    const order = await draw({ a: { lift: 74 }, b: { lift: -20 } });
    assert(order[0].box.bottom < order[1].box.top);
    const long = await draw({ first: 'ExtremelyLongUnbrokenText'.repeat(14), second: '保持原有译文字号' });
    assert(long[0].font < sample[0].font && long[1].font === sample[1].font);
    for (const reverse of [true, false]) {
      for (const [a, b] of [[0, -7], [0, 7], [-35, -35], [85, 85], [-35, 85], [85, -35], [0, 0]]) {
        for (const geometry of [{ width: 340, height: 192, size: 17 },
          { preview: true, width: 330, height: 96, size: 24 },
          { top: 650, left: -470 }, { top: -540, left: 730 }]) {
          await draw({ ...geometry, reverse, bottom: 35, a: { lift: a, size: 150 }, b: { lift: b, size: 200 } });
        }
      }
    }
    await draw({ width: 460 });
    await page.setViewportSize({ width: 600, height: 350 });
    await draw({ width: 640 });
    await page.setViewportSize({ width: 440, height: 240 });
    await draw({ width: 640 });
    console.log('PASS one line per language, pending source, fit, order, collisions, clipping, resize and preview');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
