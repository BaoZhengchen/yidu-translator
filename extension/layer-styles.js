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
  // Choose one reading band for each language. The original stays in its own
  // band even before the translated cue arrives, independent of text length.
  function place(lines,top,min,max,gap,height){
    let cursor=top;
    for(const line of lines){
      line.desired=cursor-height*line.config.lift/100;
      line.y=clamp(line.desired,min,max-line.height,cursor);
      cursor+=line.height+gap;
    }
    if(lines.length<2)return;
    let [a,b]=lines;
    // Allow a deliberate top/bottom separation to override the group order.
    // When the controls are close, keep the selected order to avoid flicker.
    if(b.desired+b.height+gap<=a.desired)[a,b]=[b,a];
    const advance=a.height+gap;
    if(b.y>=a.y+advance)return;
    const y=!a.config.lift?a.y:!b.config.lift?b.y-advance:(a.y+b.y-advance)/2;
    a.y=clamp(y,min,max-advance-b.height,min);
    b.y=a.y+advance;
  }

  // Thin text on a busy image needs edge contrast when the backdrop is
  // transparent. Paint behind the fill and respect the user's "no shadow".
  function edge(config,ink,background,px){
    if(!config.opacity||background>=70)return '0 transparent';
    const [r,g,b]=ink.slice(1).match(/../g).map(x=>parseInt(x,16));
    const outline=.21*r+.72*g+.07*b>135?'0,0,0':'255,255,255';
    const alpha=config.opacity/100*(1-background/70);
    return Math.max(1,px*.085)+'px rgba('+outline+','+alpha+')';
  }

  const previous=new WeakMap();
  function style({box,original,translation,options,size,first,second,rect,preview=false}){
    const key=JSON.stringify([options,size,rect.left,rect.width,rect.height,rect.top,rect.bottom,
      innerWidth,innerHeight,first,second,preview]);
    if(previous.get(box)===key)return;
    const left=preview?rect.left:Math.max(0,rect.left);
    const right=preview?rect.right:Math.min(innerWidth,rect.right);
    const upper=preview?rect.top:Math.max(0,rect.top);
    const lower=preview?rect.bottom:Math.min(innerHeight,rect.bottom);
    if(right<=left||lower<=upper)return;
    const layers=normalize(options.layers);
    const separate=!!(layers.original.lift||layers.translation.lift);
    const bg='rgba(8,12,18,'+options.background/100+')';
    const width=Math.max(1,Math.floor((right-left)*.94));
    const height=lower-upper;
    const pad=Math.min(Math.ceil(size*.15),height*.045);
    const gap=Math.min(Math.ceil(size*.075),height*.05);
    const lines=[
      {el:original,config:layers.original,text:first},
      {el:translation,config:layers.translation,text:second}
    ];
    if(!first){original.style.display='none';lines.shift();}
    if(layers.reverse)lines.reverse();
    const maxHeight=height-2*pad-(lines.length-1)*gap;
    const requested=lines.reduce((n,line)=>n+size*line.config.size/100*1.32,0);
    const unit=size*Math.min(1,maxHeight/requested);
    const inset=Math.min(unit*.47,width*.055);
    const available=Math.max(1,width-2*inset-1);
    const visible=lines.filter(line=>line.text);
    const splitBackground=separate||!second;
    Object.assign(box.style,{display:'inline-block',position:preview?'absolute':'relative',
      verticalAlign:'bottom',boxSizing:'border-box',fontSize:size+'px',padding:'0',
      width:width+'px',maxWidth:'none',whiteSpace:'nowrap',overflowWrap:'normal',
      backgroundColor:splitBackground?'transparent':bg,borderRadius:'.35em',
      textShadow:'none',lineHeight:'1',translate:'none'});
    let total=2*pad+(lines.length-1)*gap;
    for(const line of lines){
      const {el,config,text}=line;
      line.px=unit*config.size/100;
      line.height=Math.floor(line.px*1.32*64)/64;
      total+=line.height;
      if(!text){el.style.display='none';continue;}
      line.ink=config.ink||palette[options.color]||palette.warm;
      Object.assign(el.style,{display:'block',position:'absolute',left:'50%',top:'0',
        width:'max-content',maxWidth:'none',whiteSpace:'nowrap',overflowWrap:'normal',
        wordBreak:'normal',boxSizing:'border-box',textAlign:'center',
        fontFamily:family(config.font),fontSize:line.px+'px',fontWeight:String(config.weight),
        color:line.ink,lineHeight:line.height+'px',paintOrder:'stroke fill',
        transform:'none',transformOrigin:'center',borderRadius:'.27em',
        backgroundColor:splitBackground?bg:'transparent',padding:splitBackground?'0 '+inset+'px':'0'});
    }
    box.style.height=total+'px';
    const top=clamp(lower-rect.height*options.bottom/100-total,upper,lower-total,upper);
    place(lines,top+pad,upper+pad,lower-pad,gap,rect.height);

    // Use actual shaping (including fallback fonts) and batch DOM reads. Short
    // lines retain the exact requested size. Only the oversized row shrinks.
    const padding=splitBackground?2*inset:0;
    const measure=line=>line.el.getBoundingClientRect().width-padding;
    for(const line of visible)line.natural=measure(line);
    for(const line of visible){
      if(line.natural<=available)continue;
      const floor=Math.min(14,line.px);
      line.px=Math.max(floor,line.px*available/line.natural);
      line.el.style.fontSize=line.px+'px';
    }
    for(const line of visible)if(line.natural>available)line.natural=measure(line);
    const wide=Math.max(0,...visible.map(line=>line.natural));
    box.style.width=Math.min(width,Math.ceil(wide+2*inset))+'px';
    const bounds=box.getBoundingClientRect();
    if(!bounds.height)return;
    box.style.translate=((left+right-bounds.left-bounds.right)/2)+'px '+(top-bounds.top)+'px';
    for(const {el,config,px,y,natural,ink} of visible){
      // A cue may still exceed the available width at the readability floor.
      // Keep every glyph without another wrap, horizontal scroll or ellipsis.
      const scale=Math.min(1,available/Math.max(1,natural));
      Object.assign(el.style,{top:(y-top)+'px',transform:'translateX(-50%) scaleX('+scale+')',
        textShadow:shadow(config,px),webkitTextStroke:edge(config,ink,options.background,px)});
    }
    if(document.fonts.status==='loaded')previous.set(box,key);
    else previous.delete(box);
  }
  globalThis.yiduLayers={normalize,palette,fonts,safeName};
  globalThis.styleYiduCaptions=style;
})();
