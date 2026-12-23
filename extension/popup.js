import {$,call,fillLanguages,count} from './common.js';
import {formatTime} from './export.js';
import {downloadRows,saveText} from './files.js';
import {features,siteOrigin,readerDefaults,videoDefaults,tones,hosts,remembered,ordinaryTab} from './preferences.js';
let selectedLayer='general',layers=globalThis.yiduLayers.normalize(),fullTrack=true,whole=false;
let siteOverride=false,canRemember=false,permission={flags:{},granted:false,asked:false};
let autoTranscript=false,youtube=false,origin='',rule=[],reader={...readerDefaults},video={...videoDefaults},currentPanel='';
let tab,ready=false,allowed=false,busy=false,state=null,mode='bilingual',error='';
const openSettings=()=>chrome.runtime.openOptionsPage();
for(const id of ['settings','connect','usage'])$(id).onclick=openSettings;
fillLanguages($('target'));
function display(next=state){
  state=next;
  if(currentPanel==='video')updateTracks();
  const p=state?.page,c=state?.caption;
  $('exportPage').disabled=!p?.done;
  const rememberedOn=remembered.some(id=>permission.flags[id]);
  $('rememberHint').hidden=!canRemember||!ready||(!siteOverride&&!rememberedOn&&permission.asked);
  $('memoryText').textContent=siteOverride?'此站单独记忆悬停与字幕开关':permission.granted?
    '悬停与字幕开关已记住 · 新网页自动恢复':rememberedOn?'打开插件时恢复上次开关':'悬停和字幕开关将自动记住';
  $('allowAuto').hidden=siteOverride||permission.granted||!rememberedOn;
  const message=error||state?.warning||(!ready?'先连接你的 DeepSeek API，保存后即可使用。':!allowed?'请在普通网页中使用。':'');
  const on=features.some(id=>state?.[id]?.enabled);
  $('note').hidden=!!message||on;
  $('restore').hidden=!on||!!message;
  $('notice').hidden=!message;
  $('message').textContent=message;
  $('retry').hidden=!state?.warning;
  for(const id of features){
    $(id).disabled=busy||!allowed;
    $(id).setAttribute('aria-checked',String(!!state?.[id]?.enabled));
  }
  for(const id of ['target','translation','bilingual'])$(id).disabled=busy;
  for(const id of ['translation','bilingual'])$(id).setAttribute('aria-pressed',String(mode===id));
  $('pstat').textContent=!p?.enabled?'按可见段落翻译':p.pending?'已译 '+p.done+' 段 · 待译 '+p.pending+' 段':
    p.done?'已译 '+p.done+' 段 · 随滚动继续':'等待可翻译的内容';
  $('cstat').textContent=!c?.enabled?'优先整轨预译 · 也可打开 CC 字幕':!c.found?'等待当前页面的视频':!c.active?
    '等待字幕，请打开 CC 或导入文件':c.source+' · 已译 '+c.done+' 条';
  if(c?.enabled && c.fullTrack && c.totalCues){
    $('cstat').textContent=(c.external?'文字稿':c.file?'本地字幕':'时间轴')+' · 已译 '+c.readyCues+' 条 / '+c.totalCues;
  }else if(c?.enabled&&c.active&&c.fullTrack&&!c.totalCues){
    $('cstat').textContent='实时字幕 · 已译 '+c.done+' 条';
  }
  $('load').disabled=busy||!allowed;
  $('captionActions').hidden=$('review').hidden=!c?.enabled;
  const tr=c?.transcript, task=c?.preload;
  const reading=['reading','opening'].includes(task?.stage);
  const partial=c?.external && tr?.coverage!=='likely';
  const startNow=c?.enabled&&c.fullTrack&&c.waitingForPlay;
  const canRead=youtube&&c?.enabled&&c.fullTrack&&!c.file&&c.trackIndex<0;
  $('openTranscript').hidden=!(startNow || canRead && (reading||partial||!c.totalCues));
  $('openTranscript').disabled=!!reading;
  $('openTranscript').textContent=reading?'正在预读…':startNow?'立即预译':partial?'补读文字稿':'预译整片';
  $('openTranscript').title=startNow?'保持暂停状态，立即开始预译已有时间轴，按 API 用量计费':'读取可用的文字稿并分批翻译，按 API 用量计费';
  const text=$('transcriptStatus');
  const timing=tr?.count && c?.external?
    '已读 '+formatTime(tr.start)+'–'+formatTime(tr.end)+(tr.duration?' / 全长 '+formatTime(tr.duration):'')+
    (tr.coverage==='partial'?' · 部分字幕':tr.coverage==='unknown'?' · 范围待确认':''):'';
  const info=canRead?(task?.message||timing||'实时 CC 等译文后双语同显。预译整片会按用量计费。'):'';
  text.textContent=info;
  text.hidden=!info;text.classList.toggle('error',task?.stage==='unavailable');
  if(c?.enabled&&c.totalCues&&c.fullTrack&&c.source?.includes('等待播放'))$('cstat').textContent='等待播放 · 已读取 '+c.totalCues+' 条';
  $('historyCount').textContent=($('openTranscript').hidden?'已记录 ':'')+(c?.historyCount||0)+' 条 ›';
  $('hstat').textContent=state?.hover?.enabled?'按住 Alt 悬停 · 已译 '+state.hover.done+' 段':'按住 Alt，指向要翻译的段落';
  $('clear').hidden=!c?.file;
  $('format').hidden=!!c?.file;
  $('fname').textContent=c?.file||'导入本地字幕';
  $('fname').title=c?.file||'选择 UTF-8 格式的 SRT 或 VTT，最大 2 MB';
}
async function change(action,params={}){
  if(busy)return;
  if(!ready && !['prefs','restore','appearance'].includes(action) && !state?.[action]?.enabled)return openSettings();
  busy=true;error='';display();
  try{
    state=await call(action,{tab,...params});
    if(remembered.includes(action)&&canRemember){
      permission=await call('memory');
      if(siteOverride)rule=(await call('listSites'))[origin]||[];
    }
  }
  catch(e){error=e.message;}
  finally{busy=false;display();}
}
function prefs(next){
  mode=next;
  return change('prefs',{mode,target:$('target').value});
}
$('target').onchange=()=>prefs(mode);
for(const id of ['translation','bilingual'])$(id).onclick=()=>prefs(id);
async function requestAutomatic(){
  try{
    await chrome.permissions.request({origins:hosts});
    permission.granted=await call('permissionResult');
    permission.asked=true;
  }catch{error='当前未启用跨网页授权。点击插件后仍会恢复开关。';}
  display();
}
$('allowAuto').onclick=requestAutomatic;
for(const id of features)$(id).onclick=()=>{
  if(!remembered.includes(id))return change(id);
  const desired=!state?.[id]?.enabled;
  // Make the page change independent of whether Chrome grants automatic access.
  const ask=desired&&ready&&canRemember&&!siteOverride&&!permission.granted&&!permission.asked;
  const updated=change(id,{desired});
  if(ask)requestAutomatic();
  return updated;
};
$('retry').onclick=()=>change('refresh');
$('openTranscript').onclick=async()=>{
  if(state?.caption?.waitingForPlay)return change('fullTrack',{desired:true});
  const msg=$('transcriptStatus');
  msg.hidden=false;msg.classList.remove('error');msg.textContent='正在查找视频说明中的文字稿…';
  $('openTranscript').disabled=true;
  try{
    const {message}=await call('openTranscript',{tab});
    msg.textContent=message;
    display(await call('status',{tab}));
  }catch(e){msg.textContent=e.message;msg.classList.add('error');}
  finally{$('openTranscript').disabled=false;}
};
$('clear').onclick=()=>change('clearFile');
$('load').onclick=()=>ready?$('file').click():openSettings();
$('file').onchange=async()=>{
  const file=$('file').files[0];if(!file)return;
  $('file').value='';
  if(!/\.(srt|vtt)$/i.test(file.name)||file.size>2097152){
    error='请选择不超过 2 MB 的 SRT 或 VTT 文件。';display();return;
  }
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    await change('loadFile',{text,name:file.name});
  }catch{error='文件无法读取，请将字幕另存为 UTF-8。';display();}
};
async function init(){
  const [current]=await chrome.tabs.query({active:true,currentWindow:true});
  tab=current?.id;
  origin=siteOrigin(current?.url);
  youtube=/^https:\/\/(www\.)?youtube\.com\/watch\?/.test(current?.url||'');
  canRemember=ordinaryTab(current);
  allowed=!!tab && /^https?:/.test(current.url||'') && !/^https?:\/\/(?:chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(current.url);
  if(tab)chrome.action.setBadgeText({tabId:tab,text:''}).catch(()=>{});
  const [saved,commands,sites,memory]=await Promise.all([call('read'),chrome.commands.getAll(),call('listSites'),call('memory')]);
  permission=memory;
  siteOverride=!!origin&&Object.hasOwn(sites,origin);
  const active=allowed?await call(canRemember&&saved.ready?'resume':'status',{tab}):null;
  ready=saved.ready;
  rule=sites[origin]||[];
  $('showSite').classList.toggle('saved',siteOverride);
  $('qTone').value=saved.config.tone;
  $('connect').classList.toggle('ready',ready);
  $('engine').textContent=ready?(saved.config.model==='deepseek-flash'?'DeepSeek Flash':saved.config.model):'连接 DeepSeek';
  function showDaily(day){
    const over=saved.config.limit>0 && day.tokens>=saved.config.limit;
    $('usage').textContent=over?'今日达到提醒值':day.calls?'今日 '+count(day.tokens)+' tokens':'设置与用量';
    $('usage').classList.toggle('error',over);
  }
  showDaily(saved.day);
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&changes.day?.newValue)showDaily(changes.day.newValue);
  });
  for(const cmd of commands) if($(cmd.name)&&cmd.shortcut)$(cmd.name).title=cmd.shortcut;
  const cfg=features.some(id=>active?.[id]?.enabled)?active.settings:saved.config;
  $('target').value=cfg.target;mode=cfg.mode;
  fullTrack=cfg.fullTrack!==false;
  autoTranscript=!!saved.config.autoTranscript;
  reader=cfg.reader||{...readerDefaults};video=cfg.video||{...videoDefaults};
  layers=globalThis.yiduLayers.normalize(video.layers);
  display(active);
  setInterval(async()=>{
    if(busy||!features.some(id=>state?.[id]?.enabled))return;
    const before=state;
    try{const result=await call('status',{tab});if(!busy && before===state)display(result);}catch{}
  },700);
}
init().catch(e=>{error=e.message;display();});
let rows=[];
const help='点击台词跳转。关闭字幕或切换视频会清空记录。';
function renderHistory(){
  const q=$('filter').value.trim().toLowerCase();
  const list=document.createDocumentFragment();
  const el=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node;};
  for(const row of (whole?rows:rows.slice().reverse())){
    if(q&&![row.original,row.translation].some(t=>t?.toLowerCase().includes(q)))continue;
    const button=document.createElement('button'),content=document.createElement('span');
    if(row.translation&&row.translation!==row.original)content.append(el('small',row.original));
    content.append(el('b',row.translation||row.original));
    button.append(el('time',formatTime(row.start)),content);
    button.onclick=async()=>{
      try{const r=await call('seek',{tab,seconds:row.start});$('hint').textContent='已跳至 '+formatTime(r.at);}
      catch(e){$('hint').textContent=e.message;}
    };
    list.append(button);
  }
  if(!list.childElementCount)list.append(el('p',q?'没有匹配的台词':'等待字幕出现，播放后可点刷新。'));
  $('lines').replaceChildren(list);
  $('download').disabled=!rows.length;
}
async function loadHistory(){
  $('home').hidden=true;$('history').hidden=false;
  $('rangeSelect').hidden=!state?.caption?.totalCues;
  if($('rangeSelect').hidden)whole=false;
  $('playedOnly').setAttribute('aria-pressed',String(!whole));$('allCues').setAttribute('aria-pressed',String(whole));
  $('hint').textContent=whole?'当前已载入的全部时间码，未翻译的条目保留原文。':help;
  try{rows=(await call(whole?'timeline':'history',{tab})).rows;}
  catch(e){rows=[];$('hint').textContent=e.message;}
  renderHistory();
}
$('reload').onclick=loadHistory;
$('review').onclick=$('playedOnly').onclick=()=>{whole=false;loadHistory();};
$('allCues').onclick=()=>{whole=true;loadHistory();};
$('filter').oninput=renderHistory;
$('back').onclick=()=>{$('history').hidden=true;$('home').hidden=false;};
$('download').onclick=async()=>{
  if(whole)await loadHistory();
  downloadRows(rows,$('fileType').value,whole?'字幕时间轴':'字幕回看');
};
function report(text='',failed=false){
  $('panelMsg').textContent=text;
  $('panelMsg').classList.toggle('error',failed);
}
function panel(name,title){
  currentPanel=name;
  $('home').hidden=true;$('history').hidden=true;$('panel').hidden=false;
  $('panelTitle').textContent=title;
  for(const n of ['quick','reader','site','video'])$(n+'Panel').hidden=n!==name;
  $('resetPanel').style.visibility=['reader','video'].includes(name)?'visible':'hidden';
  $('panel').scrollTop=0;report();
}
$('returnHome').onclick=()=>{$('panel').hidden=true;$('home').hidden=false;currentPanel='';};
$('restore').onclick=()=>change('restore');
$('showReader').onclick=()=>{
  panel('reader','网页样式');fillAppearance();
  $('exportPage').disabled=!state?.page?.done;
};
$('exportPage').onclick=async()=>{
  try{
    const {rows}=await call('paragraphs',{tab});
    if(!rows.length)throw Error('还没有译文。');
    saveText(rows.map(({original,translation})=>original+'\n'+translation).join('\n\n'),'双语阅读.txt');
    report('已导出 '+rows.length+' 段。');
  }catch(e){report(e.message,true);}
};
function fillAppearance(){
  $('readerScale').value=reader.scale*100;$('style').value=reader.style;$('scope').value=reader.scope;
  $('videoScale').value=video.scale*100;
  layers=globalThis.yiduLayers.normalize(video.layers);
  for(const k of ['color','background','bottom','offset'])$(k).value=video[k];
  $('swap').checked=layers.reverse;$('fullTrack').checked=fullTrack;
  $('autoTranscriptBox').hidden=!youtube;
  $('autoTranscript').checked=autoTranscript;$('autoTranscript').disabled=!fullTrack;
  fillLayer();
  preview();
}
function preview(){
  for(const [id,input] of Object.entries({readerOut:'readerScale',videoOut:'videoScale',bottomOut:'bottom',bgOut:'background'}))$(id).textContent=$(input).value+'%';
  $('offsetOut').textContent=(Number($('offset').value)>0?'+':'')+Number($('offset').value).toFixed(1)+' 秒';
  $('articlePreview').className='paperPreview '+$('style').value;
  $('articlePreview').querySelector('b').style.fontSize=$('readerScale').value+'%';
  const box=$('sample'),original=box.querySelector('span'),translation=box.querySelector('b');
  box.style.bottom=$('bottom').value+'%';
  const config=videoValues();
  globalThis.styleYiduCaptions({box,original,translation,first:original.textContent,second:translation.textContent,
    rect:$('frame').getBoundingClientRect(),options:config,size:15*config.scale,preview:true});
}
const properties=['size','lift','weight','ink','shadow','opacity','blur','spread','x','y'];
function videoValues(){
  return {color:$('color').value,scale:$('videoScale').value/100,bottom:+$('bottom').value,
    background:+$('background').value,offset:+$('offset').value,layers:globalThis.yiduLayers.normalize(layers)};
}
const {fonts,safeName}=globalThis.yiduLayers;
for(const [value,name] of Object.entries(fonts)){
  const option=new Option(name,value);
  if(value)option.style.fontFamily='"'+value+'",system-ui,sans-serif';
  $('font').add(option);
}
$('font').add(new Option('自定义本机字体…','custom'));
$('font').onchange=()=>{
  const custom=$('font').value==='custom';
  $('customFont').hidden=!custom;
  if(custom){$('family').value=layers[selectedLayer].font;$('family').focus();$('family').select();return;}
  layers[selectedLayer].font=$('font').value;preview();saveAppearance();
};
function editFont(final){
  const value=$('family').value.trim(),name=safeName(value);
  $('fontTip').textContent=value&&!name?'请输入字体名称，不能输入路径或网址。':'未安装的字体自动回退为系统字体。';
  $('fontTip').classList.toggle('error',!!value&&!name);
  if(value&&!name)return;
  layers[selectedLayer].font=name;
  preview();if(final)saveAppearance();else liveAppearance();
}
$('family').oninput=e=>{if(!e.isComposing)editFont(false);};
$('family').onchange=()=>editFont(true);
$('family').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('family').blur();};
function fillLayer(){
  if(selectedLayer==='general')return;
  const cfg=layers[selectedLayer];
  const custom=!Object.hasOwn(fonts,cfg.font);
  $('font').value=custom?'custom':cfg.font;
  $('customFont').hidden=!custom;
  $('family').value=custom?cfg.font:'';
  $('fontTip').textContent='未安装的字体自动回退为系统字体。';
  $('fontTip').classList.remove('error');
  for(const k of properties){
    $(k).value=cfg[k]||((k==='ink')?globalThis.yiduLayers.palette[$('color').value]:cfg[k]);
    if($(k+'Out'))$(k+'Out').textContent=cfg[k]+(['lift','opacity','size'].includes(k)?'%':k==='weight'?'':' px');
  }
}
function showLayer(name){
  selectedLayer=name;
  for(const n of ['original','translation','general'])$(n+'Tab').setAttribute('aria-pressed',String(n===name));
  $('generalSettings').hidden=name!=='general';$('layerSettings').hidden=name==='general';
  $('panel').scrollTop=0;fillLayer();preview();
}
for(const k of ['original','translation','general'])$(k+'Tab').onclick=()=>showLayer(k);
function editLayer(key){
  layers[selectedLayer][key]=['ink','shadow'].includes(key)?$(key).value:Number($(key).value);
  fillLayer();preview();
}
for(const k of properties){
  $(k).oninput=()=>{editLayer(k);liveAppearance();};
  $(k).onchange=()=>{editLayer(k);saveAppearance();};
}
const presets={
  noShadow:[0,0,0,0,0],hardShadow:[100,1,2,0,0],softShadow:[82,0,2,5,0],outline:[95,0,0,0,1.5]
};
for(const [key,[opacity,x,y,blur,spread]] of Object.entries(presets)){
  $(key).onclick=()=>{
    Object.assign(layers[selectedLayer],{opacity,x,y,blur,spread});fillLayer();preview();saveAppearance();
  };
}
$('swap').onchange=()=>{layers.reverse=$('swap').checked;preview();saveAppearance();};
$('fullTrack').onchange=async()=>{
  fullTrack=$('fullTrack').checked;
  await change('fullTrack',{desired:fullTrack});
  if(error){fullTrack=!fullTrack;$('fullTrack').checked=fullTrack;report(error,true);}
  $('autoTranscript').disabled=!fullTrack;
  updateTracks();
};
$('autoTranscript').onchange=async()=>{
  autoTranscript=$('autoTranscript').checked;
  await change('autoTranscript',{desired:autoTranscript});
  if(error){autoTranscript=!autoTranscript;$('autoTranscript').checked=autoTranscript;report(error,true);}
  else report(autoTranscript?'已记住。启用字幕后优先预读 YouTube 文字稿。':'已关闭自动预读。当前已读时间轴仍保留。');
};
let liveTimer;
function liveAppearance(){
  clearTimeout(liveTimer);
  liveTimer=setTimeout(saveAppearance,100);
}
let appearanceQueue=Promise.resolve();
function saveAppearance(){
  reader={style:$('style').value,scope:$('scope').value,scale:$('readerScale').value/100};
  clearTimeout(liveTimer);
  video=videoValues();
  const params={tab,reader,video};
  appearanceQueue=appearanceQueue.then(async()=>{
    try{
      const updated=await call('appearance',params);
      if(updated)display(updated);
    }catch(e){report(e.message,true);}
  });
}
for(const k of ['readerScale','scope','style','videoScale','color','bottom','background','offset']){
  $(k).oninput=()=>{if(k==='color')layers.translation.ink='';preview();liveAppearance();};
  $(k).onchange=()=>{if(k==='color')layers.translation.ink='';preview();saveAppearance();};
}
$('resetPanel').onclick=()=>{
  if(currentPanel==='reader')reader={...readerDefaults};
  if(currentPanel==='video'){
    if(selectedLayer==='general')video={...videoDefaults};
    else{
      layers[selectedLayer]=globalThis.yiduLayers.normalize()[selectedLayer];
      video.layers=layers;
    }
  }
  fillAppearance();saveAppearance();
};
function updateTracks(){
  const c=state?.caption;
  $('trackHelp').textContent=!fullTrack?'仅预翻播放位置附近的字幕，控制用量。':c?.totalCues?
    (c.external?c.transcript?.label||c.external:'可读时间轴')+' · 已就绪 '+c.readyCues+' / '+c.totalCues+' 条。'+(c.external?'只含网站已加载的文字稿。':'按整轨用量计费。'):
    '可读字幕将分批整轨翻译，按用量计费。实时 CC 请打开网站文字稿或导入 SRT / VTT。';
  const key=JSON.stringify([c?.enabled,c?.tracks,c?.trackIndex,c?.canOffset,c?.file]);
  if(key===$('track').dataset.key)return;
  $('track').dataset.key=key;
  $('track').replaceChildren(new Option(c?.file?'本地字幕文件':'自动识别','-1'));
  for(const track of c?.tracks||[])$('track').add(new Option(track.label,String(track.index)));
  $('track').value=String(c?.trackIndex??-1);
  $('track').disabled=!c?.enabled||!c?.tracks?.length;
  $('offset').disabled=!c?.canOffset;
  $('syncNote').textContent=c?.canOffset?'正数延迟、负数提前。校准仅用于当前页，导出使用原始时间轴。':'时间校准适用于可读字幕轨或本地字幕。开启视频字幕后可选择可用轨道。';
}
$('showVideo').onclick=()=>{panel('video','字幕设置');fillAppearance();showLayer('general');updateTracks();};
$('track').onchange=async()=>{
  await change('track',{index:Number($('track').value)});
  report(error,!!error);$('track').dataset.key='';updateTracks();
};
const auto={page:'autoPage',hover:'autoHover',caption:'autoCaption'};
function siteControls(){
  $('domain').textContent=origin?new URL(origin).hostname:'当前页面不支持自动翻译';
  for(const id of features){$(auto[id]).checked=rule.includes(id);$(auto[id]).disabled=!origin;}
  $('revoke').textContent=permission.granted?'移除网站规则，沿用全局开关':'移除本网站规则与授权';
  $('applyRule').disabled=!origin;$('revoke').hidden=!siteOverride;
  $('showSite').classList.toggle('saved',siteOverride);
}
$('showSite').onclick=()=>{panel('site','网站规则');siteControls();};
async function saveRule(remove){
  if(!origin)return;
  const enabled=remove?[]:features.filter(id=>$(auto[id]).checked);
  if(!remove&&!enabled.length)return report('请至少选择一个功能，或移除已有规则。',true);
  try{
    if(enabled.length&&!await chrome.permissions.request({origins:[origin+'/*']}))
      throw Error('未获授权，没有新增自动翻译规则。');
    rule=await call('site',{origin,enabled});siteOverride=!!rule.length;siteControls();display();
    report(enabled.length?'已保存，下次打开或刷新该网站时生效。':'已移除网站规则，刷新后沿用全局开关。');
  }catch(e){report(e.message,true);}
}
$('applyRule').onclick=()=>saveRule(false);$('revoke').onclick=()=>saveRule(true);
fillLanguages($('qTarget'));
for(const [id,label] of Object.entries(tones))$('qTone').add(new Option(label,id));
$('openQuick').onclick=()=>{
  panel('quick','快速翻译');$('qTarget').value=$('target').value;
  $('quickText').focus();
};
async function quick(force=false){
  if(!ready)return openSettings();
  const text=$('quickText').value.trim();
  if(!text)return report('请先输入文字。',true);
  if($('quickRun').disabled)return;
  const ids=['quickRun','qRetry','quickText','qTarget','qTone'];
  ids.forEach(id=>$(id).disabled=true);
  report('翻译中…');$('quickResult').hidden=true;
  try{
    const [value]=await call('quick',{target:$('qTarget').value,tone:$('qTone').value,text,force});
    $('quickAnswer').textContent=value;$('quickResult').hidden=false;
    if(currentPanel==='quick')report();
  }catch(e){if(currentPanel==='quick')report(e.message,true);}
  finally{ids.forEach(id=>$(id).disabled=false);}
}
$('quickRun').onclick=()=>quick();$('qRetry').onclick=()=>quick(true);
$('quickText').onkeydown=e=>{if(e.ctrlKey&&e.key==='Enter'){e.preventDefault();quick();}};
$('qCopy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('quickAnswer').textContent);report('已复制译文。');}
  catch{report('请选中译文手动复制。',true);}
};
