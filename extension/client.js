(()=>{
  'use strict';
  if(globalThis.__yidu)return;
  globalThis.__yidu=true;
  let config={mode:'bilingual',target:'zh-CN',source:'auto'}, box, timer;
  const warnings={};
  const api={
    settings:()=>config,changed(){},
    async translate(texts,kind,autoFeature,context){
      const reply=await chrome.runtime.sendMessage({scope:'yidu',action:'translate',texts,kind,target:config.target,autoFeature,context});
      if(reply?.value?.revoked && automatic.has(autoFeature)){
        automatic.delete(autoFeature);
        features[autoFeature].stop();syncTranscript();
        throw Error('自动翻译授权已撤销。');
      }
      if(!reply || reply.error)throw Error(reply?.error||'翻译服务已重启，请刷新页面。');
      return reply.value;
    }
  };
  function forModule(name){
    return {...api,isAutomatic:()=>automatic.has(name),
      translate:(texts,kind,context)=>api.translate(texts,kind,automatic.has(name)&&!fallback.has(name)?name:null,context),error(e){
      warnings[name]=e?.message||String(e);
      show(warnings[name],true);
    }};
  }
  const page=createPageTranslator(forModule('page')),caption=createCaptionTranslator(forModule('caption'));
  const hover=createHoverTranslator(forModule('hover'));
  const features={page,caption,hover};
  const automatic=new Set();
  const transcripts=createTranscriptReader({
    onTimeline(rows,label){
      const s=caption.status();
      if(!s.enabled||s.file||s.trackIndex>=0||!config.fullTrack||(s.canOffset&&!s.external))return;
      try{caption.attachTimeline(rows,label.split(' · ')[0]);}catch(e){warnings.caption=e.message;}
    },
    onClear(){if(caption.status().external)caption.clearTimeline();}
  });
  const preloader=createYiduPreload({caption,reader:transcripts,settings:()=>config});
  function syncTranscript(){
    const c=caption.status();
    if(c.enabled&&config.fullTrack&&!c.file&&c.trackIndex<0)transcripts.start();else transcripts.stop();
    preloader.update();
  }
  let manual=false,pausedByUser=false;
  const fallback=new Set();
  globalThis.__yiduAuto=({settings,enabled})=>{
    if(manual||pausedByUser)return;
    config=settings;
    for(const name of enabled){
      if(!Object.hasOwn(features,name))continue;
      automatic.add(name);
      features[name].start();
    }
    syncTranscript();
  };
  function snapshot(){
    return {page:page.status(),caption:{...caption.status(),transcript:transcripts.status(),preload:preloader.status()},hover:hover.status(),settings:config,
      warning:[...new Set(Object.values(warnings))].join(' ')};
  }
  function remove(){clearTimeout(timer);box?.remove();box=null;}
  function show(value,brief=false){
    remove();
    box=document.createElement('div');
    box.dataset.dsIgnore='1';
    box.setAttribute('translate','no');
    box.style.cssText='all:initial!important;position:fixed!important;right:20px!important;bottom:30px!important;z-index:2147483647!important;';
    const root=box.attachShadow({mode:'closed'});
    const style=document.createElement('style');
    style.textContent='section{background:#fcfcf9;color:#172c2b;font:15px/1.65 system-ui,sans-serif;padding:14px 18px 18px;width:min(340px,75vw);border:1px solid #ccd8d6;border-radius:16px;box-shadow:0 8px 40px #132e3230}header{color:#146752;font-size:13px;font-weight:650;display:flex;align-items:center;gap:10px;margin-bottom:6px}span{flex:1}button{cursor:pointer;color:#47615b;border:none;border-radius:6px;padding:4px 6px;background:transparent;font-size:13px}button:hover{background:#e2f0ea}article{max-height:50vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}';
    const pageDark=[document.body,document.documentElement].filter(Boolean).some(el=>{
      const rgb=getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
      return rgb && Number(rgb[3]??1)>.6 && .21*rgb[0]+.72*rgb[1]+.07*rgb[2]<115;
    });
    const dark='section{background:#192924;color:#e9f3ef;border-color:#425c54;box-shadow:0 8px 40px #0005}header{color:#84dfc1}button{color:#bad2c9}button:hover{background:#2c4740}';
    style.textContent+=pageDark?dark:'@media(prefers-color-scheme:dark){'+dark+'}';
    const section=document.createElement('section'),head=document.createElement('header');
    const label=document.createElement('span'),close=document.createElement('button'),body=document.createElement('article');
    label.textContent='双语译读';close.textContent='关闭';close.onclick=remove;body.textContent=value;
    head.append(label);
    if(!brief){
      const copy=document.createElement('button');
      copy.textContent='复制译文';
      copy.onclick=async()=>{
        try{await navigator.clipboard.writeText(body.textContent);copy.textContent='已复制';}
        catch{copy.textContent='请选中复制';}
      };
      head.append(copy);
    }
    head.append(close);section.append(head,body);root.append(style,section);
    document.documentElement.append(box);
    if(brief)timer=setTimeout(remove,5200);
    return body;
  }
  async function selection(text){
    if(!text?.trim())return;
    if(text.length>5000){show('请选取 5000 字以内的内容。',true);return;}
    const holder=show('翻译中…');
    try{
      const [value]=await api.translate([text],'selection');
      holder.textContent=value;
    }catch(e){holder.textContent=e.message;}
  }
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(m?.scope!=='yidu-tab'||sender.id!==chrome.runtime.id)return;
    try{
      if(m.action==='status'){reply(snapshot());return;}
      if(m.action==='openTranscript'){
        const status=caption.status();
        if(!status.enabled||!config.fullTrack||status.file)throw Error('请先启用视频字幕和整轨预译。');
        preloader.prepare(true).then(message=>reply({message})).catch(e=>reply({failure:e.message}));
        return true;
      }
      if(m.action==='timeline'){reply({rows:caption.timeline()});return;}
      if(m.action==='history'){reply({rows:caption.history()});return;}
      if(m.action==='paragraphs'){reply({rows:page.history()});return;}
      if(m.action==='seek'){reply({at:caption.seek(m.seconds)});return;}
      if(m.action==='resume'){
        if(!pausedByUser){
          if(!Object.values(features).some(f=>f.status().enabled))config=m.settings;
          else config={...config,autoTranscript:m.settings.autoTranscript};
          for(const name of m.enabled){
            if(!['hover','caption'].includes(name))continue;
            if(!features[name].status().enabled){
              automatic.add(name);
              if(m.fallback)fallback.add(name);else fallback.delete(name);
              features[name].start();
            }
          }
        }
        syncTranscript();reply(snapshot());return;
      }
      if(m.action==='forgetSwitch'){
        if(['hover','caption'].includes(m.name)){
          delete warnings[m.name];automatic.delete(m.name);fallback.delete(m.name);features[m.name].stop();
        }
        syncTranscript();reply(snapshot());return;
      }
      if(m.action==='cancelAuto'||m.action==='restore'){
        if(m.action==='restore'){pausedByUser=true;manual=true;remove();}
        for(const [name,feature] of Object.entries(features)){
          if(m.action==='cancelAuto'&&(!automatic.has(name)||m.keep.includes(name)))continue;
          delete warnings[name];automatic.delete(name);fallback.delete(name);feature.stop();
        }
        syncTranscript();reply(snapshot());return;
      }
      manual=true;
      const old=config;
      if(!Object.values(features).some(f=>f.status().enabled))config=m.settings;
      if(m.action==='prefs')config={...config,mode:m.settings.mode,target:m.settings.target};
      if(m.action==='caption')config={...config,autoTranscript:m.settings.autoTranscript,fullTrack:m.settings.fullTrack};
      if(Object.hasOwn(features,m.action)){
        delete warnings[m.action];
        automatic.delete(m.action);fallback.delete(m.action);
        const feature=features[m.action];
        const on=m.desired??!feature.status().enabled;
        if(on!==feature.status().enabled){
          if(on)feature.start();else feature.stop();
        }
      }else if(m.action==='autoTranscript'){
        config={...config,autoTranscript:m.desired===true};
      }else if(m.action==='fullTrack'){
        config={...config,fullTrack:m.desired===true};
        if(!config.fullTrack)caption.clearTimeline();
        caption.setFullTrack(config.fullTrack);
      }else if(m.action==='appearance'){
        config={...config,reader:m.settings.reader,video:m.settings.video};
        page.setReader(config.reader);
        caption.setVideo(config.video);
      }else if(m.action==='track'){caption.selectTrack(m.index);delete warnings.caption;}
      else if(m.action==='loadFile'){caption.loadFile(m.text,m.name);delete warnings.caption;}
      else if(m.action==='clearFile'){caption.clearFile();delete warnings.caption;}
      else if(m.action==='selection')selection(m.text);
      else if(m.action==='prefs'||m.action==='refresh'){
        if(config.target!==old.target || m.action==='refresh'){
          for(const [name,feature] of Object.entries(features)){
            if(config.target!==old.target || warnings[name]){
              delete warnings[name];
              feature.refresh();
            }
          }
        }else{
          page.setMode(config.mode);caption.setMode(config.mode);
        }
      }
      syncTranscript();reply(snapshot());
    }catch(e){reply({failure:e.message});}
  });
})();
