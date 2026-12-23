import {readerDefaults,readerOptions,videoDefaults,videoOptions,tones} from './preferences.js';
import {ordinaryTab,siteOrigin,remembered} from './preferences.js';
import {scripts,changeSite,repair,listSites,allowedAuto,rememberSwitch,getSwitches,wide} from './sites.js';
import {languages,model,validModel,buildEngine,request} from './engine.js';
const {local,session}=chrome.storage;
const secure=local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
const defaults={target:'zh-CN',mode:'bilingual',model,glossary:'',limit:0,reader:readerDefaults,video:videoDefaults,tone:'natural',fullTrack:true,autoTranscript:false};
const today=()=>new Date().toLocaleDateString('sv-SE');
const daily=()=>({date:today(),tokens:0,calls:0});
const engine=buildEngine(record,async(...args)=>{
  await writes;
  const {limit,day}=await local.get(['limit','day']);
  if(limit && day?.date===today() && day.tokens>=limit)
    throw Error('今日已达到用量提醒值，已暂停新请求。可在设置中调整。');
  return request(...args);
});
let writes=Promise.resolve();
function record(total,kind='other',info={}){
  writes=writes.then(async()=>{
    const {usage={calls:0,tokens:0},day,ledger={}}=await local.get(['usage','day','ledger']);
    const current=day?.date===today()?day:daily();
    const increment=x=>({ ...x,calls:x.calls+1,tokens:x.tokens+(Number(total)||0)});
    const next=increment(current);
    next.parts={...current.parts,[kind]:(current.parts?.[kind]||0)+(Number(total)||0)};
    next.input=(current.input||0)+(Number(info.prompt_tokens)||0);
    next.output=(current.output||0)+(Number(info.completion_tokens)||0);
    ledger[next.date]=next;
    for(const d of Object.keys(ledger).sort().slice(0,-30))delete ledger[d];
    await local.set({usage:increment(usage),day:next,ledger});
  }).catch(()=>{});
  return writes;
}
const toConfig=({target,mode,model,glossary,limit=0,reader,video,tone,fullTrack=true,autoTranscript=false})=>({
  target,mode,model,glossary,limit:Number(limit),fullTrack:fullTrack!==false,autoTranscript:autoTranscript===true,reader:readerOptions(reader),video:videoOptions(video),
  tone:Object.hasOwn(tones,tone)?tone:'natural'
});
const toPage=({target,mode,reader,video,fullTrack,autoTranscript})=>({target,mode,source:'auto',reader,video,fullTrack,autoTranscript});
async function read(){
  await secure;
  const [saved,temp]=await Promise.all([local.get({...defaults,key:'',day:daily(),usage:{calls:0,tokens:0}}),session.get('key')]);
  return {config:toConfig(saved),key:temp.key||saved.key,remember:!!saved.key,usage:saved.usage,day:saved.day.date===today()?saved.day:daily()};
}
function checkOptions(input){
  if(!Object.hasOwn(languages,input.target)||!['bilingual','translation'].includes(input.mode)) throw Error('请选择目标语言和显示方式。');
}
async function update(m,state){
  const cfg=toConfig({...state.config,...m.config});
  checkOptions(cfg);
  if(!Number.isSafeInteger(cfg.limit)||cfg.limit<0||cfg.limit>1000000000) throw Error('每日用量请填 0 至 10 亿之间的整数。');
  if(!validModel(cfg.model)) throw Error('请使用 DeepSeek 官方模型 ID，例如 deepseek-flash。');
  if(typeof cfg.glossary!=='string'||cfg.glossary.length>12000) throw Error('术语表请控制在 12000 字以内。');
  if(cfg.glossary.split('\n').some(l=>l.trim()&&!/^[^=]+=\s*\S/.test(l))) throw Error('请按每行“原文=译名”填写术语。');
  const key=m.key.trim()||state.key;
  if(!key || !/^sk-[A-Za-z0-9_-]{12,200}$/.test(key)) throw Error('请输入完整的 DeepSeek API 密钥。');
  const needsTest=!!m.key.trim()||cfg.model!==state.config.model||!state.key||!!m.test;
  const result=needsTest ? await request(['The camera follows the actor.'],'page',{...cfg,target:'zh-CN',glossary:'',usageKind:'test'},key,record):[];
  if(key!==state.key||cfg.model!==state.config.model||cfg.glossary!==state.config.glossary) engine.reset();
  await local.set({...cfg,key:m.remember?key:''});
  if(m.remember) await session.remove('key'); else await session.set({key});
  return result[0]||'';
}
const send=(id,body)=>chrome.tabs.sendMessage(id,{scope:'yidu-tab',...body},{frameId:0});
async function status(id){
  try{return await send(id,{action:'status'});}catch{return null;}
}
// A tab activation and a toolbar click can arrive in either order. A restore
// must not apply flags read before a manual toggle finished saving.
let transitions=Promise.resolve();
function transition(task){
  const next=transitions.then(task);
  transitions=next.catch(()=>{});
  return next;
}
const resume=(...args)=>transition(()=>resumeNow(...args));
const run=(...args)=>transition(()=>runNow(...args));
async function resumeNow(id,fromPopup=false){
  const tab=await chrome.tabs.get(id).catch(()=>null);
  if(!ordinaryTab(tab)||(!fromPopup&&(!tab.active||tab.status!=='complete')))return null;
  const allowed=await allowedAuto({url:tab.url,frameId:0,tab},fromPopup);
  const enabled=allowed.filter(x=>remembered.includes(x));
  if(!enabled.length)return status(id);
  const {key,config}=await read();
  if(!key)return status(id);
  const before=await status(id);
  if(!before){
    // Older tabs may have finished loading before the optional grant.
    try{await chrome.scripting.executeScript({target:{tabId:id},files:scripts});}catch{return null;}
  }
  const latest=await chrome.tabs.get(id).catch(()=>null);
  if(!latest || latest.url!==tab.url)return null;
  return send(id,{action:'resume',settings:toPage(config),enabled,fallback:fromPopup&&!await wide()}).catch(()=>null);
}
async function remember(id,name,on){
  const tab=await chrome.tabs.get(id).catch(()=>null);
  if(!ordinaryTab(tab))return;
  await rememberSwitch(tab,name,on);
  // Keep existing tabs from continuing to translate after a global opt-out.
  if(on)return;
  const sites=await listSites(),origin=siteOrigin(tab.url);
  const perSite=Object.hasOwn(sites,origin);
  const tabs=await chrome.tabs.query({});
  await Promise.all(tabs.filter(t=>{
    if(t.id===id||t.incognito)return false;
    const other=siteOrigin(t.url);
    return perSite?origin===other:!Object.hasOwn(sites,other);
  }).map(t=>send(t.id,{action:'forgetSwitch',name}).catch(()=>{})));
}
const restricted='请打开普通网页后再使用。Chrome 内部页和应用商店不支持翻译。';
async function runNow(id,action,extra={}){
  const {config,key}=await read();
  let before=await status(id);
  if(action==='restore'&&!before)return null;
  if(!key && !(before?.[action]?.enabled || ['clearFile','prefs','appearance','restore','fullTrack','autoTranscript'].includes(action))) {
    await chrome.runtime.openOptionsPage();
    throw Error('请先连接 DeepSeek。');
  }
  if(action==='prefs'){
    checkOptions(extra);
    Object.assign(config,{target:extra.target,mode:extra.mode});
    await local.set({target:config.target,mode:config.mode});
    if(!before) return null;
  }
  if(action==='fullTrack'||action==='autoTranscript'){
    config[action]=extra.desired===true;
    await local.set({[action]:config[action]});
    if(!before)return null;
  }
  if(action==='appearance'){
    const reader=readerOptions(extra.reader),video=videoOptions(extra.video);
    Object.assign(config,{reader,video});
    await local.set({reader,video:{...video,offset:0}});
    if(!before)return null;
  }
  if(!before){
    try{
      await chrome.scripting.executeScript({target:{tabId:id},files:scripts});
    }catch{throw Error(restricted);}
  }
  let response;
  try{
    response=await send(id,{action,settings:toPage(config),text:extra.text,name:extra.name,index:extra.index,desired:extra.desired});
  }catch{throw Error(restricted);}
  if(response?.failure) throw Error(response.failure);
  if(remembered.includes(action)&&response?.[action])await remember(id,action,response[action].enabled);
  return response;
}
async function dispatch(m,sender){
  if(sender.id!==chrome.runtime.id) throw Error('来源无效。');
  if(m.action==='auto'){
    const enabled=await allowedAuto(sender);
    if(!enabled.length)return null;
    const {config,key}=await read();
    return key?{enabled,settings:toPage(config)}:null;
  }
  if(m.action==='translate'){
    if(sender.tab?.id==null || sender.frameId!==0 || !/^https?:/.test(sender.url)) throw Error(restricted);
    if(m.autoFeature&&!(await allowedAuto(sender)).includes(m.autoFeature))return {revoked:true};
    const {config,key}=await read();
    config.target=m.target;
    if(m.kind==='timeline'){
      config.usageKind='caption';
      config.urgent=m.context?.urgent===true;
      config.before=String(m.context?.before||'').slice(-180);
      config.after=String(m.context?.after||'').slice(0,180);
    }
    return engine.translate(m.texts,m.kind,config,key);
  }
  // Never grant settings operations to a content script.
  if(!['popup.html','settings.html','workbench.html'].some(p=>sender.url===chrome.runtime.getURL(p))) throw Error('仅限扩展界面。');
  if(m.action==='status') return status(m.tab);
  if(m.action==='openTranscript'&&sender.url===chrome.runtime.getURL('popup.html')){
    const response=await send(m.tab,{action:'openTranscript'}).catch(()=>null);
    if(!response||response.failure)throw Error(response?.failure||'请重新打开字幕开关。');
    return response;
  }
  if(m.action==='resume'&&sender.url===chrome.runtime.getURL('popup.html'))return resume(m.tab,true);
  if(m.action==='memory'){
    const {askedForMemory=false}=await local.get('askedForMemory');
    return {flags:await getSwitches(),granted:await wide(),asked:askedForMemory};
  }
  if(m.action==='permissionResult'){
    await local.set({askedForMemory:true});
    await repair();
    return wide();
  }
  if(['history','seek','paragraphs','timeline'].includes(m.action)){
    const r=await send(m.tab,{action:m.action,seconds:m.seconds}).catch(()=>null);
    if(!r||r.failure) throw Error(r?.failure||'原页面已关闭或已刷新。');
    return r;
  }
  const state=await read();
  if(m.action==='read') return {config:state.config,ready:!!state.key,remember:state.remember,usage:state.usage,day:state.day};
  if(m.action==='fileBatch'&&sender.url===chrome.runtime.getURL('workbench.html')){
    if(!Object.hasOwn(languages,m.target)) throw Error('请选择目标语言。');
    return engine.translate(m.texts,'caption',{...state.config,usageKind:'file',target:m.target},state.key,m.force===true);
  }
  if(sender.url===chrome.runtime.getURL('workbench.html')) throw Error('请前往设置页。');
  if(m.action==='metrics'){
    const {ledger={}}=await local.get('ledger');
    return {ledger,cache:engine.size()};
  }
  if(m.action==='cacheClear'){engine.clear();return true;}
  if(m.action==='listSites')return listSites();
  if(m.action==='site')return changeSite(m.origin,m.enabled);
  if(m.action==='quick'){
    if(!Object.hasOwn(languages,m.target))throw Error('请选择目标语言。');
    const tone=Object.hasOwn(tones,m.tone)?m.tone:state.config.tone;
    return engine.translate([m.text],'selection',{...state.config,tone,target:m.target},state.key,m.force===true);
  }
  if(m.action==='save') return update(m,state);
  if(m.action==='forget'){
    engine.reset();
    await Promise.all([local.remove('key'),session.remove('key')]);
    return true;
  }
  if(['page','caption','hover','prefs','loadFile','clearFile','refresh','appearance','track','restore','fullTrack','autoTranscript'].includes(m.action)) return run(m.tab,m.action,m);
  throw Error('操作无效。');
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.scope!=='yidu') return;
  dispatch(message,sender).then(value=>respond({value})).catch(e=>respond({error:e.message}));
  return true;
});
const reconcile=()=>repair().catch(()=>{});
chrome.permissions.onRemoved.addListener(reconcile);
chrome.permissions.onAdded.addListener(reconcile);
chrome.tabs.onActivated.addListener(({tabId})=>resume(tabId).catch(()=>{}));
chrome.runtime.onStartup.addListener(reconcile);
chrome.runtime.onInstalled.addListener(async details=>{
  await reconcile();
  await chrome.contextMenus.removeAll();
  const documentUrlPatterns=['http://*/*','https://*/*'];
  chrome.contextMenus.create({id:'selection',title:'翻译选中文字',contexts:['selection'],documentUrlPatterns});
  chrome.contextMenus.create({id:'page',title:'翻译网页 / 还原',contexts:['page'],documentUrlPatterns});
  chrome.contextMenus.create({id:'caption',title:'开关字幕翻译',contexts:['video'],documentUrlPatterns});
  if(details.reason==='install') await chrome.runtime.openOptionsPage();
});
async function shortcut(id,action,extra){
  if(id==null)return;
  try{await run(id,action,extra);}
  catch{
    await chrome.action.setBadgeBackgroundColor({tabId:id,color:'#ac4829'}).catch(()=>{});
    await chrome.action.setBadgeText({tabId:id,text:'!'}).catch(()=>{});
  }
}
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if(info.editable && info.menuItemId==='selection')return;
  shortcut(tab?.id,info.menuItemId,{text:info.selectionText});
});
chrome.commands.onCommand.addListener((command,tab)=>shortcut(tab?.id,command));
