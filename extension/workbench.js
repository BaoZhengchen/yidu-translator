import {$,fillLanguages,call,count} from './common.js';
import {downloadRows} from './files.js';
import {formatTime} from './export.js';
import {parseProject,parseTranscript,saveProject,readProject,clearProject,matches,longLine,downloadVtt} from './project.js';

const pageSize=50, selected=new Set();
let rows=[],name='',page=0,visible=[],running=false,pausing=false,reading=false,editing=false;
let language='zh-CN',changed=false,checkpoint=null,broken=false;
fillLanguages($('target'));
$('target').value='';
$('settings').onclick=()=>chrome.runtime.openOptionsPage();
function message(text,failed=false) {
  $('info').classList.toggle('error',failed);
  $('info').textContent=text;
}
const notice='点击翻译或重译后才会将字幕分批发送到 DeepSeek，按 API 用量计费。';
const busy=()=>reading||running||editing;
const canReplace=()=>!changed||confirm('当前改动尚未保存到本机。要放弃改动并替换当前字幕吗？');
window.addEventListener('beforeunload',e=>{
  if(changed||running||editing) { e.preventDefault();e.returnValue=true; }
});

function summarize(item) {
  broken=false;
  checkpoint=item?.updated||null;
  if(!item) { $('saved').textContent='未保存';return; }
  const when=new Date(item.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  $('saved').textContent=item.name+' · '+when+' · 已译 '+count(item.rows.filter(r=>r.translation).length)+' / '+count(item.rows.length);
}
function selectionState() {
  const available=visible.filter(i=>!rows[i].locked);
  const n=available.filter(i=>selected.has(i)).length;
  $('selectPage').disabled=busy()||!available.length;
  $('selectPage').indeterminate=n>0&&n<available.length;
  $('selectPage').checked=n>0&&n===available.length;
  $('redo').disabled=busy()||!selected.size;
  $('redo').textContent=selected.size?'重译所选 ('+count(selected.size)+')':'重译所选';
  $('deselect').hidden=!selected.size;
  $('deselect').disabled=busy();
}
function controls(done) {
  const complete=rows.length>0 && done===rows.length;
  for(const id of ['pick','paste','demo','target','save','restore','search','filter','clear','prev','next']) $(id).disabled=busy();
  $('save').disabled ||= !rows.length;
  $('restore').disabled ||= !checkpoint;
  $('clear').hidden=!checkpoint&&!broken;
  $('start').disabled=reading||editing||!rows.length||(complete&&!running)||pausing;
  $('start').textContent=pausing?'正在完成本批…':running?'暂停翻译':complete?'已完成':done?'继续翻译':'开始翻译';
  $('download').disabled=editing||reading||!done;
  $('download').textContent=complete||!done?'导出字幕':'导出当前进度';
  $('count').textContent=rows.length?'已译 '+count(done)+' / '+count(rows.length)+' 条':'未选择文件';
  $('bar').max=rows.length||1;$('bar').value=done;
  $('empty').hidden=!!rows.length;
  $('tools').hidden=!rows.length;
}

function draw(reset=false) {
  const query=$('search').value.trim().toLowerCase(),filter=$('filter').value;
  let done=0,locked=0;
  const found=[];
  for(const [i,r] of rows.entries()) {
    if(r.translation)done++;
    if(r.locked)locked++;
    if(matches(r,filter,query))found.push(i);
  }
  controls(done);
  const pages=Math.ceil(found.length/pageSize);
  page=Math.min(Math.max(0,pages-1),page);
  visible=found.slice(page*pageSize,(page+1)*pageSize);
  $('pages').hidden=pages<=1;
  $('prev').disabled ||= page===0;
  $('next').disabled ||= page>=pages-1;
  $('index').textContent=(page+1)+' / '+pages;
  $('result').textContent='匹配 '+count(found.length)+' 条 · 全片锁定 '+count(locked)+' 条';
  $('help').textContent=filter==='long'?'筛选单行超过约 20 个汉字或 40 个英文字符的译文。可手动换行。':
    '手动修改后自动锁定。重译跳过锁定项，继续翻译只补空白。';
  $('none').hidden=!rows.length||!!visible.length;
  $('rows').hidden=!visible.length;
  selectionState();
  const fragment=document.createDocumentFragment();
  for(const i of visible) {
    const row=rows[i],article=$('line').content.firstElementChild.cloneNode(true);
    const el=selector=>article.querySelector(selector);
    article.dataset.index=i;
    const check=el('.select');
    check.checked=selected.has(i);
    check.disabled=busy()||row.locked;
    check.setAttribute('aria-label','选择第 '+(i+1)+' 条');
    el('small').textContent='#'+(i+1);
    el('time').textContent=formatTime(row.start);
    el('time').title=row.start.toFixed(3)+' – '+row.end.toFixed(3)+' 秒';
    el('.original').textContent=row.original;
    el('.translation').textContent=row.translation||'待翻译';
    el('.translation').classList.toggle('muted',!row.translation);
    el('.long').hidden=!longLine(row.translation);
    const lock=el('.lock');
    lock.hidden=!row.translation;
    lock.textContent=row.locked?'已锁定':'锁定';
    lock.title=row.locked?'点击解锁，解锁后可重译':'锁定后跳过重译';
    lock.setAttribute('aria-pressed',String(row.locked));
    for(const button of article.querySelectorAll('.actions button')) button.disabled=busy();
    el('.again').disabled ||= row.locked;
    el('.again').title=row.locked?'请先解锁':'重新请求翻译这一条，替换当前译文';
    el('.edit').textContent=row.translation?'修改':'填写';
    check.onchange=()=>{ if(check.checked)selected.add(i);else selected.delete(i);selectionState(); };
    el('.again').onclick=()=>translate([i],true);
    el('.lock').onclick=()=>{
      if(busy())return;
      row.locked=!row.locked;selected.delete(i);changed=true;draw();
    };
    el('.edit').onclick=()=>edit(i);
    fragment.append(article);
  }
  $('rows').replaceChildren(fragment);
  if(reset)$('rows').scrollTop=0;
}

function edit(i) {
  if(busy())return;
  editing=true;
  draw();
  const row=rows[i],article=$('rows').querySelector('[data-index="'+i+'"]');
  const el=selector=>article.querySelector(selector);
  el('.translation').hidden=true;
  el('.editor').hidden=false;
  const input=el('textarea');
  input.value=row.translation;
  input.setAttribute('aria-label','编辑第 '+(i+1)+' 条译文');
  input.oninput=()=>el('.apply').textContent=input.value.trim()?'保存并锁定':'恢复待译';
  input.oninput();
  el('.apply').onclick=()=>{
    row.translation=input.value.trim();row.locked=!!row.translation;
    selected.delete(i);changed=true;editing=false;draw();
    message(row.locked?'已修改并锁定。点击「已锁定」可解锁，关闭前请保存进度。':'已清空本条译文，可继续翻译。');
  };
  el('.cancel').onclick=()=>{editing=false;draw();};
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Escape')el('.cancel').click();
    if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)) { e.preventDefault();el('.apply').click(); }
  };
  input.focus();
  input.select();
}
function newFilter() {
  page=0;selected.clear();draw(true);
}
$('filter').onchange=newFilter;
$('search').oninput=newFilter;
$('reset').onclick=()=>{ $('filter').value='all';$('search').value='';newFilter(); };
$('deselect').onclick=()=>{selected.clear();draw();};
$('selectPage').onchange=()=>{
  for(const i of visible)if(!rows[i].locked) {
    if($('selectPage').checked)selected.add(i);else selected.delete(i);
  }
  draw();
};
$('prev').onclick=()=>{page--;draw(true);};
$('next').onclick=()=>{page++;draw(true);};
function openRows(data) {
  rows=data.rows;name=data.name;
  language=data.target;$('target').value=language;
  $('filename').textContent=name;
  $('meta').textContent=count(rows.length)+' 条 · '+count(rows.reduce((n,r)=>n+r.original.length,0))+' 字符 · 点击更换';
  changed=false;
  $('filter').value='all';$('search').value='';newFilter();message(notice);
}
$('pick').onclick=()=>$('file').click();
$('paste').onclick=()=>$('transcript').showModal();
$('cancelPaste').onclick=()=>$('transcript').close();
$('transcript').onclose=()=>{
  $('transcriptText').value='';$('pasteError').textContent='';
};
$('previewPaste').onclick=()=>{
  if(busy())return;
  try {
    const parsed=parseTranscript($('transcriptText').value);
    if(!canReplace())return;
    openRows({name:'文字稿（末条时长估算）',target:language,rows:parsed});
    $('transcript').close();
    message('已在本机导入 '+count(parsed.length)+' 条。末条时长按 2 秒估算。点击翻译后才会发送文字。');
  } catch(e) { $('pasteError').textContent=e.message; }
};
$('file').onchange=()=>{const file=$('file').files[0];$('file').value='';if(file)load(file);};
for(const event of ['dragover','drop'])window.addEventListener(event,e=>e.preventDefault());
$('pick').ondragover=()=>$('pick').classList.add('over');
$('pick').ondragleave=()=>$('pick').classList.remove('over');
$('pick').ondrop=e=>{
  $('pick').classList.remove('over');
  const file=e.dataTransfer.files[0];if(file)load(file);
};
$('demo').onclick=()=>openRows({name:'片场示例.srt',target:language,rows:[
  {start:1,end:4,original:'We start on the empty street.',translation:'开场是条空街。',locked:false},
  {start:4.1,end:7,original:'The camera follows the actor.',translation:'镜头跟着演员移动。',locked:false},
  {start:8,end:11,original:'Hold for a beat before the cut.',translation:'切镜前稍停一拍。',locked:false}
]});
async function load(file) {
  if(busy())return;
  if(!/\.(srt|vtt)$/i.test(file.name)||file.size>2097152)return message('请选择不超过 2 MB 的 SRT 或 VTT 文件。',true);
  if(!canReplace())return;
  reading=true;draw();
  try {
    const source=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    openRows({rows:parseProject(source),name:file.name,target:language});
  } catch(e) { message(e instanceof TypeError?'无法解码，请另存为 UTF-8。':e.message,true); }
  finally { reading=false;draw(); }
}
$('target').onchange=()=>{
  if(rows.some(r=>r.translation)&&!confirm('切换目标语言会清空当前译文，包含锁定的手改内容。继续吗？')) {
    $('target').value=language;return;
  }
  language=$('target').value;
  rows.forEach(r=>{r.translation='';r.locked=false;});
  changed=!!rows.length;
  $('reset').click();message(notice);
};
$('download').onclick=()=>{
  const format=$('type').value;
  if(format==='vtt'||format==='vttTranslated')downloadVtt(rows,format==='vttTranslated',name);
  else downloadRows(rows,format,name);
};

