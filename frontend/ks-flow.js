/* KNOWSCAPE · shared page-portal transitions.
   Any <a data-ks href="page.html"> plays the ember iris-wipe, then the next page opens with a matching reveal. */
(()=>{
const KEY='ks_wipe',reduce=matchMedia('(prefers-reduced-motion:reduce)').matches,R='150vmax',EASE='cubic-bezier(.65,0,.35,1)';
const de=document.documentElement,st=document.createElement('style');
st.textContent='#ks-wipe{position:fixed;inset:0;z-index:2147483000;pointer-events:none;background:radial-gradient(circle at 60% 50%,#ff9a4a,#ff3b1f 55%,#7a1608);clip-path:circle(0px at 50% 50%)}';
de.appendChild(st);
const w=document.createElement('div');w.id='ks-wipe';de.appendChild(w);
const circ=(r,x,y)=>`circle(${r} at ${x}px ${y}px)`;
let saved=null;
try{saved=JSON.parse(sessionStorage.getItem(KEY));sessionStorage.removeItem(KEY)}catch(e){}
window.__ksArrived=!!(saved&&Date.now()-saved.t<8000);
if(window.__ksArrived&&!reduce){
  const x=saved.x,y=saved.y;
  w.style.clipPath=circ(R,x,y);
  const go=()=>{try{const a=w.animate([{clipPath:circ(R,x,y)},{clipPath:circ('0px',x,y)}],{duration:850,easing:EASE,fill:'forwards'});a.onfinish=()=>{a.cancel();w.style.clipPath=circ('0px',x,y)}}catch(e){w.style.clipPath=circ('0px',x,y)}};
  const start=()=>setTimeout(go,220);
  document.readyState==='loading'?document.addEventListener('DOMContentLoaded',start):start();
  setTimeout(()=>{w.style.clipPath=circ('0px',x,y)},5000);
}
addEventListener('click',e=>{
  const a=e.target.closest&&e.target.closest('a[data-ks]');
  if(!a||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||a.target==='_blank')return;
  const u=new URL(a.href,location.href);
  if(u.pathname===location.pathname&&u.search===location.search&&u.hash)return;
  e.preventDefault();
  let x=e.clientX,y=e.clientY;
  if(!x&&!y){const r=a.getBoundingClientRect();x=r.left+r.width/2;y=r.top+r.height/2}
  try{sessionStorage.setItem(KEY,JSON.stringify({x,y,t:Date.now()}))}catch(_){}
  const done=()=>{location.href=a.href};
  if(reduce||!w.animate)return done();
  w.style.clipPath=circ('0px',x,y);
  const an=w.animate([{clipPath:circ('0px',x,y)},{clipPath:circ(R,x,y)}],{duration:750,easing:'cubic-bezier(.55,0,.8,.4)',fill:'forwards'});
  an.onfinish=done;setTimeout(done,1400);
},true);
addEventListener('pageshow',e=>{if(e.persisted){w.getAnimations().forEach(a=>a.cancel());w.style.clipPath=circ('0px',0,0)}});
})();
