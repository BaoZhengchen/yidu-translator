// Offline Chromium integration tests. No API key, media, or external website is used.
// npm install --no-save playwright && npx playwright install chromium
// node tests/captions.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', headless: true,
    args: ['--disable-background-networking', '--disable-component-update',
      '--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider',
      '--deny-permission-prompts', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1200, height: 800 } });
    const exceptions = [];
    page.on('pageerror', err => exceptions.push(err.message));
    page.setDefaultTimeout(5000);
    await page.setContent('<style>video{display:block;width:960px;height:540px;background:black}</style>' +
      '<div id="player" class="html5-video-player"><video></video></div>');
    await page.addScriptTag({ path: path.join(__dirname, '../extension/captions.js') });
    assert.deepEqual(await page.evaluate(() => parseYiduFile('1\n00:00:00,100 --> 00:00:02,700\nHello')),
      [{ startTime: .1, endTime: 2.7, text: 'Hello' }]);
    await page.evaluate(() => {
      const roots = new WeakMap();
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (options) {
        const root = attach.call(this, options);
        roots.set(this, root);
        return root;
      };
      window.display = () => {
        const host = document.querySelector('[data-ds-ignore]');
        if (!host) return null;
        const box = roots.get(host).firstElementChild;
        const rect = box.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > innerHeight || rect.left < 0 || rect.right > innerWidth || !rect.height) {
          throw new Error('Caption is outside the viewport or invisible.');
        }
        return Array.from(box.children, n => n.textContent);
      };
      window.calls = [];
      window.errors = [];
      window.video = document.querySelector('video');
      window.cap = createCaptionTranslator({
        settings: () => ({ mode: 'bilingual', target: 'zh-CN' }),
        changed() {},
        error(e) { errors.push(e.message); },
        translate(texts, kind) {
          return new Promise((resolve, reject) => calls.push({
            texts, kind, finish() { resolve(texts.map(t => '译 ' + t)); }, reject
          }));
        }
      });
      cap.start();
    });
    const run = fn => page.evaluate(fn);
    const wait = fn => page.waitForFunction(fn);
    assert.equal(await run(() => cap.status().found && !cap.status().active), true);

    // DOM captions: simulate a fast-changing YouTube-style player.
    await run(() => {
      video.currentTime = .3;
      window.cc = document.createElement('div');
      cc.className = 'ytp-caption-window-container';
      cc.style.opacity = '0.9';
      cc.innerHTML = '<span class="caption-visual-line">old sentence</span>';
      player.append(cc);
    });
    await wait(() => calls.length === 1);
    assert.deepEqual(await run(() => [calls[0].kind, calls[0].texts]), ['caption', ['old sentence']]);
    assert.equal(await run(() => display()), null, 'a pending live cue must not display its source by itself');
    assert.equal(await run(() => cc.style.opacity), '0');
    await run(() => { video.currentTime = 1.6; cc.firstChild.textContent = 'new sentence'; calls[0].finish(); });
    await wait(() => calls.length === 2);
    assert.equal(await run(() => display()), null, 'neither the new source nor a stale translation may leak through');
    assert.deepEqual(await run(() => cap.history().map(r => [r.start, r.original, r.translation])),
      [[.3, 'old sentence', '译 old sentence'], [1.6, 'new sentence', '']]);
    await run(() => calls[1].finish());
    await wait(() => display()?.[1] === '译 new sentence');
    assert.deepEqual(await run(() => display()), ['new sentence', '译 new sentence']);
    assert.equal(await run(() => cc.style.opacity), '0');
    assert.equal(await run(() => cap.status().historyCount), 2);
    assert.equal(await run(() => {
      cap.history()[0].translation = 'changed';
      return cap.history()[0].translation;
    }), '译 old sentence');
    await run(() => {
      const row = cc.firstChild.cloneNode();
      row.textContent = '滚动字幕';
      cc.append(row);
    });
    await wait(() => display()?.[1] === '滚动字幕');
    assert.deepEqual(await run(() => display()), ['new sentence', '滚动字幕']);
    await run(() => cc.lastChild.remove());
    assert.deepEqual(await run(() => { cap.setMode('translation'); return display(); }), ['', '译 new sentence']);
    assert.equal(await run(() => cap.history().filter(r => r.original === 'new sentence').length), 1);
    await run(() => { cc.firstChild.textContent = '已经是中文'; });
    await wait(() => display()?.[1] === '已经是中文');
    assert.deepEqual(await run(() => display()), ['', '已经是中文']);
    assert.equal(await run(() => cc.style.opacity), '0');
    await page.waitForTimeout(500);
    assert.equal(await run(() => calls.length), 2);

    // Browser-native TextTrack with genuine VTTCue objects and a deterministic playback clock.
    await run(() => {
      cap.stop();
      cc.remove();
      player.className = '';
      window.track = video.addTextTrack('subtitles', 'English', 'en');
      track.mode = 'showing';
      const times = [[0, 2, '<b>first</b> &amp; next'], [2, 3, 'second'], [3, 5, 'third'], [50, 65, 'much later']];
      for (const row of times) track.addCue(new VTTCue(...row));
      video.currentTime = 1;
      cap.start();
    });
    await wait(() => calls.length === 3);
    assert.deepEqual(await run(() => calls[2].texts), ['first & next', 'second', 'third']);
    assert.deepEqual(await run(() => cap.history()), [
      { start: 0, end: 2, original: 'first & next', translation: '' }
    ]);
    assert.equal(await run(() => track.mode), 'hidden');
    assert.equal(await run(() => display()), null, 'keep both lines hidden until the current track cue is ready');
    assert.equal(await run(() => { cap.seek(53); calls[2].finish(); return video.paused; }), true);
    await wait(() => calls.length === 4);
    assert.equal(await run(() => display()), null, 'seeking must not expose the source of an untranslated cue');
    assert.deepEqual(await run(() => calls[3].texts), ['much later']);
    await run(() => { calls[3].finish(); cap.seek(2.2); });
    await wait(() => display()?.[1] === '译 second');
    assert.deepEqual(await run(() => {
      cap.seek(2.1); cap.seek(2.2);
      return cap.history().map(r => [r.start, r.end, r.translation]);
    }), [[0, 2, '译 first & next'], [2, 3, '译 second'], [50, 65, '译 much later']]);
    await assert.rejects(run(() => cap.seek(-1)), /跳转时间/);
    await assert.rejects(run(() => cap.seek(NaN)), /跳转时间/);
    assert.equal(await run(() => { cap.stop(); return track.mode; }), 'showing');
    assert.deepEqual(await run(() => cap.history()), []);
    await assert.rejects(run(() => cap.seek(1)), /已关闭/);

    // Imported files: parse non-dialogue blocks safely, switch file mid-request and prevent stale captions.
    await assert.rejects(run(() => cap.loadFile('bad data', 'bad.vtt')), /SRT/);
    assert.equal(await run(() => cap.loadFile(
      'WEBVTT\n\nNOTE comment\n\n1\n00:00.000 --> 00:04.000 align:start\n<v Anna>Good evening!\n\n' +
      '00:40.000 --> 00:42.000\nGood night!', 'example.vtt'
    )), 2);
    await wait(() => calls.length === 5);
    assert.deepEqual(await run(() => calls[4].texts), ['Good evening!']);
    assert.equal(await run(() => display()), null, 'the same synchronization rule applies to local VTT cues');
    assert.equal(await run(() => cap.loadFile(
      '1\r\n00:00:01,050 --> 00:00:03,500\r\nFirst line\r\nSecond line\r\n\r\n' +
      '2\r\n00:00:04,060 --> 00:00:05,630\r\nLater...', 'example.srt'
    )), 2);
    await wait(() => calls.length === 6);
    assert.equal(await run(() => display()), null, 'switching files must clear both layers');
    await run(() => { calls[4].finish(); calls[5].finish(); });
    await wait(() => cap.status().done === 2);
    assert.deepEqual(await run(() => display()), ['First line Second line', '译 First line Second line']);
    assert.deepEqual(await run(() => cap.history()), [{
      start: 1.05, end: 3.5, original: 'First line Second line', translation: '译 First line Second line'
    }]);
    assert.equal(await run(() => cap.status().file), 'example.srt');

    await run(() => player.requestFullscreen());
    await wait(() => player.contains(document.querySelector('[data-ds-ignore]')) && display());
    await run(() => document.exitFullscreen());
    await run(() => video.requestFullscreen());
    await wait(() => document.querySelector('[data-ds-ignore]:popover-open') && display());
    await run(() => document.exitFullscreen());
    await run(() => cap.clearFile());
    await wait(() => cap.status().file === '' && calls.length === 7);
    assert.equal(await run(() => display()), null);
    await run(() => calls[6].finish());
    await wait(() => display()?.[1] === '译 second');
    assert.deepEqual(await run(() => display()), ['second', '译 second']);
    assert.deepEqual(await run(() => cap.history().map(r => r.original)), ['second']);

    // DOM can use a matching native track for rapid captions, without logging unplayed lines.
    await run(() => {
      cap.stop();
      calls.length = 0;
      track.mode = 'hidden';
      player.className = 'html5-video-player';
      cc.firstChild.textContent = 'first & next';
      player.append(cc);
      video.currentTime = 1;
      cap.start();
    });
    await wait(() => calls.length === 1);
    assert.deepEqual(await run(() => calls[0].texts), ['first & next', 'second', 'third']);
    assert.deepEqual(await run(() => cap.history().map(r => [r.start, r.end])), [[0, 2]]);
    await run(() => { cc.firstChild.textContent = 'second'; video.currentTime = 2.1; calls[0].finish(); });
    await wait(() => display()?.[1] === '译 second');
    assert.deepEqual(await run(() => cap.history().map(r => r.translation)), ['译 first & next', '译 second']);
    await run(() => { cc.firstChild.textContent = 'unrelated'; video.currentTime = 51; });
    await wait(() => calls.length === 2);
    assert.deepEqual(await run(() => calls[1].texts), ['unrelated'], 'mismatched tracks must not be used');
    await run(() => calls[1].reject(new Error('重试测试')));
    await wait(() => errors.length === 1);
    assert.equal(await run(() => errors.pop()), '重试测试');
    await run(() => cap.refresh());
    await wait(() => calls.length === 3);
    await run(() => calls[2].finish());
    await wait(() => display()?.[1] === '译 unrelated');
    assert.deepEqual(await run(() => cap.history().map(r => r.translation)),
      ['译 first & next', '译 second', '译 unrelated']);

    // Hard limit and repeated captions at distinct times, with no network calls.
    const summary = await run(() => {
      cap.stop();
      cc.remove();
      const stamp = i => new Date(i * 1000).toISOString().slice(11, 23);
      const data = Array.from({ length: 2005 }, (_, i) => [stamp(i) + ' --> ' + stamp(i + 1), '好'].join('\n'));
      video.currentTime = 0;
      cap.loadFile(data.join('\n\n'), 'long.vtt');
      for (let t = 1; t < 2005; t++) cap.seek(t + .1);
      const rows = cap.history();
      return [cap.status().historyCount, rows[0].start, rows.at(-1).start, calls.length];
    });
    assert.deepEqual(summary, [2000, 5, 2004, 3]);
    await run(() => {
      const next = document.createElement('video');
      video.replaceWith(next);
      window.video = next;
    });
    await wait(() => !cap.status().historyCount && cap.status().found);

    // Use a real browser media clock and an in-memory, silent 8-second WAV for playback/paused seeks.
    await run(async () => {
      cap.stop();
      const wav = new Uint8Array(44 + 8 * 8000 * 2);
      const dv = new DataView(wav.buffer);
      const put = (offset, text) => wav.set(new TextEncoder().encode(text), offset);
      put(0, 'RIFF'); put(8, 'WAVEfmt '); put(36, 'data');
      for (const [i, v] of [[4, wav.length - 8], [16, 16], [24, 8000], [28, 16000], [40, wav.length - 44]]) {
        dv.setUint32(i, v, true);
      }
      for (const [i, v] of [[20, 1], [22, 1], [32, 2], [34, 16]]) dv.setUint16(i, v, true);
      video.muted = true;
      video.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      await video.play();
      cap.start();
      cap.seek(2);
    });
    await wait(() => !video.paused && !video.seeking && video.currentTime >= 2);
    assert.equal(await run(() => { video.pause(); cap.seek(4); return video.paused; }), true);
    await wait(() => !video.seeking && video.currentTime === 4);
    await assert.rejects(run(() => cap.seek(9)), /跳转时间/);
    await run(() => URL.revokeObjectURL(video.src));
    await run(() => { cap.stop(); video.remove(); cap.start(); });
    assert.equal(await run(() => cap.status().found), false);
    assert.equal(await run(() => display()), null);
    assert.deepEqual(await run(() => errors), []);
    assert.deepEqual(exceptions, []);
    console.log('PASS captions: DOM, TextTrack, VTT/SRT, stale responses, history, retry, seek, restoration, fullscreen');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
