import {formatHistory} from './export.js';
import {languages} from './engine.js';

const entities = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", '#39':"'", nbsp:' ' };
export function parseProject(source) {
  const result = globalThis.parseYiduFile(source).map(({startTime:start,endTime:end,text})=>({
    start,end,original:text.replace(/<[^>\n]{1,160}>|\{\\[^}\n]{1,160}\}/g,'')
      .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g,(_,key)=>entities[key])
      .replace(/\s+/g,' ').trim(),translation:'',locked:false
  })).filter(row=>row.original);
  if(!result.length) throw Error('字幕内容为空。');
  if(result.some(row=>row.original.length>4500)) throw Error('单条字幕超过 4500 字，请先切分。');
  return result;
}

// A pasted transcript supplies starts only. Group simultaneous lines, keep
// multiline dialogue and estimate only the final duration instead of guessing
// timestamps for ordinary unmarked paragraphs.
export function parseTranscript(source) {
  if(typeof source!=='string'||!source.trim())throw Error('请先粘贴带时间码的文字稿。');
  if(source.length>2097152||new TextEncoder().encode(source).length>2097152)throw Error('文字稿超过 2 MB，请分段导入。');
  const result=[];
  const pattern=/^(\[)?(\d{1,3}):(\d{2})(?::(\d{2}))?(?:[.,](\d{1,3}))?(\])?(.*)$/;
  for(const [index,value] of source.split(/\r\n?|\n|\u2028|\u2029/).entries()) {
    const line=value.trim().replace(/^[\u200b\u200e\u200f\ufeff]+/,'').trim();
    if(!line)continue;
    const match=pattern.exec(line);
    let current=result.at(-1),text=line;
    const invalid=()=>Error('第 '+(index+1)+' 行时间码无效，请使用 0:12 或 [1:02:03.500]。');
    if(match) {
      const [,open,a,b,c,decimals,close,tail]=match;
      if(!!open!==!!close||Number(b)>=60||Number(c)>=60||(!close&&tail&&!/^\s/.test(tail)))throw invalid();
      if(tail.trimStart().startsWith('-->'))throw Error('这是带起止时间的字幕，请通过「选择或拖入字幕」导入 SRT 或 VTT 文件。');
      const seconds=c===undefined?Number(a)*60+Number(b):Number(a)*3600+Number(b)*60+Number(c);
      const start=seconds+Number('0.'+(decimals||0));
      if(current&&start<current.start)throw Error('第 '+(index+1)+' 行时间早于上一条，请核对时间顺序。');
      if(!current||current.start!==start) {
        if(current)current.end=start;
        current={start,end:Math.round((start+2)*1000)/1000,original:'',translation:'',locked:false};
        result.push(current);
      }
      text=tail.trim();
    } else if(/^\[?\d+:\d/.test(line))throw invalid();
    if(!text||!current)continue;
    if(current.original.length+text.length+(current.original?1:0)>4500)throw Error('单条文字超过 4500 字，请增加时间码分段。');
    current.original+=(current.original?'\n':'')+text;
  }
  if(!result.length)throw Error('没有找到时间码，请在每段文字前加上 0:12 这样的时间。');
  const empty=result.findIndex(row=>!row.original);
  if(empty!==-1)throw Error('第 '+(empty+1)+' 个时间码后缺少文字，请补充内容。');
  return result;
}

// A single explicit checkpoint. No draft or history is persisted on import or edit.
const key='subtitleProjectV3';
export async function saveProject(name,target,rows) {
  const saved={name,target,rows,updated:Date.now()};
  try { await chrome.storage.local.set({[key]:saved}); }
  catch { throw Error('未能保存进度，本机存储空间可能不足。请先导出字幕。'); }
  return saved;
}
export async function readProject() {
  const item=(await chrome.storage.local.get(key))[key];
  if(!item) return null;
  if(typeof item.name!=='string'||!Object.hasOwn(languages,item.target)||!Number.isFinite(item.updated)||
    !Array.isArray(item.rows)||!item.rows.length||item.rows.some(r=>!r||!Number.isFinite(r.start)||r.start<0||
      !Number.isFinite(r.end)||r.end<=r.start||typeof r.original!=='string'||!r.original.trim()||
      typeof r.translation!=='string'||typeof r.locked!=='boolean'||(r.locked&&!r.translation.trim()))) {
    throw Error('本机进度无法读取，请清空后重新导入字幕。');
  }
  return item;
}
export const clearProject=()=>chrome.storage.local.remove(key);

// A screening aid, not a hard limit. Measure each displayed line separately.
export function longLine(text) {
  let width=0;
  for(const ch of text) {
    if(ch==='\n') width=0;
    else if((width+=/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Extended_Pictographic}\u3000-\u303f\uff01-\uff60]/u.test(ch)?2:1)>40) return true;
  }
  return false;
}

export function matches(row,filter,query) {
  if(filter==='pending' && row.translation) return false;
  if(filter==='done' && !row.translation) return false;
  if(filter==='locked' && !row.locked) return false;
  if(filter==='long' && !longLine(row.translation)) return false;
  return !query || row.original.toLowerCase().includes(query) || row.translation.toLowerCase().includes(query);
}

// SRT and VTT share cue validation, ordering, rounding and untranslated fallback.
// The time separator changes only on timing lines, never in dialogue.
export function vttText(rows, translated) {
  const srt=formatHistory(rows,translated?'translated':'srt');
  const blocks=srt.trimEnd().split('\n\n').filter(Boolean).map(block=>{
    const [,time,...lines]=block.split('\n');
    const text=lines.join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    return time.replaceAll(',','.')+'\n'+text;
  });
  return 'WEBVTT\n\n'+blocks.join('\n\n')+'\n';
}
export function downloadVtt(rows,translated,name) {
  const file=new Blob([vttText(rows,translated)],{type:'text/vtt;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);
  link.download=name.replace(/\.(srt|vtt)$/i,'').replace(/[<>:"/\\|?*]/g,'-').slice(0,110)+
    (translated?'-译文.vtt':'-双语.vtt');
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}
