'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {existsSync,readFileSync}=require('node:fs');
const {parse,render}=require('../constraints-model');
const {registerConstraints}=require('../constraints-editor');
const pwm='IO_LOC "led[0]" A1; // keep pin comment\r\n  IO_PORT "led[0]" BANK_VCCIO=3.3 IO_TYPE=LVCMOS33 PULL_MODE=UP DRIVE=8; // keep attrs\r\nIO_LOC "diff" P1,P2;\r\n';
test('CST preserves CRLF, comments and unknown attributes',()=>{
  const m=parse(pwm,'cst');
  assert.equal(m.rows.length,2);
  assert.equal(m.skipped,1);
  assert.equal(render(m,m.rows).text,pwm);
  const rows=m.rows.map(r=>r.kind==='pin'?{...r,pin:'B3'}:{...r,drive:'4'});
  assert.equal(render(m,rows).text,pwm.replace('A1;','B3;').replace('DRIVE=8','DRIVE=4'));
});
test('CST does not edit commented constraints, validates syntax and detects duplicate pins',()=>{
  const text='/*\nIO_LOC "hidden" T7;\n*/\nIO_LOC "clk" T7;\n';
  const m=parse(text,'cst');
  assert.equal(m.rows.length,1);
  const res=render(m,[...m.rows,{id:null,kind:'pin',port:'uart_tx_o',pin:'t7'}]);
  assert.match(res.warnings[0],/同时使用/);
  assert.match(res.text,/IO_LOC "uart_tx_o" t7;/);
  assert.equal(render(m,[]).text,'/*\nIO_LOC "hidden" T7;\n*/\n');
  assert.throws(()=>render(m,[{...m.rows[0],port:'clk"; die'}]),/端口名无效/);
});
test('SDC recognizes real clock syntax, keeps generators, waveform and Tcl blocks verbatim',()=>{
  const text='# clock\ncreate_clock -name sys_clk -period 20.000 [get_ports {sys_clk}] ;# keep\ncreate_generated_clock -divide_by 2 [get_ports out]\ncreate_clock -period 20 -waveform {0 10} [get_ports old] -add\nif {$x} {\n  create_clock -period 25 [get_ports other]\n}\n';
  const m=parse(text,'sdc');
  assert.equal(m.rows.length,1);
  assert.equal(m.rows[0].period,'20.000');
  assert.equal(render(m,m.rows).text,text);
  const r=render(m,[{...m.rows[0],period:'10'},{id:null,kind:'clock',port:'aux',period:'50',name:''}]);
  assert.equal(r.text,text.replace('20.000','10')+'create_clock -period 50 [get_ports {aux}]\n');
  assert.throws(()=>render(m,[{...m.rows[0],period:'0'}]),/大于 0/);
});
test('SDC leaves continued commands raw and does not append to an unfinished block',()=>{
  const m=parse('if {$x} {\n  create_clock -period 20 [get_ports {a}]\n','sdc');
  assert.equal(m.rows.length,0);
  assert.throws(()=>render(m,[{id:null,kind:'clock',port:'aux',period:'20',name:''}]),/未闭合/);
  const raw='create_clock -period 20 '+String.fromCharCode(92)+'\n  [get_ports {a}]\n';
  assert.equal(parse(raw,'sdc').rows.length,0);
  assert.equal(render(parse(raw,'sdc'),[]).text,raw);
});
test('round-trips the actual LogicPi UART CST and SDC',{skip:!existsSync('../logicpi-g1-uart-tx/constraints/uart_demo.cst')},()=>{
  for(const type of ['cst','sdc']) {
    const text=readFileSync('../logicpi-g1-uart-tx/constraints/uart_demo.'+type,'utf8');
    const m=parse(text,type);
    assert.equal(m.rows.length,type==='cst'?6:1);
    assert.equal(render(m,m.rows).text,text);
    if(type==='sdc') assert.equal(render(m,[{...m.rows[0],period:'40'}]).text,text.replace('20.000','40'));
  }
});
test('preview is read-only, version changes block apply, valid preview edits without a save call',async()=>{
  const uri=path=>({path,toString:()=>path});
  let text='create_clock -period 20 [get_ports {sys_clk}]\n', receive, registered, edits=0;
  const doc={uri:uri('/p/uart.sdc'),version:1,getText:()=>text,positionAt:x=>x};
  const messages=[];
  const fake={
    Uri:{joinPath:(u,n)=>uri(u.path+'/'+n)},
    ViewColumn:{Beside:2,One:1},
    Range:class {},
    WorkspaceEdit:class {replace(u,r,t){assert.equal(u.toString(),doc.uri.toString());this.text=t;}},
    commands:{registerCommand(_n,fn){registered=fn;return {};}},
    window:{
      createWebviewPanel(){
        return {onDidDispose(){},webview:{asWebviewUri:u=>u.path,cspSource:'example:',postMessage:m=>messages.push(m),
                onDidReceiveMessage:fn=>{receive=fn;return {dispose(){}};}}};
      },
    },
    workspace:{
      openTextDocument:async()=>doc,
      asRelativePath:()=> 'uart.sdc',
      onDidChangeTextDocument:()=>({dispose(){}}),
      applyEdit:async e=>{edits++;text=e.text;doc.version++;return true;},
    },
  };
  registerConstraints(fake,{extensionUri:uri('/ext'),subscriptions:[]});
  await registered(doc.uri);
  await receive({type:'ready'});
  const rows=[{...messages.at(-1).rows[0],period:'40'}];
  await receive({type:'preview',seq:1,rows});
  const first=messages.at(-1);
  assert.equal(edits,0);assert.ok(first.token);
  doc.version++;
  await receive({type:'apply',token:first.token});
  assert.equal(edits,0); assert.equal(messages.at(-1).type,'stale');
  await receive({type:'reload'});
  await receive({type:'preview',seq:2,rows});
  await receive({type:'apply',token:messages.at(-1).token});
  assert.equal(edits,1);assert.match(text,/-period 40/);
});