async function projectAction(fn) {
  if(busy())return;
  reading=true;draw();
  try { await fn(); }
  catch(e) { message(e.message,true); }
  finally { reading=false;draw(); }
}
$('save').onclick=()=>projectAction(async()=>{
  const current=broken?null:await readProject();
  if((broken||current)&&!confirm('将用当前字幕覆盖本机保存的进度，包含原文与译文。继续吗？'))return;
  summarize(await saveProject(name,language,rows));
  changed=false;
  message('已将当前进度保存在此浏览器。之后的改动需再次保存。');
});
$('restore').onclick=()=>projectAction(async()=>{
  const saved=await readProject();
  summarize(saved);
  if(!saved)throw Error('未找到已保存的本机进度。');
  if(!canReplace())return;
  openRows(saved);
  message('已恢复进度。点击继续翻译可补齐未译条目。');
});
$('clear').onclick=()=>projectAction(async()=>{
  if(!confirm('要删除本机保存的字幕进度吗？当前标签页中的内容会保留。'))return;
  await clearProject();summarize(null);
  changed=rows.some(r=>r.translation);
  message('本机进度已清空。');
});

$('redo').onclick=()=>translate([...selected].sort((a,b)=>a-b),true);
$('start').onclick=()=>{
  if(running){pausing=true;draw();return;}
  translate(rows.map((_,i)=>i),false);
};
async function translate(indices,force) {
  if(busy())return;
  const todo=indices.filter(i=>!rows[i].locked&&(force||!rows[i].translation));
  if(!todo.length)return;
  running=true;draw();
  try {
    if(!(await call('read')).ready)throw Error('请先在右上角「设置与用量」中连接 DeepSeek。');
    // Never propagate a manually locked line to another occurrence of that sentence.
    const cache=new Map(force?[]:rows.filter(r=>r.translation&&!r.locked).map(r=>[r.original,r.translation]));
    let cursor=0;
    while(!pausing&&cursor<todo.length) {
      const batch=[];
      let size=0;
      while(cursor<todo.length&&batch.length<10) {
        const i=todo[cursor],text=rows[i].original;
        if(batch.length&&size+text.length>3000)break;
        batch.push(i);size+=text.length;cursor++;
      }
      const ask=[...new Set(batch.map(i=>rows[i].original).filter(t=>!cache.has(t)))];
      if(ask.length) {
        message((force?'正在重译':'正在翻译')+' · 本轮 '+count(cursor)+' / '+count(todo.length)+' 条。可随时暂停。');
        const values=await call('fileBatch',{target:language,texts:ask,force});
        if(!Array.isArray(values)||values.length!==ask.length||values.some(t=>typeof t!=='string'||!t.trim())) {
          throw Error('本批结果不完整，请重试。');
        }
        ask.forEach((t,i)=>cache.set(t,values[i].trim()));
      }
      for(const i of batch) {
        rows[i].translation=cache.get(rows[i].original);
        selected.delete(i);
      }
      changed=true;
      if(ask.length)draw();
    }
    if(cursor===todo.length)message(force?'已重译 '+count(todo.length)+' 条。':'全部翻译完成，可以导出字幕了。');
    else message(force?'已暂停。点击重译所选可继续剩余条目。':'已暂停，点击继续可从未译条目接着翻译。');
  } catch(e) { message(e.message,true); }
  finally { running=pausing=false;draw(); }
}

await projectAction(async()=>{
  try { summarize(await readProject()); }
  catch(e) { broken=true;$('saved').textContent=e.message; }
  try { language=(await call('read')).config.target; }
  finally { $('target').value=language; }
});
