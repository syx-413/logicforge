'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {scanModules,manualBits,createRao}=require('../gao-create');
const source=`// module fake; endmodule
module top(input wire sys_clk, rst, output logic [0:2] out);
  reg [7:0] count = 8'd0;
  wire x = f(a,b), y;
  logic [N-1:0] unknown;
  reg [1:0] mem[0:7];
  function foo(input local_only); endfunction
endmodule
module sub(a,b); input a; output b; endmodule`;
test('scan ANSI and non-ANSI modules, skip arrays and unresolved widths',()=>{
  const [top,sub]=scanModules(source);
  assert.equal(top.name,'top');
  assert.deepEqual([...top.nets.keys()],['sys_clk','rst','out','count','x','y']);
  assert.deepEqual(top.nets.get('count'),manualBits('count[7:0]'));
  assert.deepEqual(top.nets.get('out'),['out[0]','out[1]','out[2]']);
  assert.deepEqual([...sub.nets.keys()],['a','b']);
  assert.deepEqual(manualBits('foo， b[0:1] c[4]'),['foo','b[0]','b[1]','c[4]']);
  assert.throws(()=>manualBits('a[1000000:0]'));
});
test('wizard creates a local RAO, promotes trigger, respects cancel and existing files',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hdl-rao-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=fsPath=>({scheme:'file',fsPath});
  const arg=file(path.join(dir,'top.sv'));
  const target=file(path.join(dir,'top.rao'));
  let opened,notice;
  const v={Uri:{file},workspace:{openTextDocument:async()=>({getText:()=>source})},
    window:{showQuickPick:async(items,opts)=>opts.canPickMany ?
      items.filter(s=>['out','out[0]','手动输入'].includes(s.label)) : items.includes('out[2]') ? 'out[2]' : items[0],
    showInputBox:async opts=>{
      assert.ok(opts.validateInput('wire'));
      assert.equal(opts.validateInput('unknown[2]'),undefined);
      return 'unknown[2]';
    },
    showSaveDialog:async opts=>opts.defaultUri,
    showTextDocument:async uri=>{opened=uri;},
    showInformationMessage:async s=>{notice=s;}}};
  await createRao(v,arg);
  assert.deepEqual(opened,target);
  assert.match(notice,/重新编译/);
  const xml=await fs.readFile(target.fsPath,'utf8');
  assert.match(xml,/sample_clock="sys_clk"/);
  assert.match(xml,/<Trigger index="0"><SignalList><Signal>out\[2\]/);
  assert.match(xml,/<Signal>unknown\[2\]/);
  await assert.rejects(createRao(v,arg),{code:'EEXIST'});
  v.window.showSaveDialog=async()=>undefined;
  await createRao(v,arg);
  assert.equal(await fs.readFile(target.fsPath,'utf8'),xml);
});
