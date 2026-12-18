// The theme lock: nothing in a page may name a colour, a font, a style or an address for paint.
const KEY=/^(style|class(name)?|css|font(family|size|weight)?|fill|stroke|.*colou?r|.*(fill|stroke)|thumbprops|background|filter|gradient)$/i;
const OK=new Set(['matchcolor']); // boolean switch in the chart label engine
const VAL=/^\s*(#[0-9a-f]{3,8}\b|(rgb|hsl|oklch|oklab|lab|lch|hwb|color|color-mix|var|url)\()/i;
const NAMED=/^(red|green|blue|yellow|orange|purple|pink|black|white|teal|navy|lime|cyan|magenta)$/i;
export function themeLock(surface){
  const out=[];
  const text=k=>['children','title','label','description','data','altText'].includes(k);
  (function walk(v,path,key,inData){
    if(typeof v==='string'){ if(!inData&&(VAL.test(v))) out.push([path,`"${v}" is a colour or paint value`]); return; }
    if(Array.isArray(v)) return v.forEach((x,i)=>walk(x,`${path}[${i}]`,key,inData));
    if(v&&typeof v==='object') for(const [k,x] of Object.entries(v)){
      if(!inData&&KEY.test(k)&&!OK.has(k.toLowerCase())&&k!=='payload'){ out.push([`${path}.${k}`,'sets its own paint or style']); continue; }
      walk(x,`${path}.${k}`,k,inData||text(k)&&typeof x!=='object'||k==='data');
    }
  })(surface.root,'root','');
  return out;
}
