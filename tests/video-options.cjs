// Isolated synthetic player. Neither a user profile nor an API key is needed.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    const exceptions = [];
    page.on('pageerror', error => exceptions.push(error.message));
    page.setDefaultTimeout(5000);
    await page.setContent('<style>body{margin:0}video{display:block;width:1000px;height:500px}</style>' +
      '<div id="player" class="html5-video-player"><video></video></div>');
    await page.addScriptTag({ path: path.join(__dirname, '../extension/captions.js') });
    const run = fn => page.evaluate(fn);
    const wait = fn => page.waitForFunction(fn);
    await run(() => {
      const roots = new WeakMap(), attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (options) {
        const root = attach.call(this, options);
        roots.set(this, root);
        return root;
      };
      window.overlay = () => {
        const host = document.querySelector('[data-ds-ignore]');
        if (!host) return null;
        const box = roots.get(host).firstElementChild;
        const style = getComputedStyle(host);
        return {
          text: box.lastElementChild.textContent, size: style.fontSize,
          top: style.top, color: getComputedStyle(box.lastElementChild).color,
          background: getComputedStyle(box).backgroundColor
        };
      };
      window.video = document.querySelector('video');
      video.currentTime = 3;
      video.addTextTrack('metadata', 'Internal'); // Not a caption track.
      window.en = video.addTextTrack('subtitles', 'English', 'en');
      en.mode = 'showing';
      en.addCue(new VTTCue(0, 2, 'A'));
      en.addCue(new VTTCue(2, 5, 'B'));
      en.addCue(new VTTCue(5, 8, 'C'));
      window.fr = video.addTextTrack('captions', 'Français', 'fr');
      fr.addCue(new VTTCue(0, 5, 'Bonjour'));
      fr.mode = 'disabled';
      window.empty = video.addTextTrack('captions', '', '');
      empty.mode = 'disabled';
      window.calls = [];
      window.hold = [];
      window.pending = false;
      window.errors = [];
      window.prefs = {
        mode: 'bilingual', target: 'zh-CN',
        video: { scale: 1.25, offset: 2, bottom: 18, color: 'mint', background: 30 }
      };
      window.cap = createCaptionTranslator({
        settings: () => prefs, changed() {}, error: error => errors.push(error.message),
        async translate(texts) {
          calls.push(texts);
          if (pending) await new Promise(resolve => hold.push(resolve));
          return texts.map(text => '译 ' + text);
        }
      });
      window.options = changes => { Object.assign(prefs.video, changes); cap.setVideo(changes); };
      cap.start();
    });
    await wait(() => overlay()?.text === '译 A');
    assert.deepEqual(await run(() => overlay()), {
      text: '译 A', size: '36px', top: '410px', color: 'rgb(167, 243, 208)', background: 'rgba(8, 12, 18, 0.3)'
    });
    const state = await run(() => cap.status());
    assert.equal(state.canOffset, true);
    assert.equal(state.trackIndex, -1);
    assert.deepEqual(state.tracks, [
      { index: 0, label: 'English · en' }, { index: 1, label: 'Français · fr' }, { index: 2, label: '字幕轨 3' }
    ]);
    // Style changes do not restart the translation session or rewrite history.
    assert.deepEqual(await run(() => {
      options({ bottom: 99, color: 'white', background: -1, scale: .2 });
      return overlay();
    }), { text: '译 A', size: '20px', top: '325px', color: 'rgb(255, 255, 255)', background: 'rgba(8, 12, 18, 0)' });
    assert.deepEqual(await run(() => {
      options({ background: 101, scale: 9, bottom: 1, color: 'warm' });
      return overlay();
    }), { text: '译 A', size: '46px', top: '480px', color: 'rgb(255, 245, 188)', background: 'rgb(8, 12, 18)' });
    assert.deepEqual(await run(() => [calls.length, cap.status().done, cap.history().length]), [1, 3, 1]);
    assert.deepEqual(await run(() => {
      options({ offset: -1 });
      return [overlay().text, cap.seek(2), video.currentTime, cap.history().map(r => r.start)];
    }), ['译 B', 1, 1, [0, 2]]);
    assert.equal(await run(() => cap.seek(0)), 0);
    await run(() => { options({ offset: 2 }); cap.seek(2); });
    assert.deepEqual(await run(() => [video.currentTime, overlay().text, cap.history()[1].start]), [4, '译 B', 2]);
    await assert.rejects(run(() => cap.selectTrack(7)), /已不可用/);
    await assert.rejects(run(() => cap.selectTrack(2)), /没有可读取/);
    assert.equal(await run(() => empty.mode), 'disabled');

    // Selecting a native track takes priority over the site's captions. Restore every original mode.
    await run(() => {
      window.cc = document.createElement('div');
      cc.className = 'ytp-caption-window-container';
      cc.textContent = 'Website line.';
      cc.style.opacity = '.7';
      player.append(cc);
      cap.selectTrack(1);
    });
    await wait(() => overlay()?.text === '译 Bonjour');
    assert.deepEqual(await run(() => [
      cap.status().trackIndex, cap.status().canOffset, en.mode, fr.mode, cc.style.opacity, cap.history().length
    ]), [1, true, 'hidden', 'hidden', '0', 1]);
    await run(() => cap.selectTrack(-1));
    assert.deepEqual(await run(() => [
      cap.status().trackIndex, cap.status().canOffset, en.mode, fr.mode, cc.style.opacity
    ]), [-1, false, 'showing', 'disabled', '0.7']);
    await wait(() => overlay()?.text === '译 Website line.');
    assert.deepEqual(await run(() => {
      options({ offset: 10 });
      return [cap.status().canOffset, cap.seek(3.5), video.currentTime, overlay()?.text];
    }), [false, 3.5, 3.5, '译 Website line.']);

    // Local cues retain their file time even at the extremes of the display delay.
    await run(() => {
      cap.loadFile('1\n00:00:04,060 --> 00:00:05,600\nFile line.', 'demo.srt');
      options({ offset: 100 });
      cap.seek(4.06);
    });
    await wait(() => overlay()?.text === '译 File line.');
    assert.deepEqual(await run(() => [
      cap.status().canOffset, Number(video.currentTime.toFixed(3)), cap.history()[0].start, cap.history()[0].end
    ]), [true, 14.06, 4.06, 5.6]);
    await run(() => { options({ offset: 0 }); cap.selectTrack(1); cap.seek(.5); });
    await wait(() => overlay()?.text === '译 Bonjour');
    assert.equal(await run(() => cap.status().file), '');
    assert.deepEqual(await run(() => {
      cap.stop();
      return [en.mode, fr.mode, cc.style.opacity, cap.status().trackIndex, cap.status().canOffset];
    }), ['showing', 'disabled', '0.7', -1, false]);

    // Simulate two slow API calls while two more lines roll through. Only the current subtitle may render.
    await run(() => {
      en.mode = 'disabled';
      pending = true;
      calls.length = 0;
      video.currentTime = 1;
      cc.textContent = 'First.';
      cap.start();
    });
    await wait(() => hold.length === 1);
    await run(() => { video.currentTime = 2; cc.textContent = 'Second.'; });
    await wait(() => hold.length === 2);
    await run(() => { video.currentTime = 3; cc.textContent = 'Third.'; });
    await wait(() => cap.status().historyCount === 3);
    await run(() => { video.currentTime = 4; cc.textContent = 'Fourth.'; });
    await wait(() => cap.status().historyCount === 4);
    await run(() => { pending = false; hold.splice(0).forEach(done => done()); });
    await wait(() => overlay()?.text === '译 Fourth.');
    assert.deepEqual(await run(() => cap.history().map(r => r.translation)),
      ['译 First.', '译 Second.', '译 Third.', '译 Fourth.']);
    assert.deepEqual(await run(() => calls.flat()), ['First.', 'Second.', 'Third.', 'Fourth.']);
    await run(() => cap.stop());
    assert.deepEqual(await run(() => errors), []);
    assert.deepEqual(exceptions, []);
    console.log('PASS video options: sizing, color, opacity, offset, seek, tracks, restoration, queued live captions');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
