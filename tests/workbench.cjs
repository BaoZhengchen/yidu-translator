// Playwright + Chromium, using an isolated temporary browser profile and a mock worker interface.
// No external API, secret, private Chrome data, or on-disk user subtitles are involved.
const {chromium}=require('playwright');
const {strict:assert}=require('node:assert');
const fs=require('node:fs'),path=require('node:path');
const extension=path.resolve(__dirname,'../extension');
(async()=>{
  const {parseTranscript}=await import('../extension/project.js');
  const transcript='Transcript\r\n0:02\r\nThe door opens.\r\n[0:05.250] Wait for me!\n0:05,25 Stay here.\n[01:02:03.5]\nHe turns.\nVery slowly.';
  const parsed=parseTranscript(transcript);
  assert.deepEqual(parsed.map(r=>[r.start,r.end,r.original]),[
    [2,5.25,'The door opens.'],[5.25,3723.5,'Wait for me!\nStay here.'],[3723.5,3725.5,'He turns.\nVery slowly.']
  ]);
  for(const invalid of ['no timestamp','00:64 bad','0:04 hello\n00:03 earlier','0:01\n00:02 hello','[0:02 bad','0:01 '+ 'x'.repeat(4501)]) {
    assert.throws(()=>parseTranscript(invalid));
  }
  const context=await chromium.launchPersistentContext('',{
    channel:'chromium',headless:true,offline:true,locale:'zh-CN',viewport:{width:1120,height:820},
    args:['--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  context.setDefaultTimeout(6000);
  try {
    const service=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    await page.addInitScript(()=>{
      globalThis.calls=[];
      chrome.runtime.sendMessage=async msg=>{
        if(msg.action==='read')return {value:{config:{target:'zh-CN'},ready:true}};
        if(msg.action!=='fileBatch')return {error:'Unexpected action'};
        const n=calls.push(msg);
        if(globalThis.slow)await new Promise(resolve=>globalThis.resume=resolve);
        if(globalThis.fail)return {error:'offline'};
        return {value:msg.texts.map(text=>'译'+n+' / '+text)};
      };
    });
    await page.goto(new URL('workbench.html',service.url()).href);
    await page.waitForSelector('#pick:enabled');
    function srt(n) {
      return Array.from({length:n},(_,i)=>(i+1)+'\n00:00:'+String(i).padStart(2,'0')+',010 --> 00:00:'+String(i+1).padStart(2,'0')+',000\n'+
        (i===1?'A &amp; B &lt; C':i===2?'Line 1':'Line '+(i+1))).join('\n\n');
    }
    async function load(n){
      await page.locator('#file').setInputFiles({name:'demo.srt',mimeType:'text/plain',buffer:Buffer.from(srt(n))});
      await page.waitForFunction(n=>document.querySelectorAll('#rows article').length===Math.min(n,50),n);
    }
    const row=i=>'article[data-index="'+i+'"] ';
    const saved=()=>page.evaluate(async()=>!!(await chrome.storage.local.get('subtitleProjectV3')).subtitleProjectV3);
    const calls=()=>page.evaluate(()=>calls);
    const download=async type=>{
      await page.selectOption('#type',type);
      const [file]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
      return fs.readFileSync(await file.path(),'utf8').replaceAll('\r\n','\n');
    };
    await page.click('#paste');
    await page.fill('#transcriptText','no timestamp');
    await page.click('#previewPaste');
    assert.match(await page.textContent('#pasteError'),/时间码/);
    await page.fill('#transcriptText',transcript);
    await page.click('#previewPaste');
    assert.equal(await page.locator('article').count(),3);
    assert.equal(await page.textContent(row(0)+'.original'),'The door opens.');
    assert.match(await page.textContent('#info'),/2 秒估算/);
    assert.equal(await saved(),false);
    assert.equal((await calls()).length,0);
    await page.click('#paste');
    assert.equal(await page.inputValue('#transcriptText'),'');
    await page.click('#cancelPaste');
    console.log('PASS timestamped paste, invalid input, local-only preview, estimate, cancel');
    await load(14);
    assert.equal(await page.locator('article').count(),14);
    assert.equal(await saved(),false);
    assert.equal((await calls()).length,0);
    await page.click(row(0)+'.edit');
    await page.fill('textarea:visible','手工字幕文本很长以便测试长度筛选功能是否可以找到');
    await page.press('textarea:visible','Control+Enter');
    assert.equal(await page.isDisabled(row(0)+'.again'),true);
    await page.selectOption('#filter','long');
    assert.equal(await page.locator('article').count(),1);
    await page.fill('#search','手工字幕');
    assert.equal(await page.locator('article').count(),1);
    await page.fill('#search','nonsense');
    await page.click('#reset');
    assert.equal(await saved(),false);
    console.log('PASS preview, private by default, edit, lock, dual search and long-line screening');
    await page.evaluate(()=>globalThis.slow=true);
    await page.click('#start');
    await page.waitForFunction(()=>!!globalThis.resume);
    await page.click('#start');
    await page.evaluate(()=>resume());
    await page.waitForFunction(()=>document.querySelector('#start').textContent==='继续翻译');
    assert.equal(await page.textContent('#count'),'已译 11 / 14 条');
    assert.equal((await calls())[0].texts.includes('Line 1'),true,'manual edits do not leak to matching originals');
    assert.equal(await saved(),false);
    await page.click('#save');
    await page.waitForSelector('#restore:enabled');
    assert.equal(await saved(),true);
    await page.reload();
    await page.waitForSelector('#restore:enabled');
    assert.equal(await page.locator('article').count(),0);
    await page.click('#restore');
    await page.waitForSelector('#start:enabled');
    assert.equal((await calls()).length,0);
    assert.equal(await page.textContent('#count'),'已译 11 / 14 条');
    await page.selectOption('#filter','pending');
    assert.equal(await page.locator('article').count(),3);
    await page.click('#start');
    await page.waitForFunction(()=>document.querySelector('#start').textContent==='已完成');
    assert.deepEqual((await calls())[0].texts,['Line 12','Line 13','Line 14']);
    await page.click('#reset');
    assert.match(await page.textContent(row(0)+'.translation'),/手工字幕/);
    assert.equal(await page.isDisabled(row(0)+'.select'),true);
    console.log('PASS pause on batch boundary, save, explicit restore, continue only pending, preserve manual edits');
    await page.check(row(1)+'.select');
    await page.check(row(3)+'.select');
    await page.click('#redo');
    await page.waitForSelector('#start:disabled');
    await page.waitForFunction(()=>document.querySelector('#start').textContent==='已完成');
    const retranslated=(await calls())[1];
    assert.equal(retranslated.force,true);
    assert.deepEqual(retranslated.texts,['A & B < C','Line 4']);
    await page.click(row(0)+'.lock');
    await page.evaluate(()=>globalThis.fail=true);
    await page.click(row(0)+'.again');
    await page.waitForFunction(()=>document.querySelector('#info').textContent==='offline');
    assert.match(await page.textContent(row(0)+'.translation'),/手工字幕/);
    await page.evaluate(()=>globalThis.fail=false);
    await page.click(row(0)+'.again');
    await page.waitForFunction(()=>document.querySelector('.translation').textContent.startsWith('译4'));
    assert.equal((await calls())[3].force,true);
    assert.deepEqual((await calls())[3].texts,['Line 1']);
    console.log('PASS selected and single retranslation, unlock, failed requests preserve edits');
    const vtt=await download('vtt');
    assert(vtt.startsWith('WEBVTT\n\n00:00:00.010 --> 00:00:01.000\nLine 1\n译4'));
    assert.match(vtt,/A &amp; B &lt; C/);
    assert.equal((vtt.match(/ --> /g)||[]).length,14);
    assert(!(await download('vttTranslated')).includes('\nLine 1\n'));
    assert.match(await download('srt'),/00:00:13,010 --> 00:00:14,000/);
    await page.click('#clear');
    await page.waitForSelector('#clear',{state:'hidden'});
    assert.equal(await saved(),false);
    assert.equal(await page.locator('article').count(),14);
    if(process.env.YIDU_SHOTS)await page.screenshot({path:path.join(process.env.YIDU_SHOTS,'workbench.png')});
    await page.emulateMedia({colorScheme:'dark'});
    if(process.env.YIDU_SHOTS)await page.screenshot({path:path.join(process.env.YIDU_SHOTS,'workbench-dark.png')});
    await page.setViewportSize({width:360,height:760});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await load(56);
    await page.waitForSelector('#next:enabled');
    await page.click('#next');
    assert.equal(await page.locator('article').count(),6);
    await page.check('#selectPage');
    assert.match(await page.textContent('#redo'),/6/);
    assert.deepEqual(errors,[]);
    console.log('PASS VTT/SRT downloads, clear saved project, narrow layout and paginated selection');
  } finally { await context.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
