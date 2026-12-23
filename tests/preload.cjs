'use strict';
// A rendered, virtualized transcript on an offline watch-page fixture. The
// reader and "open" action are isolated fakes. No video, account or API required.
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
    const page = await browser.newPage({ offline: true, viewport: {width: 1200, height: 760} });
    page.setDefaultTimeout(6000);
    const fixture = 'https://www.youtube.com/watch?v=demo';
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      if (route.request().url() !== fixture) {
        errors.push('Unexpected request: ' + route.request().resourceType());
        return route.abort();
      }
      return route.fulfill({contentType: 'text/html', body: `<!doctype html>
        <style>
          body{margin:0; padding:190px 20px 1600px; overflow-anchor:none}
          ytd-watch-flexy{display:flex;gap:24px}
          video{background:#123;width:520px;height:310px}
          ytd-watch-metadata,ytd-engagement-panel-section-list-renderer{display:block}
          .box{width:260px;height:120px;overflow-y:auto;overflow-anchor:none}
          ytd-transcript-segment-list-renderer{display:block;position:relative}
          transcript-segment-view-model{position:absolute;display:block;height:20px}
        </style>
        <ytd-watch-flexy video-id="demo"><div><video muted playsinline></video><ytd-watch-metadata></ytd-watch-metadata></div>
        <ytd-engagement-panel-section-list-renderer><div id="scroll" class="box">
          <ytd-transcript-segment-list-renderer id="panel"></ytd-transcript-segment-list-renderer>
        </div></ytd-engagement-panel-section-list-renderer>
        <div id="comments" class="box"><div style="height:1600px">Other scrollable content</div></div>
        </ytd-watch-flexy>`});
    });
    await page.goto(fixture);
    await page.addScriptTag({path:path.resolve(__dirname,'../extension/preload.js')});
    await page.evaluate(() => {
      const player = document.querySelector('ytd-watch-flexy');
      const video = player.querySelector('video');
      const panel = document.getElementById('panel');
      const scroller = document.getElementById('scroll');
      const comments = document.getElementById('comments');
      const n = 32, height = 20, original = 100;
      panel.style.height = n * height + 'px';
      const forbidden = [];
      const lock = (name, value) => Object.defineProperty(video, name, {
        get:()=>value, set:()=>forbidden.push(name), configurable:true
      });
      lock('currentTime', 11.25); lock('muted', true); lock('playbackRate', 1);
      video.play = () => { forbidden.push('play'); return Promise.resolve(); };
      video.pause = () => forbidden.push('pause');
      const render = () => {
        const start = Math.floor(scroller.scrollTop / height);
        const end = Math.min(n, Math.ceil((scroller.scrollTop + scroller.clientHeight) / height));
        const list = document.createDocumentFragment();
        for (let i=start; i<end; i++) {
          const row = document.createElement('transcript-segment-view-model');
          row.style.top = (i * height) + 'px';
          row.dataset.index = String(i);
          row.textContent = 'Synthetic scene ' + i;
          list.append(row);
        }
        panel.replaceChildren(list);
      };
      scroller.addEventListener('scroll', render);
      window.scrollTo(0, 125);
      comments.scrollTop = 70;
      scroller.scrollTop = original;
      render();
      const prefs = {fullTrack:true,autoTranscript:false};
      const state = {enabled:true,found:true,trackIndex:-1,file:'',canOffset:false,external:''};
      const events = {opens:[],force:[],positions:[],aborted:0};
      const nativeScroll = scroller.scrollTo.bind(scroller);
      scroller.scrollTo = (...args) => { events.moves = (events.moves || 0) + 1; nativeScroll(...args); };
      window.addEventListener('scroll',()=>{if (window.scrollY!==125) forbidden.push('document scroll');});
      comments.addEventListener('scroll',()=>{if (comments.scrollTop!==70) forbidden.push('comments scroll');});
      const seen = new Set();
      const status = () => ({count:seen.size,visible:true,coverage:seen.size===n?'likely':'partial'});
      const reader = {
        refresh() {
          events.positions.push(scroller.scrollTop);
          for (const el of panel.children) seen.add(Number(el.dataset.index));
        },
        status, getPanel:()=>panel
      };
      const caption = {status:()=>({...state}),setFullTrack:flag=>events.force.push(flag)};
      const opts = {missing:false,opening:false};
      window.openYiduTranscript = async signal => {
        events.opens.push(location.search);
        if (opts.missing) throw Error('No transcript available');
        if (opts.opening) await new Promise((resolve,reject) => {
          signal.addEventListener('abort',()=>{
            events.aborted++;
            reject(new Error('Aborted fixture'));
          },{once:true});
        });
        return 'Opened';
      };
      function navigate(id, ready=true) {
        history.replaceState(null, '', '/watch?v=' + id);
        if (ready) player.setAttribute('video-id',id);
        seen.clear();
        scroller.scrollTop=original;
        render();
      }
      const preload = createYiduPreload({caption,reader,settings:()=>prefs});
      window.qa = {
        preload, prefs, state, opts, events, navigate, player, scroller, reader, seen, n, original,
        snapshot:()=>({ ...events,...preload.status(), count:seen.size, mounted:panel.children.length,
          position:scroller.scrollTop, page:scrollY, comments:comments.scrollTop,forbidden }),
        startManual(){ this.running=preload.prepare(true); },
        interrupt(){
          scroller.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:235}));
          scroller.scrollTop=235;
        }
      };
    });
    const run = fn=>page.evaluate(fn);
    const wait = fn=>page.waitForFunction(fn);
    const snapshot = ()=>run(()=>qa.snapshot());
    const quiet = async () => {
      const before = await snapshot();
      await page.waitForTimeout(420);
      const after = await snapshot();
      assert.deepEqual(after.positions,before.positions,'continued scanning after interrupted or cancelled task');
      assert.deepEqual(after.opens,before.opens);
      return after;
    };
    const safe = s => {
      assert.deepEqual(s.forbidden,[],'the preloader must not alter playback');
      assert.equal(s.page,125,'document moved while collecting transcript');
      assert.equal(s.comments,70,'other scrollable area moved');
    };

    // A manual request must be able to run without enabling remembered automatic opening.
    await run(()=>{ qa.preload.update(); qa.startManual(); });
    await run(()=>qa.preload.prepare(true));
    await run(()=>qa.running);
    let s=await snapshot();
    assert.deepEqual(s.opens,['?v=demo']);
    assert.equal(s.stage,'ready'); assert.equal(s.count,32);
    assert(s.mounted<=7 && s.positions.length>=5,'fixture did not exercise virtualization');
    assert(s.positions.includes(0) && s.positions.some(pos=>pos>=500));
    assert.equal(s.position,100);
    assert.deepEqual(s.force,[true]);
    safe(s);
    console.log('PASS manual prefetch, duplicate suppression, virtual windows and panel scroll restoration');

    // Enable auto mode and wait for the delayed SPA player to adopt the new ID.
    await run(()=>{
      qa.prefs.autoTranscript=true;
      qa.navigate('second',false);
      qa.preload.update();
    });
    assert.equal((await snapshot()).opens.length,1);
    await run(()=>{
      qa.player.setAttribute('video-id','second');
      qa.preload.update();qa.preload.update();
    });
    await wait(()=>qa.preload.status().stage==='ready');
    await run(()=>qa.preload.update());
    await page.waitForTimeout(970);
    s=await snapshot();
    assert.deepEqual(s.opens,['?v=demo','?v=second']);
    assert.deepEqual(s.force,[true],'automatic opening must not force playback-gated translation');
    assert.equal(s.count,32); assert.equal(s.position,100); safe(s);
    console.log('PASS remembered auto mode, stale player guard, once per video');

    await run(()=>{qa.navigate('user');qa.preload.update();});
    await wait(()=>qa.scroller.scrollTop===0);
    await run(()=>qa.interrupt());
    await wait(()=>qa.preload.status().stage==='partial');
    s=await quiet();
    assert.equal(s.position,235,'manual scroll must win');
    assert(s.count>0 && s.count<32);safe(s);
    console.log('PASS manual scrolling takes precedence without rewinding the user');

    // Turning the caption switch off must stop a scan in progress.
    await run(()=>{qa.navigate('stop');qa.preload.update();});
    await wait(()=>qa.scroller.scrollTop===0);
    await run(()=>{qa.state.enabled=false;qa.preload.update();});
    s=await quiet();
    assert.equal(s.position,100);safe(s);
    // Cancelling during opening must propagate to the waiting control helper.
    await run(()=>{
      qa.state.enabled=true;qa.opts.opening=true;qa.navigate('opening');qa.preload.update();
    });
    await wait(()=>qa.preload.status().stage==='opening');
    await run(()=>{qa.prefs.fullTrack=false;qa.preload.update();});
    s=await quiet();
    assert.equal(s.aborted,1);assert.equal(s.count,0);safe(s);
    console.log('PASS disabling captions and full-track aborts active scanning and opening');

    await run(()=>{
      qa.prefs.fullTrack=true;qa.opts.opening=false;qa.opts.missing=true;
      qa.navigate('missing');qa.preload.update();
    });
    await wait(()=>qa.preload.status().stage==='unavailable');
    await run(()=>qa.preload.update());
    s=await quiet();
    assert.equal(s.opens.filter(x=>x==='?v=missing').length,1);
    assert.equal(s.count,0);assert.match(s.message,/No transcript available/);
    await assert.rejects(run(()=>qa.preload.prepare(true)),/No transcript available/);
    safe(await snapshot());
    console.log('PASS missing transcript stays nonfatal, no automatic retries, explicit retry allowed');

    await run(()=>{qa.opts.missing=false;qa.navigate('auto-off');qa.preload.update();});
    await wait(()=>qa.scroller.scrollTop===0);
    await run(()=>{qa.prefs.autoTranscript=false;qa.preload.update();});
    s=await quiet();
    assert.equal(s.position,100);safe(s);
    console.log('PASS turning off automatic prefetch cancels in-flight automatic scrolling');
    const unchanged=await run(async()=>{
      const before=qa.events.moves;
      qa.navigate('complete');
      for(let i=0;i<qa.n;i++)qa.seen.add(i);
      await qa.preload.prepare(true);
      return qa.events.moves===before;
    });
    assert(unchanged,'an already complete transcript should not be scrolled');
    const ignored=await run(()=>{
      const count=qa.events.opens.length;
      qa.prefs.autoTranscript=true;
      qa.navigate('blocked');
      qa.state.file='local.vtt';qa.preload.update();
      qa.state.file='';qa.state.trackIndex=0;qa.preload.update();
      qa.state.trackIndex=-1;qa.state.canOffset=true;qa.preload.update();
      qa.state.canOffset=false;qa.state.found=false;qa.preload.update();
      qa.state.found=true;
      qa.player.querySelector('video').classList.add('ad-showing');
      qa.preload.update();
      qa.state.enabled=false;qa.preload.update();
      return qa.events.opens.length===count;
    });
    assert(ignored,'avoid automatic opens for local files, native tracks, ads or missing video');
    safe(await snapshot());assert.deepEqual(errors,[]);
    console.log('PASS complete list and ineligible sources stay untouched');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
