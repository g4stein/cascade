import {run,check} from './engine.mjs'
const $=id=>document.getElementById(id)
let selected='fresh',trace,frame,all,input
const names={fresh:'Fresh key',wait:'Wait 2 seconds',stable:'Reuse order key'}
for(let row=0;row<5;row++)for(let col=0;col<22;col++){
 const hot=row===1&&col===11,x=280+(col-10.5)*22+(col<6?-12:col>15?12:0),y=57+row*27+24*(1-((col-10.5)/11)**2)
 $('seats').innerHTML+='<g transform="translate('+x+' '+y+') rotate('+((10.5-col)*2)+')"><rect x="-8" y="-7" width="16" height="16" rx="5" fill="'+(hot?'#ffad6e':'#526560')+'"/><path d="M-7 5h14" stroke="#152220"/>'+(hot?'<text y="2" text-anchor="middle" font-size="8">B12</text>':'')+'</g>'
}
function draw(limit=Infinity){
 const t=+$('time').value,active=trace.filter((e,i)=>e.t<=t&&i<=limit),charges=active.filter(e=>e.type==='Charge committed')
 $('clock').textContent=t+' ms';$('count').textContent=charges.length+(charges.length===1?' CHARGE':' CHARGES')
 $('now').textContent=active.at(-1)?.type||'Ready'
 $('slips').innerHTML=charges.map((e,i)=>'<g transform="translate('+(charges.length===1?165:42+i*246)+' 220)"><rect width="230" height="66" rx="5" fill="'+(i?'#ff9c78':'#f5e9cd')+'"/><path d="M168 0v66" stroke="#151f1d" stroke-dasharray="4 4"/><text x="14" y="25" font-size="12">B12   /   ORDER O42</text><text x="14" y="49" font-size="15">Charge '+e.charge+'</text><text x="180" y="39" font-size="13">'+e.t+'</text></g>').join('')
 const double=charges.length>1
 $('status').textContent=double?'Duplicate charge':active.length===trace.length?'One charge confirmed':'In progress'
 $('status').className=double?'bad':'ok'
 $('why').textContent=double?'The first charge succeeded before checkout got a reply. The retry used a new key, so the provider charged again.':active.some(e=>e.type==='Charge reused')?'The retry used the same order key. The provider returned the original charge.':active.length===trace.length?'The reply reached checkout by the deadline. No retry was needed.':'Watch the provider commit and the checkout timer.'
 Array.from($('logs').children).forEach((el,i)=>el.className=i>=active.length?'dim':'')
}
function reset(){
 cancelAnimationFrame(frame)
 input={delay:+$('delay').value,drop:$('drop').checked}
 $('ms').textContent=input.drop?'Lost':input.delay+' ms'
 all=Object.keys(names).map(policy=>{const events=run(input.delay,policy,input.drop);return {policy,events,result:check(events)}})
 $('policies').replaceChildren()
 for(const {policy,events,result} of all){
  if(policy===selected)trace=events
  const b=document.createElement('button');b.setAttribute('aria-pressed',policy===selected)
  b.innerHTML=names[policy]+'<strong class="'+(result.pass?'ok':'bad')+'">'+(result.pass?'Pass':'Fail')+' · '+result.charges+' charge'+(result.charges===1?'':'s')+'</strong>'
  b.onclick=()=>{selected=policy;reset()};$('policies').append(b)
 }
 $('logs').replaceChildren()
 trace.forEach((e,i)=>{const b=document.createElement('button');b.innerHTML='<span>'+e.t+' ms</span><span>'+e.type+' '+(e.charge||'')+'</span>';b.onclick=()=>{cancelAnimationFrame(frame);$('time').value=e.t;draw(i)};$('logs').append(b)})
 $('time').max=trace.at(-1).t;$('time').value=$('time').max;draw()
}
$('time').oninput=()=>{cancelAnimationFrame(frame);draw()}
$('delay').oninput=$('drop').onchange=reset
for(const id of ['tie','late'])$(id).onclick=()=>{$('delay').value=id==='tie'?1000:1001;$('drop').checked=false;reset()}
$('play').onclick=()=>{cancelAnimationFrame(frame);const start=performance.now();function tick(){const n=(performance.now()-start)/3;$('time').value=Math.floor(n);draw();if(n<+$('time').max)frame=requestAnimationFrame(tick)}tick()}
$('save').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,input,all},null,2)],{type:'application/json'}));a.download='cascade.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
reset()
