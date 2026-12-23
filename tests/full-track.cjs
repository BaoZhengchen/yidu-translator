// Offline, isolated Chromium. Synthetic timelines and manually controlled request completions.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--disable-background-networking'] });
  try {
    const errors = [], external = [];
    const page = await browser.newPage({ viewport: { width: 1080, height: 720 } });
    await page.route('**/*', route => { external.push(route.request().url()); return route.abort(); });
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(9000);
    await page.setContent('<style>video{width:900px;height:500px;display:block}</style>' +
      '<div id="player" class="html5-video-player"><video></video></div>');
    await page.addScriptTag({ path: path.join(__dirname, '../extension/captions.js') });
    const run = fn => page.evaluate(fn);
    const wait = fn => page.waitForFunction(fn);
    await run(() => {
      window.video = document.querySelector('video');
      window.prefs = { fullTrack: true, mode: 'bilingual', target: 'zh-CN', video: { layers: { example: 7 } } };
      window.styleYiduCaptions = ({ second, options }) => { window.visible = [second, options.layers?.example]; };
      window.sent = [];
      window.waiting = [];
      window.failures = [];
      window.automatic = true;
      window.hold = true;
      window.count = 0;
      window.peak = 0;
      window.release = () => { hold = false; waiting.splice(0).forEach(r => r.finish()); };
      window.reset = () => { cap.stop(); sent.length = 0; failures.length = 0; };
      window.rows = (n, base = 'Line') => Array.from({ length: n }, (_, i) =>
        ({ start: i * 4, end: i * 4 + 3, original: base + ' ' + i + '.' }));
      window.cap = createCaptionTranslator({
        changed() {}, settings: () => prefs, isAutomatic: () => automatic, error(e) { failures.push(e.message); },
        async translate(texts, kind, context) {
          const id = sent.length;
          const answers = texts.map((line, i) => prefs.target + '/' + id + '.' + i + ' ' + line);
          sent.push({ texts, kind, context, answers });
          peak = Math.max(peak, ++count);
          try {
            if (hold) await new Promise((finish, fail) => waiting.push({ finish, fail }));
            return answers;
          } finally { count--; }
        }
      });
      const stamp = t => new Date(t * 1000).toISOString().slice(11, 23).replace('.', ',');
      const data = rows(930).map(({ start, end, original }, i) =>
        [i + 1, stamp(start) + ' --> ' + stamp(end), i === 22 || i === 77 ? 'Same words.' : original].join('\n'));
      video.currentTime = 47 * 4 + .05;
      cap.loadFile(data.join('\n\n'), 'film.srt');
    });
    await wait(() => waiting.length === 2);
    assert.deepEqual(await run(() => [sent[0].texts[0], sent[0].context.before, sent[0].context.after]),
      ['Line 47.', 'Line 46.', 'Line 48.']);
    assert.deepEqual(await run(() => sent[0].texts), ['Line 47.'], 'the current cue does not wait for the rest of the prefetch batch');
    assert.deepEqual(await run(() => [cap.status().totalCues, cap.status().readyCues, cap.status().fullTrack,
      cap.timeline().length, cap.history().length]), [930, 0, true, 930, 1]);
    await run(() => { cap.seek(801 * 4 + .1); waiting.shift().finish(); });
    await wait(() => sent.length === 3);
    assert.equal(await run(() => sent[2].texts[0]), 'Line 801.');
    await run(() => { cap.setVideo({ scale: 1.2 }); release(); });
    await wait(() => cap.status().readyCues === 930);
    assert.deepEqual(await run(() => {
      cap.seek(22 * 4 + .1);
      const copy = cap.timeline(), first = visible[0];
      cap.seek(77 * 4 + .1);
      copy[0].translation = 'tampered';
      return [
        sent.flatMap(call => call.texts).length, peak, sent.every(call => call.kind === 'timeline' &&
          call.texts.length <= 12 && call.texts.join('').length <= 3000),
        copy.every(row => row.translation), cap.timeline()[0].translation !== 'tampered',
        first === copy[22].translation, visible[0] === copy[77].translation, first !== visible[0], visible[1],
        cap.history().find(row => row.start === 22 * 4).translation === first
      ];
    }), [930, 2, true, true, true, true, true, true, 7, true]);
    await page.waitForTimeout(240);
    assert.equal(await run(() => sent.flatMap(call => call.texts).length), 930);
    assert.deepEqual(await run(() => failures), []);

    // External timelines keep the site's DOM reversible. Long cues are split below the per-call budget.
    await run(() => {
      reset();
      automatic = false;
      video.currentTime = 0;
      window.cc = document.createElement('div');
      cc.className = 'ytp-caption-window-container';
      cc.textContent = 'Website CC.';
      cc.style.opacity = '.8';
      player.append(cc);
      const data = rows(5);
      data[0].original = 'x'.repeat(2999) + '😀' + 'y'.repeat(1100);
      data[2].original = '原本就是中文';
      cap.attachTimeline(data.reverse(), '节目字幕');
    });
    await wait(() => cap.status().readyCues === 5);
    assert.deepEqual(await run(() => {
      const state = cap.status(), data = cap.timeline();
      return [state.file, state.external, state.canOffset, state.source.includes('节目字幕'), cc.style.opacity,
        data[2].translation, data[0].translation.includes('😀'), data[0].start, sent.every(call =>
          call.texts.join('').length <= 3000 && call.context.before.length <= 180 && call.context.after.length <= 180)];
    }), ['', '节目字幕', true, true, '0', '原本就是中文', true, 0, true]);
    await assert.rejects(run(() => cap.attachTimeline([{ start: -3, end: 0, original: '' }], 'bad')), /时间轴/);
    assert.deepEqual(await run(() => {
      cap.clearTimeline();
      return [cc.style.opacity, cap.status().external, cap.status().totalCues, cap.timeline().length];
    }), ['0', '', 0, 0]);
    await wait(() => sent.at(-1).kind === 'caption');
    assert.equal(await run(() => sent.at(-1).texts[0]), 'Website CC.');

    // A scrolling transcript can prepend or append rows and refine end times. Preserve in-flight jobs
    // and completed translations even when cue indices move. A corrected original is translated anew.
    await run(() => {
      reset(); hold = true;
      video.currentTime = 8.5;
      cap.attachTimeline(rows(14).slice(2), 'YouTube 文字稿');
    });
    await wait(() => waiting.length === 2);
    await run(() => {
      const more = rows(20);
      more[2].end = 11.5;
      cap.attachTimeline(more, 'YouTube 文字稿');
      release();
    });
    await wait(() => cap.status().readyCues === 20);
    assert.deepEqual(await run(() => [
      sent.flatMap(call => call.texts).length, cap.history()[0].end,
      cap.history()[0].translation === cap.timeline()[2].translation, cap.history().length
    ]), [20, 11.5, true, 1]);
    await run(() => {
      const data = rows(25);
      data[18].original = 'Changed line.';
      cap.attachTimeline(data, 'YouTube 文字稿');
    });
    await wait(() => cap.status().readyCues === 25);
    assert.deepEqual(await run(() => [sent.flatMap(c => c.texts).length, cap.timeline()[18].translation.endsWith('Changed line.')]),
      [26, true]);

    // The site transcript is rounded to whole seconds. The actual CC is
    // already showing the adjacent sentence; match it without another call.
    await run(()=>{
      const before=sent.length;
      window.before=before;
      video.currentTime=15.75;
      cc.textContent='Line 4.';
    });
    await wait(()=>visible[0]===cap.timeline()[4].translation);
    await run(()=>{video.currentTime=16.1;cc.textContent='Line 3.';});
    // An unrelated/out-of-range cue must not replace the current sentence.
    await wait(()=>visible[0]===cap.timeline()[4].translation);
    await run(()=>{video.currentTime=16.2;cc.textContent='Irrelevant line.';});
    await page.waitForTimeout(180);
    assert.equal(await run(()=>sent.length),await run(()=>before));
    assert.equal(await run(()=>visible[0]===cap.timeline()[4].translation),true);
    await run(()=>{cc.textContent='Website CC.';});
    // Stop dispatching on quota errors. Preserve the other finished batch and retry only missing rows.
    await run(() => {
      reset(); hold = true;
      cap.attachTimeline(rows(38), '节目字幕');
    });
    await wait(() => waiting.length === 2);
    await run(() => { waiting.shift().fail(new Error('今日额度')); waiting.shift().finish(); });
    await wait(() => failures.length === 1 && cap.status().readyCues > 0);
    await page.waitForTimeout(250);
    assert.deepEqual(await run(() => [sent.length, failures]), [2, ['今日额度']]);
    await run(() => { hold = false; cap.refresh(); });
    await wait(() => cap.status().readyCues === 38);
    assert.equal(await run(() => sent.slice(1).flatMap(call => call.texts).length), 38);

    // Switch target while two requests are outstanding, then hide the document before resuming.
    await run(() => {
      reset(); hold = true;
      cap.attachTimeline(rows(45), '节目字幕');
    });
    await wait(() => waiting.length === 2);
    await run(() => {
      prefs.target = 'ja';
      cap.refresh();
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      release();
    });
    await page.waitForTimeout(300);
    assert.deepEqual(await run(() => [cap.status().readyCues, sent.length, peak]), [0, 2, 2]);
    await run(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    await wait(() => cap.status().readyCues === 45);
    assert.equal(await run(() => cap.timeline().every(row => row.translation.startsWith('ja/'))), true);

    // A remembered automatic setting must not submit the full timeline of a silent autoplay preview.
    await run(() => {
      reset();
      prefs.target = 'zh-CN';
      automatic = true;
      video.muted = true;
      Object.defineProperty(video, 'paused', { value: false, configurable: true });
      video.currentTime = 4.1;
      window.track = video.addTextTrack('subtitles', 'English', 'en');
      track.mode = 'showing';
      for (const row of rows(33)) track.addCue(new VTTCue(row.start, row.end, row.original));
      cap.start();
    });
    await page.waitForTimeout(300);
    assert.deepEqual(await run(() => [cap.status().totalCues, sent.length, cap.status().readyCues]), [33, 0, 0]);
    await run(() => { cap.setFullTrack(true); });
    await wait(() => cap.status().readyCues === 33);
    assert.equal(await run(() => sent[0].texts[0]), 'Line 1.');
    assert.equal(await run(() => { cap.stop(); return track.mode; }), 'showing');
    await run(() => {
      reset(); video.muted = false; hold = true; cap.start();
    });
    await wait(() => waiting.length === 2);
    await run(() => { cap.setFullTrack(false); release(); });
    await wait(() => sent.some(call => call.kind === 'caption'));
    assert.deepEqual(await run(() => [cap.status().fullTrack, sent.filter(c => c.kind === 'timeline').length]), [false, 2]);
    await run(() => {
      reset(); hold = true; cap.start();
    });
    await wait(() => waiting.length === 2);
    await run(() => {
      video.replaceWith(document.createElement('video'));
      cc.remove();
      release();
    });
    await wait(() => cap.status().totalCues === 0);
    assert.deepEqual(await run(() => [sent.length, cap.history().length, peak, failures]), [2, 0, 2, []]);
    await run(() => cap.stop());
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('PASS full track: priority, context, 930 cues, replay, limits, hidden tab, playback gate, cancellation, DOM fallback');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
