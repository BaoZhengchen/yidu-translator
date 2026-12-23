'use strict';
// Offline regression for two visual CC rows belonging to one spoken sentence.
// Synthetic text, a silent local canvas stream, and deferred replies only.
// Check every animation frame so even a brief English-only flash fails the test.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({
    channel: 'chromium', headless: true,
    args: ['--disable-background-networking', '--disable-component-update',
      '--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider',
      '--no-first-run', '--deny-permission-prompts', '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => { errors.push('Unexpected network request'); return route.abort(); });
    await page.setContent(`<!doctype html><html lang="en"><style>
      body { margin:0; background:#222 }
      #movie_player { position:relative; width:1152px; height:648px; margin:60px auto }
      #movie_player:fullscreen { width:100%; height:100%; margin:0 }
      video { display:block; width:100%; height:100%; object-fit:cover }
      .ytp-caption-window-container { position:absolute; inset:0; pointer-events:none }
      .caption-window { position:absolute; width:100%; bottom:10%; text-align:center }
      .caption-visual-line { display:block; font:30px/1.3 sans-serif }
      .ytp-caption-segment { color:white; background:rgba(0,0,0,.8) }
    </style><div id="movie_player" class="html5-video-player">
      <div class="html5-video-container"><video muted playsinline></video></div>
    </div></html>`);
    for (const file of ['layer-styles.js', 'captions.js']) {
      await page.addScriptTag({ path: path.resolve(__dirname, '../extension', file) });
    }
    await page.evaluate(async () => {
      const player = document.querySelector('#movie_player');
      const v = player.querySelector('video');
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 360;
      const ctx = canvas.getContext('2d');
      let background = 'white', frame = 0, paused = 0;
      function paint() {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        // Force distinct frames so the browser media clock keeps advancing.
        ctx.fillStyle = frame++ % 2 ? '#999' : '#777';
        ctx.fillRect(0, 0, 1, 1);
      }
      const timer = setInterval(paint, 33);
      paint();
      v.srcObject = canvas.captureStream(30);
      await v.play();
      v.addEventListener('pause', () => paused++);
      const roots = new Map();
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        const root = attach.call(this, options);
        roots.set(this, root);
        return root;
      };
      const visible = el => el?.isConnected && el.checkVisibility({checkVisibilityCSS:true, checkOpacity:true});
      const displayed = () => [...roots].filter(([host]) => visible(host));
      const nativeVisible = () => [...player.querySelectorAll('.ytp-caption-segment')].some(el => {
        if (!visible(el)) return false;
        for (let n=el; n && n!==player; n=n.parentElement) {
          if (getComputedStyle(n).clipPath === 'inset(100%)') return false;
        }
        return true;
      });
      const faults = [], sent = [], started = [];
      let cc;
      const settings = {
        target:'zh-CN', mode:'bilingual', fullTrack:true,
        video:{ background:70, layers:{ original:{size:80,ink:'#eeeeee'}, translation:{size:110,ink:'#fff5bc'} } }
      };
      const cap = createCaptionTranslator({
        settings: () => settings, changed() {}, error(e) { faults.push(e.message); },
        translate(texts, kind) {
          return new Promise(resolve => sent.push({
            kind, texts, at:performance.now(),
            reply(text) { this.answer = text; resolve([text]); }
          }));
        }
      });
      function row(text) {
        const node = document.createElement('span');
        node.className = 'caption-visual-line';
        const leaf = document.createElement('span');
        leaf.className = 'ytp-caption-segment';
        leaf.textContent = text;
        node.append(leaf);
        return node;
      }
      function write(parts, replace = false) {
        started.push(performance.now());
        if (!cc || replace) {
          const next = document.createElement('div');
          next.className = 'ytp-caption-window-container';
          next.style.opacity = '0.94';
          const win = document.createElement('div');
          win.className = 'caption-window ytp-caption-window-bottom';
          win.append(...parts.map(row));
          next.append(win);
          if (cc) cc.replaceWith(next); else player.append(next);
          cc = next;
        } else cc.firstChild.replaceChildren(...parts.map(row));
      }
      function inspect() {
        const hosts = displayed();
        const pair = hosts[0]?.[1].firstElementChild;
        const lines = pair ? Array.from(pair.children, el => {
          if (!visible(el) || !el.textContent) return null;
          const range = document.createRange();
          range.selectNodeContents(el);
          const rows = new Set(Array.from(range.getClientRects()).filter(r => r.width && r.height)
            .map(r => Math.round(r.top)));
          const css = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return { text:el.textContent, rows:rows.size, top:rect.top, bottom:rect.bottom,
            style:[css.fontSize, css.fontWeight, css.fontFamily, css.color, css.textShadow] };
        }) : [];
        return {
          native:nativeVisible(), hosts:hosts.length, lines,
          frame:document.fullscreenElement?.contains(hosts[0]?.[0] || null) || false,
          time:v.currentTime, paused:paused || +v.paused
        };
      }
      let monitoring = true, translationOnly = false, sampleFrame = 0;
      const transitions = [];
      function sample() {
        if (!monitoring) return;
        sampleFrame++;
        const state = inspect();
        const [source, translation] = state.lines;
        if (state.hosts > 1 || state.native) {
          if (!faults.length) faults.push('A frame contains a second renderer or unsuppressed native CC');
        }
        if (!translationOnly) {
          if (!!source !== !!translation && !faults.length) faults.push('Only one bilingual row was visible at frame ' + sampleFrame);
          if (source && translation && !sent.some(r => r.texts[0] === source.text && r.answer === translation.text) && !faults.length) {
            faults.push('Different cues appeared as a pair at frame ' + sampleFrame);
          }
          const old = transitions.at(-1);
          if (!old || old.source !== source?.text || old.translation !== translation?.text) {
            transitions.push({ frame:sampleFrame, source:source?.text, translation:translation?.text });
          }
        } else if (source && !faults.length) {
          faults.push('Source leaked through translation-only mode');
        }
        requestAnimationFrame(sample);
      }
      window.qa = {
        player, v, cap, inspect, write, sent, faults, transitions,
        clear(){ cc.firstChild.replaceChildren(); },
        only(){ translationOnly = true; cap.setMode('translation'); },
        dark(){ background = 'black'; paint(); },
        rewrite(){ cc.style.opacity = '1'; },
        timings(){ return sent.map((r,i) => Math.round(r.at - started[i])); },
        finish(){
          monitoring = false;
          cap.stop();
          const state = inspect();
          clearInterval(timer); v.srcObject.getTracks().forEach(t => t.stop());
          return { state, faults };
        }
      };
      cap.start();
      sample();
    });

    const samples = [
      [['The brass key is', 'inside the red drawer.'], '铜钥匙在红色抽屉里。'],
      [['The shop closes', 'before sunset.'], '商店日落前关门。'],
      [['Our ferry leaves', 'in five minutes.'], '渡船五分钟后启航。'],
      [['Remember to pack', 'a warm coat.'], '记得带一件厚外套。']
    ];
    const text = index => samples[index][0].join(' ');
    const snapshot = () => page.evaluate(() => qa.inspect());
    const translated = async index => {
      await page.evaluate(([i, answer]) => qa.sent[i].reply(answer), [index, samples[index][1]]);
      await page.waitForFunction(expected => qa.inspect().lines[1]?.text === expected, samples[index][1]);
      const state = await snapshot();
      assert.equal(state.hosts, 1);
      assert.equal(state.native, false);
      assert.equal(state.lines[1].rows, 1);
      return state;
    };
    async function pending(index, replace = false) {
      await page.evaluate(([parts, replace]) => qa.write(parts, replace), [samples[index][0], replace]);
      await page.waitForFunction(i => qa.sent.length > i, index);
      const request = await page.evaluate(i => ({ kind:qa.sent[i].kind, texts:qa.sent[i].texts }), index);
      assert.deepEqual(request, { kind:'caption', texts:[text(index)] }, 'send one complete sentence per cue');
      const state = await snapshot();
      assert.equal(state.native, false, 'site CC still visible while waiting');
      assert.equal(state.lines.filter(Boolean).length, 0, 'source or previous translation leaked into a pending cue');
      return state;
    }
    const before = await pending(0);
    await page.waitForFunction(t => qa.v.currentTime > t + .22, before.time);
    assert.equal((await snapshot()).lines.filter(Boolean).length, 0, 'a delayed reply must not reveal just the original');
    const after = await translated(0);
    assert.ok(after.time > before.time, 'playback did not advance while waiting');
    assert.equal(after.lines[0].text, text(0));
    assert.equal(after.lines[0].rows, 1);
    assert.ok(after.lines[0].bottom <= after.lines[1].top + .5, 'source and translation collide');
    // Player rewrites its inline opacity, then replaces the entire caption container.
    await page.evaluate(() => { qa.dark(); qa.rewrite(); });
    await page.waitForTimeout(100);
    assert.equal((await snapshot()).native, false);
    await page.evaluate(() => qa.clear());
    await page.waitForFunction(() => qa.transitions.length >= 3 && !qa.transitions.at(-1).source);
    assert.equal((await snapshot()).lines.filter(Boolean).length, 0, 'both rows must disappear at the cue boundary');
    await pending(1);
    await pending(2, true);
    await page.evaluate(answer => qa.sent[1].reply(answer), samples[1][1]);
    await page.waitForTimeout(90);
    const latest = await snapshot();
    assert.equal(latest.lines.filter(Boolean).length, 0, 'a late reply replaced the pending cue');
    await translated(2);
    await page.waitForFunction(expected => qa.transitions.at(-1)?.translation === expected, samples[2][1]);
    const events = await page.evaluate(() => qa.transitions.map(t => [t.source || '', t.translation || '']));
    assert.deepEqual(events, [
      ['', ''], [text(0), samples[0][1]], ['', ''], [text(2), samples[2][1]]
    ], 'each transition must contain a complete pair or no subtitle at all');
    await page.evaluate(() => qa.player.requestFullscreen());
    await page.waitForFunction(() => qa.inspect().frame);
    const full = await snapshot();
    assert.equal(full.hosts, 1);
    assert.equal(full.native, false);
    assert.deepEqual(full.lines.map(line => line.text), [text(2), samples[2][1]]);
    assert.deepEqual(full.lines.map(line => line.rows), [1, 1]);
    await page.evaluate(() => qa.only());
    await pending(3, true);
    const only = await translated(3);
    assert.equal(only.lines[0], null);
    assert.equal(only.paused, 0, 'the translation must never pause playback');
    assert.ok(only.time > after.time);
    await page.evaluate(() => document.exitFullscreen());
    const timings = await page.evaluate(() => qa.timings());
    assert.equal(timings.length, samples.length, 'duplicate requests during player transitions');
    const { state, faults } = await page.evaluate(() => qa.finish());
    assert.equal(state.native, true, 'site CC not restored');
    assert.equal(state.hosts, 0);
    assert.deepEqual(faults, []);
    assert.deepEqual(errors, []);
    console.log('PASS frame-by-frame paired CC, uninterrupted playback, late replies, no duplicate layers, fullscreen, restore');
    console.log('Observed CC change to mock request dispatch in ms (excludes network/model time):',timings.join(', '));
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
