import {languages} from './engine.js';
export const $=id=>document.getElementById(id);
export const count=n=>Number(n||0).toLocaleString('zh-CN');
export async function call(action,params={}){
  const result=await chrome.runtime.sendMessage({scope:'yidu',action,...params});
  if(!result||result.error)throw Error(result?.error||'扩展已更新，请刷新页面。');
  return result.value;
}
export function fillLanguages(control){
  for(const [value,label] of Object.entries(languages))control.add(new Option(label,value));
}
const symbols={
  settings:'<path d="m9 3 1-1h4l1 3 3 1 3-.3 1 4-2 2 2 2-1 4-3-.3-3 1-1 3h-4l-1-3-3-1-3 .3-1-4 2-2-2-2 1-4L6 6l3-1Z"/><circle cx="12" cy="12" r="3.3"/>',
  page:'<path d="M5 3h10l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM14 3v5h5M7 9h3m-3 4h8m-8 4h6"/>',
  video:'<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M6 16h6m3 0h3M10 8v5l4-2.5Z"/>',
  file:'<path d="M3 13v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5M12 4v11M7 9l5-5 5 5"/>',
  selection:'<path d="M6 3H3v3m0 4v3m0 4v3h3m4 0h2m7-13V4h-3m-4 0h-2m0 6 4 11 2-5 5-2Z"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  globe:'<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.5" ry="9.5"/><path d="M3 12h18"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  link:'<path d="M8 16 20 4M10 4h10v10M16 14v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2"/>',
  book:'<path d="M12 6c-3-2-7-2-10-1v14a14 14 0 0 1 10 1 14 14 0 0 1 10-1V5c-3-1-7-1-10 1Zm0 0v14"/>',
  key:'<circle cx="8" cy="15" r="5"/><path d="m12 11 8-8m-1 1 2 2m-5 1 2 2"/>',
  check:'<path d="m4 12 5 5L20 6"/>'
};
for(const el of document.querySelectorAll('[data-icon]')){
  el.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+symbols[el.dataset.icon]+'</svg>';
}
