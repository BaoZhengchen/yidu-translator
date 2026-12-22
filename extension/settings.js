import {tones} from './preferences.js';
import {languages,validModel} from './engine.js';
import {saveText} from './files.js';
import {$,call,count,fillLanguages} from './common.js';
fillLanguages($('target'));
for(const [id,title] of Object.entries(tones))$('tone').add(new Option(title,id));
const configKeys=['target','mode','model','glossary','limit','tone'];
let saved;
function updateLabel(){
  const test=!saved?.ready||$('key').value.trim()||$('model').value.trim()!==saved.config.model;
  $('saveLabel').textContent=test?'测试连接并保存':'保存设置';
  return test;
}
$('key').oninput=$('model').oninput=updateLabel;
function notify(message,error=false){
  $('feedback').classList.toggle('error',error);
  $('feedback').textContent=message;
}
function explain(){
  $('risk').textContent=$('remember').checked?'密钥存入此 Chrome 配置的本地存储，未加密，不随账户同步。':'仅保留在浏览器会话内，重启 Chrome 后需重新输入。';
}
$('remember').onchange=explain;
async function sync(first=false){
  const state=await call('read');
  saved=state;
  if(first)for(const k of configKeys)$(k).value=state.config[k];
  $('state').classList.toggle('ready',state.ready);
  $('connection').textContent=state.ready?(state.remember?'已在本机保存':'本次会话已连接'):'尚未连接';
  $('forget').hidden=!state.ready;
  $('key').placeholder=state.ready?'已配置，留空继续使用原密钥':'输入以 sk- 开头的密钥';
  if(first)$('remember').checked=state.remember;
  $('stats').textContent=count(state.usage.calls)+' 次成功请求 · '+count(state.usage.tokens)+' tokens';
  $('today').textContent='今日 '+count(state.day.tokens)+' tokens';
  updateLabel();
  explain();
}
$('form').onsubmit=async e=>{
  e.preventDefault();
  $('save').disabled=$('forget').disabled=true;
  notify(updateLabel()?'正在翻译示例句…':'正在保存…');
  try{
    const config=Object.fromEntries(configKeys.map(k=>[k,$(k).value.trim()]));
    const sample=await call('save',{config,key:$('key').value,remember:$('remember').checked});
    $('key').value='';
    await sync(true);
    notify(sample?'已连接并保存。示例译文「'+sample+'」':'设置已保存。');
  }catch(e){notify(e.message,true);}
  finally{$('save').disabled=$('forget').disabled=false;}
};
$('forget').onclick=async()=>{
  if(!confirm('要移除此扩展保存的密钥吗？已发出的请求可能继续计费。'))return;
  await call('forget');$('key').value='';
  await sync(true);notify('密钥已移除。');
};
for(const cmd of await chrome.commands.getAll()){
  if($(cmd.name))$(cmd.name).textContent=cmd.shortcut?.split('+').join(' + ')||'未设置';
}
sync(true).catch(e=>notify(e.message,true));
const buttons=document.querySelectorAll('nav button');
const dayLabel=date=>date.toLocaleDateString('sv-SE');
function node(type,text){const el=document.createElement(type);el.textContent=text;return el;}
let recent=[];
async function metrics(){
  const [{day,config},{ledger}]=await Promise.all([call('read'),call('metrics')]);
  recent=Object.values(ledger).sort((a,b)=>a.date.localeCompare(b.date));
  $('dayTokens').textContent=count(day.tokens);
  $('dayCalls').textContent=count(day.calls);
  $('allowance').textContent=config.limit?'每日提醒 '+count(config.limit)+' tokens':'不限量';
  const series=Array.from({length:7},(_,i)=>{
    const day=new Date();day.setDate(day.getDate()+i-6);
    const date=dayLabel(day);
    return {date,value:ledger[date]?.tokens||0};
  });
  $('weekTokens').textContent=count(series.reduce((total,d)=>total+d.value,0));
  const largest=Math.max(1,...series.map(d=>d.value));
  $('chart').replaceChildren();
  for(const {date,value} of series){
    const item=node('div',''),bar=node('i','');
    bar.style.height=90*value/largest+'px';item.title=date+' · '+count(value)+' tokens';
    item.append(node('span',Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1}).format(value)),bar,node('span',date.slice(5).replace('-','/')));
    $('chart').append(item);
  }
  $('parts').replaceChildren();
  for(const [code,title] of Object.entries({page:'网页翻译',caption:'视频字幕',file:'字幕工作台',selection:'选段与快速翻译',test:'连接测试'})){
    const row=node('div',''),bar=node('progress',''),value=day.parts?.[code]||0;
    row.className='row between';bar.max=day.tokens||1;bar.value=value;bar.setAttribute('aria-label',title);
    row.append(node('span',title),bar,node('b',count(value)));$('parts').append(row);
  }
  $('io').textContent='今日输入 '+count(day.input)+' · 输出 '+count(day.output)+' tokens';
  $('report').disabled=!recent.length;
}
$('report').onclick=()=>{
  const rows=recent.map(d=>[d.date,d.calls,d.tokens,d.input,d.output,...['page','caption','file','selection','test'].map(k=>d.parts?.[k]||0)].join(','));
  saveText(['日期,成功请求,总用量,输入,输出,网页,视频,文件,选段和快速翻译,测试',...rows].join('\n'),'双语译读-用量.csv');
};
$('refreshUsage').onclick=metrics;
function dataMessage(text,error=false){
  $('dataMsg').textContent=text;$('dataMsg').classList.toggle('error',error);
}
async function data(){
  const [sites,{cache}]=await Promise.all([call('listSites'),call('metrics')]);
  $('cache').textContent='后台内存中有 '+count(cache)+' 条译文';
  $('sites').replaceChildren();
  for(const [origin,enabled] of Object.entries(sites)){
    const row=node('div',''),title=node('div',new URL(origin).hostname),remove=node('button','移除');
    row.className='row between siteRow';
    title.append(node('span',enabled.map(id=>({page:'网页',hover:'悬停',caption:'字幕'})[id]).join('、')||'本网站不自动翻译'));
    remove.onclick=async()=>{
      try{await call('site',{origin,enabled:[]});await data();dataMessage('已移除该网站规则，刷新后沿用全局开关。');}
      catch(e){dataMessage(e.message,true);}
    };
    row.append(title,remove);$('sites').append(row);
  }
  if(!$('sites').childElementCount)$('sites').append(node('p','当前没有自动翻译的网站。'));
}
$('clearCache').onclick=async()=>{await call('cacheClear');await data();dataMessage('后台缓存已清空。');};
async function selectView(view){
  for(const b of buttons){
    const active=b.dataset.view===view;
    b.setAttribute('aria-pressed',String(active));$(b.dataset.view).hidden=!active;
  }
  if(view==='insights')await metrics();
  if(view==='privacy')await data();
}
for(const b of buttons)b.onclick=()=>selectView(b.dataset.view);
$('backup').onclick=async()=>{
  const {config}=await call('read');
  const values=Object.fromEntries(configKeys.map(k=>[k,config[k]]));
  saveText(JSON.stringify({format:'yidu-3',values},null,2),'双语译读-设置.json');
};
$('restoreBackup').onclick=()=>$('importFile').click();
$('importFile').onchange=async()=>{
  const file=$('importFile').files[0];$('importFile').value='';if(!file)return;
  try{
    if(file.size>100000)throw Error('设置文件过大。');
    const {format,values:v}=JSON.parse(await file.text());
    if(format!=='yidu-3'||!v||!Object.hasOwn(languages,v.target)||!Object.hasOwn(tones,v.tone)||
       !['translation','bilingual'].includes(v.mode)||!validModel(v.model)||typeof v.glossary!=='string'||
       v.glossary.length>12000||!Number.isSafeInteger(v.limit)||v.limit<0||v.limit>1e9)
      throw Error('设置文件内容不完整或格式不兼容。');
    for(const k of configKeys)$(k).value=v[k];
    await selectView('form');$('advanced').open=true;updateLabel();
    notify('已填入备份。请核对模型和术语，点击保存后生效。');
  }catch(e){dataMessage(e instanceof SyntaxError?'请选择双语译读导出的设置 JSON。':e.message,true);}
};
function addTerms(input){
  const lines=$('glossary').value.split(/\r?\n/).filter(x=>x.trim());
  const names=new Set(lines.map(line=>line.split('=')[0].trim().toLowerCase()));
  let added=0;
  for(const raw of input.split(/\r?\n/)){
    const m=/^([^=\t]+)[=\t](.+)$/.exec(raw.trim());
    if(!m||!m[1].trim()||!m[2].trim())continue;
    const id=m[1].trim().toLowerCase();
    if(names.has(id))continue;
    names.add(id);lines.push(m[1].trim()+'='+m[2].trim());added++;
  }
  const result=lines.join('\n');
  if(result.length>12000)return notify('合并后超过 12,000 字，未修改。',true);
  $('glossary').value=result;
  notify(added?'已加入 '+added+' 个术语，保存后生效。':'没有新的有效术语。');
}
$('film').onclick=()=>addTerms('blocking=场面调度\nover-the-shoulder shot=过肩镜头\nreverse shot=反打镜头\nestablishing shot=定场镜头\nrack focus=转移焦点\nshot list=镜头清单');
$('loadTerms').onclick=()=>$('termsFile').click();
$('termsFile').onchange=async()=>{
  const file=$('termsFile').files[0];$('termsFile').value='';if(!file)return;
  if(file.size>100000)return notify('请导入小于 100 KB 的术语表。',true);
  try{addTerms(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));}
  catch{notify('请将术语文件保存为 UTF-8。',true);}
};
$('saveTerms').onclick=()=>{
  if(!$('glossary').value.trim())return notify('还没有可导出的词条。',true);
  saveText($('glossary').value,'双语译读-术语表.txt');
};
