(() => {
  'use strict';
  const segment = 'transcript-segment-view-model,yt-transcript-segment-view-model,ytd-transcript-segment-renderer';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function videoId() {
    if (!['https://www.youtube.com','https://youtube.com'].includes(location.origin) || location.pathname !== '/watch') return '';
    return new URLSearchParams(location.search).get('v') || '';
  }

  // Touch only a rendered transcript's own scroll box, never the page,
  // the playlist, the comments column or the video controls.
  function transcriptScroller(panel) {
    const row = panel?.querySelector(segment);
    if (!row) return null;
    const boundary = panel.closest('ytd-engagement-panel-section-list-renderer') || panel;
    for (let p=row.parentElement; p && boundary.contains(p); p=p.parentElement) {
      if (p === document.scrollingElement || p.contains(document.querySelector('video'))) return null;
      if (p.clientHeight>40 && p.scrollHeight>p.clientHeight+8 && /^(auto|scroll|overlay)$/.test(getComputedStyle(p).overflowY)) return p;
    }
    return null;
  }

  globalThis.createYiduPreload = ({caption, reader, settings}) => {
    let current='', attempted='', watch=0, session=null, automatic=false, stage='', message='';
    const status=()=>({stage,message});
    const allowed=()=>{
      const c=caption.status();
      return !!(c.enabled && settings().fullTrack && !c.file && c.trackIndex<0 &&
        (!c.canOffset || c.external) && videoId());
    };
    function cancel() {
      const task=session;
      session=null;
      if (task) task.abort();
      stage=message='';
    }
    function setPhase(next,text=''){stage=next;message=text;}

    async function collect(task,id) {
      const active=()=>!task.signal.aborted && session===task && !document.hidden && id===videoId() && allowed();
      const panel=reader.getPanel();
      const scroller=transcriptScroller(panel);
      if(!scroller || reader.status().coverage==='likely' || !active())return;
      // A virtual list keeps only its immediate neighbourhood in the DOM.
      // Walk it with overlap; a static list does not need repeated scans.
      const saved=scroller.scrollTop;
      let touched=false;
      const interrupt=()=>{touched=true;};
      const events=['wheel','pointerdown','touchstart','keydown'];
      for(const name of events)scroller.addEventListener(name,interrupt,{capture:true,passive:true});
      try{
        let pos=0, stalled=0, seen=reader.status().count;
        for(let step=0;step<180 && active() && !touched && scroller.isConnected;step++){
          const last=Math.max(0,scroller.scrollHeight-scroller.clientHeight);
          const requested=Math.min(last,pos);
          scroller.scrollTo({top:requested,behavior:'instant'});
          await wait(130);
          if(!active()||touched||!scroller.isConnected)break;
          reader.refresh();
          const info=reader.status();
          if(info.coverage==='likely')break;
          stalled=info.count>seen?0:stalled+1;
          seen=info.count;
          if(requested>=last-1){
            await wait(240);
            if(!active()||touched)break;
            reader.refresh();
            if(scroller.scrollHeight-scroller.clientHeight<=last+1)break;
          }
          if(stalled>=5 && step>=5)break;
          pos=requested+Math.floor(scroller.clientHeight*.82);
        }
      }finally{
        for(const name of events)scroller.removeEventListener(name,interrupt,true);
        if(!touched && id===videoId() && scroller.isConnected)scroller.scrollTo({top:saved,behavior:'instant'});
        if(touched && session===task)setPhase('partial','已停止翻动列表，继续预译已读取的字幕。');
      }
    }
    async function prepare(manual=true) {
      const id=videoId();
      if(!allowed()||document.hidden||!id)throw Error('请在当前 YouTube 播放页开启视频字幕与整轨预译。');
      if(session)return '正在读取这个视频的文字稿。';
      const task=new AbortController();
      session=task;automatic=!manual;current=attempted=id;
      const valid=()=>session===task&&!task.signal.aborted&&id===videoId()&&allowed()&&!document.hidden;
      setPhase('opening','正在打开视频文字稿…');
      try{
        await globalThis.openYiduTranscript(task.signal);
        if(!valid())return '';
        if(manual)caption.setFullTrack(true);
        setPhase('reading','正在读取带时间码的字幕…');
        for(let i=0;i<18&&valid();i++){
          reader.refresh();
          if(reader.status().count)break;
          await wait(160);
        }
        if(!valid())return '';
        if(!reader.status().count)throw Error('暂时没有可读取的文字稿，可继续使用实时 CC 或导入字幕。');
        await collect(task,id);
        if(!valid())return '';
        if(stage==='reading')setPhase('ready');
        return message||'已按时间码开始预译。';
      }catch(error){
        if(!valid())return '';
        setPhase('unavailable',error.message);
        if(manual)throw error;
        return '';
      }finally{
        if(session===task){
          if(stage==='reading'||stage==='opening')setPhase('idle');
          session=null;
        }
      }
    }
    function check() {
      const id=videoId();
      if(id!==current){cancel();current=id;attempted='';}
      if(!id || !allowed() || document.hidden || !settings().autoTranscript || attempted===id)return;
      const player=document.querySelector('ytd-watch-flexy:not([hidden])');
      const video=player?.querySelector('video');
      if(!video || !caption.status().found || !video.getClientRects().length ||
          (player.getAttribute('video-id')||id)!==id || player.querySelector('.ad-showing'))return;
      if(!player.querySelector('ytd-watch-metadata, ytd-video-secondary-info-renderer')&&!reader.status().count)return;
      prepare(false).catch(()=>{});
    }
    function update() {
      const c=caption.status();
      if(!c.enabled||!settings().fullTrack||c.file||c.trackIndex>=0){
        clearInterval(watch);watch=0;current=attempted='';cancel();return;
      }
      if(!settings().autoTranscript){
        if(session&&automatic)cancel();
        clearInterval(watch);watch=0;attempted='';return;
      }
      if(!watch&&['https://www.youtube.com','https://youtube.com'].includes(location.origin))watch=setInterval(check,900);
      check();
    }
    return {status,prepare,update,cancel};
  };
})();
