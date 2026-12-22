import {formatHistory} from './export.js';
export function saveText(text,filename){
  if(!text)return;
  const blob=new Blob(['\ufeff',text.replace(/\n/g,'\r\n')],{type:'text/plain;charset=utf-8'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=filename;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}
export function downloadRows(rows,format,filename){
  const suffix=({srt:'-双语.srt',translated:'-译文.srt',txt:'-对照.txt'})[format];
  const name=filename.replace(/\.(srt|vtt)$/i,'').replace(/[<>:"/\\|?*]/g,'-').slice(0,110);
  saveText(formatHistory(rows,format),name+suffix);
}
