'use strict';
// Measure each painted subtitle change against the element's native playback
// clock. All translation results and timestamps are synthetic and local.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({
    channel: 'chromium', headless: true,
    args: ['--disable-background-networking', '--disable-component-update',
      '--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--mute-audio']
  });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1152, height: 720 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => { errors.push('Unexpected network request'); return route.abort(); });
    await page.setContent('<video muted playsinline style="display:block;width:960px;height:540px"></video>');
    for (const script of ['layer-styles.js', 'captions.js']) {
      await page.addScriptTag({ path: path.resolve(__dirname, '../extension', script) });
    }
    const result = await page.evaluate(async () => {
      const video = document.querySelector('video');
      // Same seekable, zero-filled eight-second PCM fixture as captions.cjs.
      const wav = new Uint8Array(44 + 8 * 8000 * 2), dv = new DataView(wav.buffer);
      const put = (i, s) => wav.set(new TextEncoder().encode(s), i);
      put(0, 'RIFF'); put(8, 'WAVEfmt '); put(36, 'data');
      for (const [i, v] of [[4, wav.length - 8], [16, 16], [24, 8000], [28, 16000], [40, wav.length - 44]]) {
        dv.setUint32(i, v, true);
      }
      for (const [i, v] of [[20, 1], [22, 1], [32, 2], [34, 16]]) dv.setUint16(i, v, true);
      const ready = new Promise((resolve, reject) => {
        video.oncanplay = resolve;
        video.onerror = () => reject(Error('Could not initialize media clock'));
      });
      video.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      await ready;

      const roots = new WeakMap(), attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        const root = attach.call(this, options);
        roots.set(this, root);
        return root;
      };
      const words = new Map([
        ['Morning train.', '早班车。'], ['Glass roof.', '玻璃屋顶。'],
        ['Empty platform.', '空无一人的站台。'], ['Next stop.', '下一站。'],
        ['Old cue.', '上一句。'], ['New cue.', '下一句。']
      ]);
      const faults = [], painted = [];
      let pauses = 0, release, staleStarted = false, phase = 0;
      video.addEventListener('pause', () => pauses++);
      const cap = createCaptionTranslator({
        settings: () => ({ target: 'zh-CN', mode: 'bilingual', fullTrack: true }),
        changed() {}, error(e) { faults.push(e.message); },
        async translate(texts) {
          if (texts.includes('Old cue.')) {
            staleStarted = true;
            await new Promise(resolve => { release = resolve; });
          }
          return texts.map(x => words.get(x));
        }
      });
      function visiblePair() {
        const hosts = [...document.querySelectorAll('[data-ds-ignore]')].filter(el => roots.has(el));
        if (hosts.length > 1) throw Error('Multiple subtitle overlays');
        if (!hosts.length) return '';
        const box = roots.get(hosts[0]).firstElementChild;
        const [a, b] = [...box.children].map(el =>
          el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().height
            ? el.textContent : '');
        if (a || b) {
          if (!a || !b || words.get(a) !== b) throw Error('Mismatched paint: ' + JSON.stringify([a, b]));
        }
        return a;
      }
      async function until(condition) {
        const deadline = performance.now() + 4000;
        do {
          await new Promise(requestAnimationFrame);
          const time = video.currentTime, text = visiblePair();
          if (painted.at(-1)?.text !== text || painted.at(-1)?.phase !== phase) {
            painted.push({ phase, text, time, rate: video.playbackRate });
          }
          if (performance.now() > deadline) throw Error('Playback timeout: ' + JSON.stringify(painted));
        } while (!condition());
      }
      const stamp = ms => new Date(ms).toISOString().slice(11, 23).replace('.', ',');
      function load(rows) {
        cap.loadFile(rows.map(([from, to, line], i) =>
          [i + 1, stamp(from) + ' --> ' + stamp(to), line].join('\n')).join('\n\n'), 'sample.srt');
      }
      load([[280, 740, 'Morning train.'], [740, 1210, 'Glass roof.'],
        [1470, 1900, 'Empty platform.'], [1900, 2360, 'Next stop.']]);
      await until(() => cap.status().readyCues === 4);
      await video.play();
      await until(() => video.currentTime > 1.29);
      video.playbackRate = 1.75;
      await until(() => video.currentTime > 2.54);

      // Start a request for the current cue, then scrub away while it is
      // unresolved. It must never flash either half after the jump.
      video.playbackRate = 1;
      phase = 1;
      load([[2400, 4400, 'Old cue.'], [4500, 6900, 'New cue.']]);
      await until(() => staleStarted && cap.status().readyCues === 1 && video.currentTime > 2.83);
      phase = 2;
      cap.seek(4.7);
      await until(() => !video.seeking && visiblePair() === 'New cue.');
      release();
      await until(() => cap.status().readyCues === 2 && video.currentTime > 5.03);
      cap.stop();
      URL.revokeObjectURL(video.src);
      return { painted, faults, pauses, time: video.currentTime, stopped: video.paused, cleared: !visiblePair() };
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(result.faults, []);
    assert.equal(result.pauses, 0);
    assert(!result.stopped && result.cleared && result.time > 5);
    const clock = result.painted.filter(row => row.phase === 0);
    assert.deepEqual(clock.map(row => row.text), ['', 'Morning train.', 'Glass roof.', '', 'Empty platform.', 'Next stop.', '']);
    const times = [.280, .740, 1.210, 1.470, 1.900, 2.360];
    const offsets = clock.slice(1).map((row, i) => Math.round((row.time - times[i]) * 1000));
    assert.deepEqual(clock.slice(1).map(row => row.rate), [1, 1, 1, 1.75, 1.75, 1.75]);
    assert(offsets.every(ms => Math.abs(ms) < 100), 'Cue boundary errors (ms): ' + offsets);
    assert.deepEqual(result.painted.filter(row => row.phase === 1).map(row => row.text), ['']);
    assert.deepEqual(result.painted.filter(row => row.phase === 2 && row.text).map(row => row.text), ['New cue.']);
    console.log('PASS paired subtitle clock: gap, direct switch, speed change, seek, stale result, uninterrupted playback');
    console.log('First visible boundary sample vs media time in ms (1x then 1.75x):', offsets.join(', '));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
