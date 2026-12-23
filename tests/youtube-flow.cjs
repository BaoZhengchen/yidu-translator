'use strict';
// Synthetic watch page, offline browser, no live service requests.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'yidu-cc-flow-'));
const extension=path.join(temp,'extension');
const url='https://www.youtube.com/watch?v=synthetic';
async function exercise(){
  fs.cpSync(path.resolve(__dirname,'../extension'),extension,{recursive:true});
  const file=path.join(extension,'manifest.json');
  const m=JSON.parse(fs.readFileSync(file,'utf8'));
  m.host_permissions=['https://www.youtube.com/*']; // only in the disposable copy
  m.content_security_policy.extension_pages="script-src 'self'; object-src 'none'; connect-src 'none'";
  fs.writeFileSync(file,JSON.stringify(m));
  const context=await chromium.launchPersistentContext('',{
    channel:'chromium',headless:true,offline:true,locale:'zh-CN',viewport:{width:1350,height:830},
    args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider',
      '--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  context.setDefaultTimeout(8000);
  try{
    const errors=[];
    context.on('weberror',e=>errors.push(e.error().message));
    await context.route('**/*',r=>{
      if(r.request().url().startsWith('chrome-extension://'))return r.continue();
      if(r.request().url()!==url)return r.abort();
      return r.fulfill({contentType:'text/html',body:'<!doctype html><style>video{display:block;width:1152px;height:648px;background:#14344a}ytd-watch-flexy,ytd-watch-metadata,.caption-visual-line,ytd-transcript-segment-renderer{display:block}</style>'+
        '<ytd-watch-flexy video-id="synthetic"><div class="html5-video-player"><video></video>'+
        '<div class="ytp-caption-window-container"><span class="caption-visual-line">A new train</span><span class="caption-visual-line">is arriving.</span></div></div>'+
        '<ytd-watch-metadata><div id="description"><button>Show transcript</button></div></ytd-watch-metadata></ytd-watch-flexy>'});
    });
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    const popupUrl=new URL('popup.html',worker.url()).href;
    await worker.evaluate(async()=>{
      await chrome.storage.session.set({key:'sk-'+'artificial-offline-test'});
      await chrome.storage.local.set({askedForMemory:true,mode:'bilingual'});
      globalThis.sent=[];
      globalThis.fetch=async(_,opts)=>{
        const {inputs}=JSON.parse(JSON.parse(opts.body).messages[1].content);
        sent.push(inputs);
        return Response.json({choices:[{message:{content:JSON.stringify({translations:inputs.map(t=>'译 '+t)})}}]});
      };
    });
    const settingsUrl=new URL('settings.html',worker.url()).href;
    for(let n=0;n<100&&!context.pages().some(p=>p.url()===settingsUrl);n++)await new Promise(r=>setTimeout(r,30));
    const page=await context.newPage();
    await page.goto(url);
    await page.evaluate(()=>{
      window.opened=0;
      document.querySelector('button').onclick=()=>{
        opened++;
        const list=document.createElement('ytd-transcript-segment-list-renderer');
        list.style.display='block';
        for(let i=0;i<10;i++){
          const row=document.createElement('ytd-transcript-segment-renderer');
          row.innerHTML='<span class="segment-timestamp">0:0'+i+'</span><span class="segment-text">Station number '+i+'.</span>';
          list.append(row);
        }
        document.querySelector('ytd-watch-flexy').append(list);
      };
    });
    const tab=await worker.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
    const popup=await context.newPage();
    await popup.addInitScript(({tab,url})=>{
      chrome.permissions.request=async()=>false;
      chrome.tabs.query=async()=>[{id:tab,url}];
    },{tab,url});
    await popup.goto(popupUrl);
    await page.bringToFront();
    await popup.click('#caption');
    await popup.waitForSelector('#openTranscript');
    await popup.waitForFunction(()=>document.querySelector('#cstat').innerText.includes('已译 1 条'));
    assert.equal(await page.evaluate(()=>opened),0);
    assert.deepEqual(await worker.evaluate(()=>sent),[['A new train is arriving.']]);
    if(process.env.YIDU_SHOTS){
      const clip=await popup.locator('body').boundingBox();
      await popup.screenshot({path:path.join(process.env.YIDU_SHOTS,'transcript-button.png'),clip});
    }
    await popup.click('#openTranscript');
    await popup.waitForFunction(()=>document.querySelector('#cstat').innerText.includes('已译 10 条'));
    assert.equal(await page.evaluate(()=>opened),1);
    // Duration is unknown for this fixture, so never promise complete coverage.
    assert.equal(await popup.innerText('#openTranscript'),'补读文字稿');
    assert.match(await popup.innerText('#transcriptStatus'),/已读.*范围待确认/);
    await popup.click('#review');await popup.click('#allCues');
    await popup.waitForFunction(()=>document.querySelectorAll('#lines button').length===10);
    assert.deepEqual((await worker.evaluate(()=>sent))[1],['Station number 0.']);
    assert.equal((await worker.evaluate(()=>sent.flat())).length,11);
    // This part of the video is not covered by the partial transcript.
    await page.evaluate(()=>{
      document.querySelector('.ytp-caption-window-container').textContent='The last station.';
      document.querySelector('video').currentTime=65;
    });
    for(let n=0;n<50&&!await worker.evaluate(()=>sent.flat().includes('The last station.'));n++)await page.waitForTimeout(60);
    assert.deepEqual((await worker.evaluate(()=>sent)).at(-1),['The last station.']);
    await popup.click('#back');
    await popup.click('#showVideo');
    await popup.check('#autoTranscript');
    await popup.waitForFunction(async()=> (await chrome.storage.local.get('autoTranscript')).autoTranscript);
    // A second visit sees the persisted automatic option. Re-create the
    // page as a new, explicitly synthetic video, without manually opening a panel.
    await page.addInitScript(()=>{
      window.opened=0;
      document.addEventListener('click',e=>{
        if(!e.target.matches('#description button'))return;
        opened++;
        const list=document.createElement('ytd-transcript-segment-list-renderer');
        list.style.display='block';
        for(let i=0;i<6;i++){
          const cue=document.createElement('ytd-transcript-segment-renderer');
          cue.innerHTML='<span class="segment-timestamp">0:0'+i+'</span><span class="segment-text">On the next trip '+i+'.</span>';
          list.append(cue);
        }
        document.querySelector('ytd-watch-flexy').append(list);
      });
    });
    await page.reload();await page.bringToFront();await popup.reload();
    await popup.waitForFunction(()=>document.querySelector('#caption').getAttribute('aria-checked')==='true');
    await page.waitForFunction(()=>window.opened===1);
    await popup.waitForFunction(()=>document.querySelector('#cstat').innerText.includes('等待播放'));
    assert.equal((await worker.evaluate(()=>sent.flat())).filter(t=>t.includes('next trip')).length,0);
    await popup.waitForFunction(()=>document.querySelector('#openTranscript').innerText==='立即预译');
    await popup.click('#openTranscript');
    await popup.waitForFunction(()=>document.querySelector('#cstat').innerText.includes('已译 6 条'));
    assert.equal((await worker.evaluate(()=>sent.flat())).filter(t=>t.includes('next trip')).length,6);
    assert.equal(await page.evaluate(()=>opened),1);
    console.log('PASS remembered YouTube loading, paused playback gate, explicit preparation while paused');
    assert.deepEqual(errors,[]);
    console.log('PASS offline watch page: joined CC, manual transcript, immediate cue, whole track, gap fallback');
  }finally{await context.close();}
}
exercise().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
