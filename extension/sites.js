import {siteOrigin,features,remembered,hosts,ordinaryTab} from './preferences.js';
export const scripts=['page.js','hover.js','layer-styles.js','transcript.js','preload.js','captions.js','client.js'];
const local=chrome.storage.local;
const contentId='yidu-opted-sites';
let changes=Promise.resolve();
const grants=origin=>({origins:[origin+'/*']});
function serial(action){
  const operation=changes.then(action);
  changes=operation.catch(()=>{});
  return operation;
}
export async function listSites(){
  const {sites={}}=await local.get('sites');
  return sites;
}
export const wide=()=>chrome.permissions.contains({origins:hosts});
export async function getSwitches(){
  const {switches={}}=await local.get('switches');
  return {hover:switches.hover===true,caption:switches.caption===true};
}
async function sync(sites,switches){
  switches??=await getSwitches();
  const current=await chrome.scripting.getRegisteredContentScripts({ids:[contentId]});
  const active=remembered.some(k=>switches[k])&&await wide();
  const matches=active?hosts:Object.keys(sites).map(x=>x+'/*');
  if(!matches.length){
    if(current.length)await chrome.scripting.unregisterContentScripts({ids:[contentId]});
    return;
  }
  const entries=[{id:contentId,matches,js:[...scripts,'auto.js'],runAt:'document_idle',
    persistAcrossSessions:true,allFrames:false}];
  if(current.length)await chrome.scripting.updateContentScripts(entries);
  else await chrome.scripting.registerContentScripts(entries);
}
export function repair(){
  return serial(async()=>{
    const sites=await listSites();
    for(const origin of Object.keys(sites)){
      if(origin!==siteOrigin(origin)||!await chrome.permissions.contains(grants(origin))) delete sites[origin];
    }
    await sync(sites);
    await local.set({sites});
  });
}
export function changeSite(origin,enabled){
  return serial(async()=>{
    if(!origin||origin!==siteOrigin(origin)||!Array.isArray(enabled))throw Error('仅支持标准 HTTPS 网站。');
    const previous=await listSites(),sites={...previous};
    const allowed=features.filter(id=>enabled.includes(id));
    if(allowed.length){
      if(!await chrome.permissions.contains(grants(origin)))throw Error('尚未授权此网站。');
      sites[origin]=allowed;
    }else delete sites[origin];
    try{
      await sync(sites);
      await local.set({sites});
    }catch{
      await sync(previous).catch(()=>{});
      if(!previous[origin]&&!await wide())await chrome.permissions.remove(grants(origin)).catch(()=>{});
      throw Error('保存网站规则失败，请重试。');
    }
    if(previous[origin]){
      const tabs=await chrome.tabs.query({url:origin+'/*'}).catch(()=>[]);
      await Promise.all(tabs.filter(t=>siteOrigin(t.url)===origin).map(t=>
        chrome.tabs.sendMessage(t.id,{scope:'yidu-tab',action:'cancelAuto',keep:allowed},{frameId:0}).catch(()=>{})));
    }
    if(!allowed.length && !await wide())await chrome.permissions.remove(grants(origin));
    return allowed;
  });
}

export async function allowedAuto(sender,fromPopup=false){
  if(!sender.tab||sender.frameId!==0||!ordinaryTab({url:sender.url,incognito:sender.tab.incognito}))return [];
  const origin=siteOrigin(sender.url);
  const sites=await listSites();
  if(origin && Object.hasOwn(sites,origin)){
    if(!await chrome.permissions.contains(grants(origin)))return [];
    return features.filter(id=>sites[origin].includes(id));
  }
  if(!fromPopup&&!await wide())return [];
  const flags=await getSwitches();
  return remembered.filter(id=>flags[id]);
}

// A per-site rule is an explicit override. A rule with both switches off
// remains an exception until the user removes it in the site panel.
export function rememberSwitch(tab,name,value){
  return serial(async()=>{
    if(!remembered.includes(name)||!ordinaryTab(tab))return;
    const origin=siteOrigin(tab.url);
    const sites=await listSites();
    if(origin&&Object.hasOwn(sites,origin)){
      sites[origin]=features.filter(k=>k===name?value:sites[origin].includes(k));
      await local.set({sites});
      return;
    }
    const switches=await getSwitches();
    switches[name]=!!value;
    await local.set({switches});
    await sync(sites,switches);
  });
}
