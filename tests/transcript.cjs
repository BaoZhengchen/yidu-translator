'use strict';
// Run with node tests/transcript.cjs. These synthetic DOM fixtures do not open
// YouTube, retrieve media, use API credentials or launch a local server.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({
    channel: 'chromium', headless: true,
    args: ['--disable-background-networking',
      '--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider',
      '--deny-permission-prompts', '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server']
  });
  try {
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(4500);
    const errors = [], external = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      if (!route.request().isNavigationRequest() ||
          !['https://video.test/watch?v=one', 'https://www.youtube.com/watch?v=fixture'].includes(route.request().url())) {
        external.push(route.request().url());
        return route.abort();
      }
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><style>video{display:block;width:640px;height:350px}' +
          'ytd-transcript-segment-renderer,transcript-segment-view-model,' +
          'ytd-engagement-panel-section-list-renderer{display:block}</style><main></main>'
      });
    });
    await page.goto('https://video.test/watch?v=one');
    await page.addScriptTag({ path: path.join(__dirname, '../extension/transcript.js') });
    const run = fn => page.evaluate(fn);
    const wait = fn => page.waitForFunction(fn);
    const latest = () => run(() => events.at(-1));
    await run(() => {
      window.main = document.querySelector('main');
      window.events = [];
      window.clears = 0;
      window.panel = document.createElement('ytd-engagement-panel-section-list-renderer');
      window.old = (time, original) => '<ytd-transcript-segment-renderer>' +
        '<div class="segment-timestamp" aria-hidden="true">' + time + '</div>' +
        '<yt-formatted-string class="segment-text">' + original +
        '<span data-ds-ignore>ignore translated overlay</span></yt-formatted-string></ytd-transcript-segment-renderer>';
      window.modern = (time, original, legacy = false) => '<transcript-segment-view-model>' +
        '<div class="ytwTranscriptSegmentViewModelTimestamp" aria-hidden="true">' + time + '</div>' +
        '<div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">Spoken clock label</div>' +
        '<span ' + (legacy ? 'class="yt-core-attributed-string"' : 'role="text" class="ytAttributedStringHost"') +
        '>' + original + '</span></transcript-segment-view-model>';
      window.reader = createTranscriptReader({
        onTimeline(rows, label) {
          events.push({ rows: structuredClone(rows), label });
          rows[0].original = 'Callback must not mutate reader state';
        },
        onClear() { clears++; }
      });
      panel.innerHTML = old('0:00', 'A <b>short</b> film') + old('0:03', 'A second line') +
        old('0:06', 'Closing line') + old('0:06', 'Closing line');
      main.append(panel);
      reader.start();
      reader.start();
    });
    assert.equal(await run(() => events.length), 0, 'Transcript needs a video');
    await run(() => {
      panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
      window.video = document.createElement('video');
      main.prepend(video);
      reader.refresh();
    });
    assert.equal(await run(() => events.length), 0);
    await run(() => panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'));
    await wait(() => events.length === 1);
    assert.deepEqual((await latest()).rows, [
      { start: 0, end: 3, original: 'A short film' },
      { start: 3, end: 6, original: 'A second line' },
      { start: 6, end: 10, original: 'Closing line' }
    ]);
    await run(() => {
      history.pushState({}, '', '/watch?v=one&t=18');
      reader.refresh();
      reader.refresh();
      panel.hidden = true;
      reader.refresh();
    });
    assert.deepEqual(await run(() => [events.length, clears, reader.status().count, reader.status().visible]),
      [1, 0, 3, false]);
    await run(() => {
      panel.hidden = false;
      // A virtual list scroll replaces the mounted nodes with another window.
      panel.innerHTML = modern('0:06', 'Closing line') + modern('0:10', 'First new line', true) +
        modern('0:14', 'Next <b>line</b>') + modern('0:14', 'Next <b>line</b>');
    });
    await wait(() => events.length === 2);
    const combined = await latest();
    assert.deepEqual(combined.rows.map(row => row.start), [0, 3, 6, 10, 14]);
    assert.equal(combined.rows.at(-1).original, 'Next line');
    assert.match(combined.label, /YouTube.*5.*0:00.*0:14/);
    assert.doesNotMatch(combined.label, /完整|全集|全片|全轨/);
    await run(() => { reader.refresh(); history.pushState({}, '', '/watch?v=two'); });
    await wait(() => clears === 1);
    await run(() => reader.refresh());
    assert.deepEqual(await run(() => [events.length, reader.status().count]), [2, 0],
      'A stale panel from the previous SPA route must not be replayed');
    await run(() => {
      panel.lang = 'en';
      panel.innerHTML = modern('1:01:02', 'One') + modern('1:01:04', 'Two') + modern('1:01:06', 'Three');
    });
    await wait(() => events.length === 3);
    assert.deepEqual((await latest()).rows.map(row => row.start), [3662, 3664, 3666]);
    assert.match((await latest()).label, /1:01:02.*1:01:06/);
    await run(() => {
      panel.lang = 'fr';
      panel.innerHTML = modern('1:01:02', 'Un') + modern('1:01:04', 'Deux') + modern('1:01:06', 'Trois');
    });
    await wait(() => events.length === 4);
    assert.equal(await run(() => clears), 2);
    assert.deepEqual((await latest()).rows.map(row => row.original), ['Un', 'Deux', 'Trois']);
    await run(() => {
      panel.remove();
      reader.refresh();
    });
    assert.deepEqual(await run(() => [reader.status().count, reader.status().visible]), [3, false]);
    await run(() => {
      const next = document.createElement('video');
      video.replaceWith(next);
      window.video = next;
    });
    await wait(() => clears === 3);
    assert.equal(await run(() => reader.status().count), 0);
    console.log('PASS legacy and modern YouTube markup, virtual windows, duplicate rows, SPA and video changes');

    await run(() => {
      window.box = document.createElement('section');
      main.append(box);
      window.fixture = '<p>0:02 First caption</p><p>0:05 Second caption</p><p>0:09 Third caption</p>';
      box.innerHTML = fixture;
      reader.refresh(); // ordinary timestamped page content
      box.id = 'transcript';
      for (const attr of ['contenteditable', 'data-private', 'data-sensitive', 'data-ds-ignore', 'aria-hidden']) {
        box.setAttribute(attr, 'true');
        reader.refresh();
        box.removeAttribute(attr);
      }
      box.style.display = 'none';
      reader.refresh();
      box.style.display = '';
      for (const invalid of [
        '<p>0:02 Only one</p><p>0:03 Only two</p>',
        '<p>0:00 Chapter one</p><p>3:00 Chapter two</p><p>5:00 Chapter three</p>',
        '<p>0:04 Wrong order</p><p>0:03 Previous</p><p>0:15 Last</p>',
        '<p>0:95 Incorrect clock</p><p>0:04 Correct</p><p>0:09 Last</p>',
        '<p>0:03 Visible</p><p>0:06 Visible</p><p style="display:none">0:09 Hidden</p>'
      ]) { box.innerHTML = invalid; reader.refresh(); }
      box.replaceChildren();
    });
    assert.equal(await run(() => events.length), 4, 'Do not infer a transcript from low-confidence text');
    await run(() => {
      box.innerHTML = '<ol>' + ['0:03.5 – 0:05.1', '0:05,500', '0:08'].map((time, i) =>
        '<li><time>' + time + '</time><span class="transcript-text">Caption ' + i + '</span></li>').join('') + '</ol>';
      reader.refresh();
    });
    assert.deepEqual((await latest()).rows, [
      { start: 3.5, end: 5.1, original: 'Caption 0' },
      { start: 5.5, end: 8, original: 'Caption 1' },
      { start: 8, end: 12, original: 'Caption 2' }
    ]);
    assert.match((await latest()).label, /网页文字稿/);
    await run(() => {
      Object.defineProperty(video, 'currentSrc', { value: 'blob:test-one', configurable: true });
      reader.refresh();
      Object.defineProperty(video, 'currentSrc', { value: 'blob:test-two', configurable: true });
      reader.refresh();
    });
    assert.deepEqual(await run(() => [clears, reader.status().count]), [4, 0]);
    await run(() => { box.innerHTML = fixture; reader.refresh(); });
    assert.deepEqual((await latest()).rows.map(row => row.original), ['First caption', 'Second caption', 'Third caption']);
    await run(() => {
      reader.stop();
      reader.stop();
      reader.refresh();
      box.innerHTML = fixture.replace('First', 'Disabled');
    });
    await page.waitForTimeout(330);
    assert.deepEqual(await run(() => [events.length, clears, reader.status().enabled, reader.status().count]),
      [6, 5, false, 0]);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('PASS public transcript lists, fractional clocks, visibility, privacy, confidence and lifecycle');

    await assert.rejects(run(() => openYiduTranscript()), /桌面版/);
    // Synthetic watch page. The offline context intercepts this URL just as
    // it intercepts video.test above. Every other request is blocked.
    await page.goto('https://www.youtube.com/watch?v=fixture');
    await page.addScriptTag({ path: path.join(__dirname, '../extension/transcript.js') });
    await run(() => {
      document.querySelector('main').innerHTML =
        '<ytd-watch-flexy video-id="fixture"><video></video>' +
        '<button id="expand">more</button>' + // unrelated expander
        '<button>Show transcript</button>' +
        '<ytd-watch-metadata><div id="description">' +
        '<button aria-label="Subscribe">Show transcript</button>' +
        '<a href="/bad"><button>Show transcript</button></a>' +
        '<button hidden>Show transcript</button>' +
        '<button disabled>Show transcript</button>' +
        '<button aria-disabled="true">Show transcript</button>' +
        '<button>More related videos</button>' +
        '<div id="description-inline-expander"></div></div></ytd-watch-metadata>' +
        '<ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript" ' +
        'visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" style="height:3px"></ytd-engagement-panel-section-list-renderer>' +
        '</ytd-watch-flexy>';
      window.clicks = [];
      window.description = document.querySelector('#description-inline-expander');
      window.panel = document.querySelector('[target-id]');
      window.displayed = () => panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
      window.hide = () => panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
      window.button = (name, value, action) => {
        const control = document.createElement('button');
        control.id = name;
        control.textContent = value;
        control.onclick = action;
        description.replaceChildren(control);
        return control;
      };
      document.addEventListener('click', e => clicks.push(e.target.id || 'wrong'), true);
    });
    await assert.rejects(run(() => openYiduTranscript()), /视频说明/);
    assert.deepEqual(await run(() => clicks), []);
    await run(() => {
      button('expand', '…more', () => {
        setTimeout(() => {
          const shown = button('open', '', () => setTimeout(displayed, 20));
          shown.setAttribute('aria-label', 'Show transcript');
        }, 20);
      });
    });
    const results = await run(() => Promise.all([openYiduTranscript(), openYiduTranscript()]));
    assert.match(results[0], /已打开/);
    assert.equal(results[0], results[1]);
    assert.match(await run(() => openYiduTranscript()), /已打开/);
    assert.deepEqual(await run(() => clicks), ['expand', 'open'], 'At most one click per intended control');
    assert.equal(await run(() => window.scrollY), 0);
    for (const label of ['显示转写文稿', '顯示轉錄稿']) {
      await page.evaluate(label => {
        hide();
        button('show', label, displayed);
      }, label);
      assert.match(await run(() => openYiduTranscript()), /已打开/);
    }
    await run(() => {
      hide();
      button('expand', '更多', () => {
        history.replaceState({}, '', '/watch?v=other');
        button('wrong-video', 'Show transcript', displayed);
      });
    });
    await assert.rejects(run(() => openYiduTranscript()), /加载完成/);
    await run(() => history.replaceState({}, '', '/shorts/fixture'));
    await assert.rejects(run(() => openYiduTranscript()), /桌面版/);
    assert.deepEqual(await run(() => clicks), ['expand', 'open', 'show', 'show', 'expand']);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('PASS user-triggered transcript helper, watch page boundaries, duplicate calls and safe fallback');

    // The user can turn subtitles off while YouTube is expanding its description.
    await run(() => {
      history.replaceState({}, '', '/watch?v=fixture');
      window.abortOpen = new AbortController();
      button('expand', 'More', () => {
        setTimeout(() => button('forbidden', 'Show transcript', displayed), 60);
      });
    });
    await assert.rejects(run(() => {
      const response = openYiduTranscript(abortOpen.signal);
      abortOpen.abort();
      return response;
    }), /取消/);
    await page.waitForTimeout(140);
    await assert.rejects(run(() => openYiduTranscript(abortOpen.signal)), /取消/);
    assert.deepEqual(await run(() => clicks.slice(5)), ['expand']);
    console.log('PASS abort before and during the official description transition');

    // Fresh synthetic video. The panel is deliberately shorter than one row.
    // The reader must include rendered rows below the fold without scrolling.
    await run(() => {
      displayed();
      window.video = document.querySelector('video');
      Object.defineProperty(video,'duration',{value:50,configurable:true});
      window.events=[];
      window.reader=createTranscriptReader({onTimeline(rows,label) { events.push({rows,label}); }});
      panel.innerHTML='<div id="segments-container" style="max-height:12px;overflow:auto"></div>';
      window.list=document.querySelector('#segments-container');
      window.renderRow=(attrs,marker,label,i)=>'<yt-transcript-segment-view-model style="display:block" '+attrs+'>'+
        marker+'<div class="ytwTranscriptSegmentViewModelSegmentText">'+label+' '+i+'</div></yt-transcript-segment-view-model>';
      window.mark = time => '<span class="segment-timestamp" aria-hidden="true">'+time+'</span>';
      window.link = (href,time) => '<a href="'+href+'">'+time+'</a>';
      list.innerHTML=
        renderRow('data-start-ms="250" data-end-ms="1250"',mark('0:00'),'First',0)+
        renderRow('start-time-ms="1725" duration-ms="800"',mark('0:01'),'Duration',1)+
        renderRow('data-start-seconds="3.875" end-time-seconds="4.75"',mark('0:03'),'Seconds',2)+
        renderRow('','<time datetime="PT5.5S">0:05</time>','Time',3)+
        renderRow('',link('/watch?v=fixture&t=7.25s','0:07'),'Linked',4)+
        renderRow('',link('/watch?v=fixture#t=0m9.35s','0:09'),'Hash',5)+
        renderRow('data-start="99999"',link('/watch?v=other&t=10.55s','0:10'),'Different video',6)+
        renderRow('',link('https://video.test/watch?v=fixture&t=12.22','0:12'),'Wrong origin',7)+
        renderRow('data-start-ms="5592"',mark('0:13'),'Mismatched start',8)+
        renderRow('data-start-ms="15180"','','Explicit unit',9);
      reader.start();
    });
    assert.deepEqual((await latest()).rows.map(({start,end})=>[start,end]),[
      [.25,1.25],[1.725,2.525],[3.875,4.75],[5.5,7.25],[7.25,9.35],[9.35,10],
      [10,12],[12,13],[13,15.18],[15.18,19.18]
    ]);
    assert.deepEqual(await run(()=>{
      const s=reader.status();
      return [s.start,s.end,s.count,s.duration,s.coverage,reader.getPanel()===list,list.scrollTop];
    }),[.25,19.18,10,50,'partial',true,0]);
    await run(()=>{
      list.innerHTML=renderRow('data-start-ms="48300"',mark('0:48'),'Last line',10);
      reader.refresh();
    });
    assert.deepEqual(await run(()=>[reader.status().count,reader.status().end,reader.status().coverage]),
      [11,50,'partial'],'A large gap remains even though the end was reached');
    await run(()=>{
      list.innerHTML=[19,24,29,34,39,44].map((second,i)=>renderRow('',mark('0:'+second),'Middle',i)).join('');
      reader.refresh();
      reader.refresh();
    });
    assert.deepEqual(await run(()=>[reader.status().count,reader.status().coverage,events.length]),
      [17,'likely',3]);
    await run(()=>{
      Object.defineProperty(video,'duration',{value:Infinity,configurable:true});
      reader.refresh();
      panel.hidden=true;
    });
    assert.deepEqual(await run(()=>{
      const s=reader.status();
      return [s.duration,s.coverage,reader.getPanel(),s.count];
    }),[0,'unknown',null,17]);
    await run(()=>reader.stop());
    assert.deepEqual(await run(()=>[reader.status().coverage,reader.status().count,reader.getPanel()]),
      ['unknown',0,null]);
    await run(()=>{
      panel.hidden=false;
      panel.innerHTML='<div data-transcript><p data-start-ms="215">One</p>'+
        '<p>0:02 <span class="text">Two</span></p><p data-start-seconds="4.05">Three</p></div>';
      reader.start();
    });
    assert.deepEqual((await latest()).rows.map(r=>[r.original,r.start]),[['One',.215],['Two',2],['Three',4.05]]);
    await run(()=>reader.stop());
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log('PASS precise visible times, current-video links, offscreen rows, tail windows and coverage confidence');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
