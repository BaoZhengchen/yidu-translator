'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await chromium.launch({channel:'chromium',headless:true,args:['--disable-background-networking','--disable-features=MediaRouter,CastMediaRouteProvider,DialMediaRouteProvider']});
  try{
    const p=await browser.newPage({offline:true,viewport:{width:1000,height:600}});
    p.setDefaultTimeout(4000);
    await p.setContent('<style>body{margin:0}video{display:block;width:1000px;height:600px;background:#314746}</style><video></video>');
    for(const file of ['layer-styles.js','captions.js'])await p.addScriptTag({path:path.resolve(__dirname,'../extension',file)});
    await p.evaluate(()=>{
      const originalAttach=Element.prototype.attachShadow;
      Element.prototype.attachShadow=function(options){
        const result=originalAttach.call(this,options);window.lastRoot=result;return result;
      };
      const prefs={target:'zh-CN',mode:'bilingual',fullTrack:true};
      window.requests=0;
      window.translator=createCaptionTranslator({
        settings:()=>prefs,changed(){},error(e){throw e;},
        async translate(texts){requests++;return texts.map(()=> '请等一下。');}
      });
      window.snapshot=()=>Array.from(lastRoot.firstElementChild.children).map(el=>{
        const css=getComputedStyle(el),box=el.getBoundingClientRect();
        return {font:parseFloat(css.fontSize),family:css.fontFamily,color:css.color,shadow:css.textShadow,weight:css.fontWeight,
          top:box.top,bottom:box.bottom,display:css.display};
      });
      translator.loadFile('1\n00:00:00,000 --> 00:00:08,000\nJust a moment.','preview.srt');
    });
    await p.waitForFunction(()=>lastRoot.textContent.includes('请等一下'));
    const [a,b]=await p.evaluate(()=>snapshot());
    assert(a.top<b.top&&a.font<b.font);
    const [r,t]=await p.evaluate(()=>{
      translator.setVideo({layers:{reverse:true,original:{font:'Georgia',size:115,ink:'#ffdddd',opacity:0},translation:{font:'Microsoft YaHei',size:90,weight:800,blur:0,x:2,y:0}}});
      return snapshot();
    });
    assert(r.family.startsWith('Georgia')||r.family.startsWith('"Georgia"'));
    assert(t.family.includes('Microsoft YaHei')&&!t.family.includes('Georgia'));
    assert.equal(await p.evaluate(()=>yiduLayers.safeName('url(https://invalid.test)')),'');
    assert(t.top<r.top&&r.font>t.font);
    assert.equal(r.color,'rgb(255, 221, 221)');assert.equal(r.shadow,'none');
    assert.equal(t.weight,'800');assert(t.shadow.endsWith(' 0px'));
    const [up,down]=await p.evaluate(()=>{
      translator.setVideo({layers:{reverse:false,original:{size:85,lift:45,shadow:'#001122',opacity:70,blur:8,spread:2},translation:{size:115,lift:-3,opacity:0}}});
      return snapshot();
    });
    assert(up.top<a.top-200&&down.top>b.top);
    assert(up.shadow.includes('0, 17, 34')&&up.shadow.includes('px,'));
    assert.equal(down.shadow,'none');
    assert(up.top>=0&&down.bottom<=600);
    const [off,on]=await p.evaluate(()=>{
      translator.setMode('translation');return snapshot();
    });
    assert.equal(off.display,'none');assert.equal(on.display,'block');
    assert.equal(await p.evaluate(()=>requests),1);
    await p.evaluate(()=>translator.stop());
    console.log('PASS separate sizes, glyph colors, reverse, lift, shadow color, blur, spread and zero opacity without extra API calls');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
