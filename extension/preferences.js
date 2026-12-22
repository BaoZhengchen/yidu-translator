import './layer-styles.js';
export const tones=Object.freeze({
  natural:'自然流畅', faithful:'忠实原意', film:'影视对白', technical:'技术文档'
});
export const readerDefaults=Object.freeze({scope:'all',style:'line',scale:1});
export const videoDefaults=Object.freeze({scale:1,bottom:10,background:82,color:'warm',offset:0,layers:globalThis.yiduLayers.normalize()});
const within=(v,min,max,def)=>Number.isFinite(v)?Math.min(max,Math.max(min,v)):def;
export function videoOptions(v={}){
  return {
    scale:within(v.scale,.7,1.6,1),bottom:within(v.bottom,4,35,10),
    background:within(v.background,0,100,82),color:['white','mint'].includes(v.color)?v.color:'warm',
    offset:within(v.offset,-10,10,0),layers:globalThis.yiduLayers.normalize(v.layers)
  };
}
export function readerOptions(v={}){
  return {
    scope:v.scope==='article'?'article':'all',style:['plain','tint'].includes(v.style)?v.style:'line',
    scale:within(v.scale,.8,1.4,1)
  };
}
export function siteOrigin(address){
  try{
    const url=new URL(address);
    if(url.protocol!=='https:'||url.port || !/^[a-z0-9.-]+$/i.test(url.hostname) ||
       ['api.deepseek.com','chromewebstore.google.com','chrome.google.com'].includes(url.hostname))return '';
    return url.origin;
  }catch{return '';}
}
export const features=['page','hover','caption'];
export const remembered=['hover','caption'];
export const hosts=['https://*/*','http://*/*'];
export function ordinaryTab(tab){
  if(!tab||tab.incognito)return false;
  try{
    const u=new URL(tab.url);
    return ['http:','https:'].includes(u.protocol)&&!['api.deepseek.com','chromewebstore.google.com'].includes(u.hostname)&&
      !(u.hostname==='chrome.google.com'&&u.pathname.startsWith('/webstore'));
  }catch{return false;}
}
