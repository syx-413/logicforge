'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const wave=require('../web/clock-wave');
const model=require('../constraints-model');

test('reference clock: 20 ns, 50 MHz, 50% duty and expected two-period edges',()=>{
  const c=wave.clock('20',false);
  assert.deepEqual(c,{p:20,r:0,f:10,high:10,low:10,duty:50,mhz:50,origin:0,max:40});
  assert.deepEqual(wave.segments(c),[{t:0,v:1},{t:10,v:0},{t:20,v:1},{t:30,v:0},{t:40,v:1}]);
});
test('Gowin validates edge difference, not whether falling is before one period',()=>{
  const c=wave.clock('20',true,'15','30');
  assert.equal(c.duty,75); assert.equal(c.low,5);
  assert.ok(wave.clock('20',true,'1e3','1010').origin===1000);
  assert.deepEqual(wave.segments(wave.clock('20',true,'25','35')),[
    {t:20,v:0},{t:25,v:1},{t:35,v:0},{t:45,v:1},{t:55,v:0}]);
  assert.equal(wave.clock('20',true,'0','20'),undefined);
  assert.equal(wave.clock('20',true,'10','5'),undefined);
  assert.equal(wave.clock('20',true,'-1','5'),undefined);
});
test('keyboard or pointer edge clamping keeps the period valid',()=>{
  const c=wave.clock('20',true,'2','13');
  assert.equal(wave.moveEdge(c,'rise',4),'4');
  assert.equal(wave.moveEdge(c,'fall',14),'14');
  assert.ok(wave.clock('20',true,wave.moveEdge(c,'rise',99),'13'));
  assert.ok(wave.clock('20',true,'2',wave.moveEdge(c,'fall',99)));
});
test('round trips existing waveform; explicit profile prevents unsupported nextpnr generation',()=>{
  const s='  create_clock -name sys_clk -period 20 -waveform {2 11} [get_ports {clk}] ;# note\n';
  const p=model.parse(s,'sdc');
  assert.equal(p.rows[0].waveform,true);
  assert.equal(model.render(p,p.rows,'gowin').text,s);
  assert.throws(()=>model.render(p,p.rows,'nextpnr'),/nextpnr/);
  const on=p.rows.map(r=>({...r,fall:'12'}));
  assert.equal(model.render(p,on,'gowin').text,s.replace('{2 11}','{2 12}'));
  const off=p.rows.map(r=>({...r,waveform:false}));
  assert.doesNotMatch(model.render(p,off,'nextpnr').text,/-waveform/);
  assert.match(model.render(p,off,'nextpnr').text,/;# note/);
});
