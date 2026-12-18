(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.HdlClockWave=api;
})(globalThis,function(){
  'use strict';
  const number=/^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  const numeric=s=>typeof s==='string'&&number.test(s)&&Number.isFinite(Number(s));
  const mod=(x,p)=>((x%p)+p)%p;
  function clock(period,waveform,rising,falling){
    if(!numeric(period)||!(Number(period)>0))return;
    const p=Number(period);
    const r=waveform&&numeric(rising)?Number(rising):waveform?NaN:0;
    const f=waveform&&numeric(falling)?Number(falling):waveform?NaN:p/2;
    const high=f-r;
    if(!(r>=0&&high>0&&high<p)||!Number.isFinite(2*p)||!Number.isFinite(r+p)||!Number.isFinite(1000/p))return;
    const origin=Math.floor(r/p)*p, max=origin+2*p;
    if(!Number.isFinite(max)||!(max>origin))return;
    return {p,r,f,high,low:p-high,duty:100*(high/p),mhz:1000/p,origin,max};
  }
  function segments(info,max=info.max,origin=info.origin) {
    const {p,r,high}=info, edges=[];
    for(const [edge,v] of [[mod(r,p),1],[mod(info.f,p),0]]) {
      // The graph is fixed to a few normal cycles; large offsets never produce a giant loop.
      const first=origin+edge;
      for(let i=0;i<3;i++){
        const t=first+i*p;
        if(t>max)break;
        if(t>origin)edges.push({t,v});
      }
    }
    edges.sort((a,b)=>a.t-b.t);
    return [{t:origin,v:mod(-r,p)<high?1:0},...edges];
  }
  function moveEdge(info,which,wanted){
    const {r,f,p}=info;
    const epsilon=p/1000;
    const low=which==='rise'?Math.max(0,f-p+epsilon):r+epsilon;
    const high=which==='rise'?f-epsilon:r+p-epsilon;
    const value=Math.min(high,Math.max(low,wanted));
    return String(Number(value.toPrecision(10)));
  }
  return {numeric,clock,segments,moveEdge};
});

