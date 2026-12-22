(()=>{
  'use strict';
  const color=(value,fallback)=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:fallback;
  const clamp=(value,min,max,fallback)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
  const palette={warm:'#fff5bc',white:'#ffffff',mint:'#a7f3d0'};
  const fonts={
    '':'系统默认','Microsoft YaHei':'微软雅黑',DengXian:'等线',SimHei:'黑体',SimSun:'宋体',KaiTi:'楷体',
    FangSong:'仿宋','Source Han Sans SC':'思源黑体','Source Han Serif SC':'思源宋体',
    'PingFang SC':'苹方','Noto Sans CJK SC':'Noto Sans CJK SC',
    'Segoe UI':'Segoe UI',Arial:'Arial',Verdana:'Verdana','Times New Roman':'Times New Roman',
    Georgia:'Georgia',Consolas:'Consolas','Trebuchet MS':'Trebuchet MS'
  };
  const safeName=name=>typeof name==='string'&&/^[\p{L}\p{M}\p{N} ._()\-'·]{1,80}$/u.test(name.trim())?name.trim():'';
  function family(name){
    const fallback='system-ui, "Microsoft YaHei", "PingFang SC", sans-serif';
    return safeName(name)?'"'+safeName(name)+'", '+fallback:fallback;
  }
  function normalize(layers={}){
    function layer(v,first){
      v=v||{};
      return {
        font:safeName(v.font),size:clamp(v.size,50,200,first?80:100),
        weight:clamp(v.weight,300,900,first?500:650),
        lift:clamp(v.lift,-35,85,0),
        ink:color(v.ink,first?'#f2f5f9':''),
        shadow:color(v.shadow,'#000000'),opacity:clamp(v.opacity,0,100,95),
        x:clamp(v.x,-12,12,0),y:clamp(v.y,-12,12,1),
        blur:clamp(v.blur,0,20,2),spread:clamp(v.spread,0,5,0)
      };
    }
    return {reverse:layers?.reverse===true,original:layer(layers?.original,true),translation:layer(layers?.translation,false)};
  }
  function shadow(v,size){
    if(!v.opacity)return 'none';
    const unit=Math.max(.6,size/24);
    const ink=v.shadow+Math.round(255*v.opacity/100).toString(16).padStart(2,'0');
    const text=(a,b)=>[a*unit+'px',b*unit+'px',v.blur*unit+'px',ink].join(' ');
    const result=[text(v.x,v.y)];
    // A ring of shadows gives thickness without painting over the glyph.
    if(v.spread)for(let i=0;i<8;i++){
      const angle=i*Math.PI/4;
      result.push(text(v.x+Math.cos(angle)*v.spread,v.y+Math.sin(angle)*v.spread));
    }
    return result.join(',');
  }
  const previous=new WeakMap();
  function style({box,original,translation,options,size,first,second,rect,preview=false}){
    const layers=normalize(options.layers);
    const key=JSON.stringify([options,layers,size,rect.height,rect.top,rect.bottom,first,second]);
    if(previous.get(box)===key)return;
    previous.set(box,key);
    const separate=layers.original.lift||layers.translation.lift;
    const bg='rgba(8,12,18,'+options.background/100+')';
    Object.assign(box.style,{display:'inline-flex',flexDirection:layers.reverse?'column-reverse':'column',
      alignItems:'center',verticalAlign:'bottom',boxSizing:'border-box',fontSize:size+'px',
      backgroundColor:separate?'transparent':bg,padding:separate?'0':'.18em .48em',
      textShadow:'none',lineHeight:'1.33',borderRadius:'.35em'});
    const lines=[[original,layers.original,first],[translation,layers.translation,second]];
    for(const [el,config,text] of lines){
      const px=size*config.size/100;
      Object.assign(el.style,{display:text?'block':'none',maxWidth:'100%',boxSizing:'border-box',
        color:config.ink||palette[options.color]||palette.warm,fontSize:px+'px',fontWeight:String(config.weight),
        fontFamily:family(config.font),textShadow:shadow(config,px),transform:'none',borderRadius:'.28em',
        backgroundColor:separate?bg:'transparent',padding:separate?'.05em .42em':'0'});
    }
    // Clamp independent vertical offsets to the visible part of the player.
    const min=preview?rect.top:Math.max(0,rect.top);
    const max=preview?rect.bottom:Math.min(innerHeight,rect.bottom);
    const places=lines.map(([el,cfg,text])=>{
      if(!text)return null;
      const b=el.getBoundingClientRect();
      if(!b.height)return null;
      const top=clamp(b.top-rect.height*cfg.lift/100,min,Math.max(min,max-b.height),b.top);
      return {el,top,height:b.height,delta:top-b.top};
    });
    for(const place of places)if(place)place.el.style.transform='translateY('+place.delta.toFixed(2)+'px)';
  }
  globalThis.yiduLayers={normalize,palette,fonts,safeName};
  globalThis.styleYiduCaptions=style;
})();
