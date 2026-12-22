(()=>{
  async function begin(){
    if(document.visibilityState!=='visible')return;
    document.removeEventListener('visibilitychange',begin);
    try{
      const reply=await chrome.runtime.sendMessage({scope:'yidu',action:'auto'});
      if(reply?.value)globalThis.__yiduAuto?.(reply.value);
    }catch{}
  }
  if(document.visibilityState==='visible')begin();
  else document.addEventListener('visibilitychange',begin);
})();
