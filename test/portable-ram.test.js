'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {generateRam} = require('../portable-ram');
const base = {kind:'SP',name:'my_ram',width:8,depth:16};
test('RAM validates options and computes address and data ranges',()=>{
  for (const bad of [{width:0},{depth:7},{name:'foo;bar'},{kind:'FIFO'}])
    assert.throws(()=>generateRam({...base,...bad}));
  for (const kind of ['SP','SDP','DP']) {
    const {rtl,template}=generateRam({...base,kind});
    assert.match(rtl,/input wire \[3:0\] addr/);
    assert.match(rtl,/reg \[7:0\] mem \[0:15\]/);
    assert.match(template,/my_ram u_my_ram/);
  }
});
const env = {...process.env,PATH:process.env.PATH+':'+path.join(os.homedir(),'.apio/packages/oss-cad-suite/bin')};
const skip = ['iverilog','vvp'].some(tool=>spawnSync(tool,['-V'],{env}).error?.code==='ENOENT');
for (const kind of ['SP','SDP','DP']) test('Verilog 2001 simulation '+kind,{skip},()=>{
  const {rtl,template}=generateRam({...base,kind});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ram-test-'));
  const tb = `
module tb;
  reg clk=0, en=1, we=1;
  reg [3:0] addr=15;
  reg [7:0] din=42;
  wire [7:0] dout,dout_a,dout_b;
  wire clk_a=clk, clk_b=clk;
  reg en_a=1,en_b=0,we_a=1,we_b=0;
  wire [3:0] addr_a=addr,addr_b=addr;
  wire [7:0] din_a=din,din_b=99;
  ${template}
  task tick;
    begin #5 clk=1; #5 clk=0; end
  endtask
  initial begin
    tick;
    we=0; en_a=0; en_b=1;
    tick;
    if (${kind === 'SP'?'dout':'dout_b'} !== 42) $finish;
    en=0; en_b=0; addr=0;
    tick;
    if (${kind === 'SP'?'dout':'dout_b'} !== 42) $finish;
    ${kind==='DP'?'en_b=1; we_b=1; tick; en_b=0; en_a=1; we_a=0; tick; if (dout_a !== 99) $finish;':''}
    $display("PASS");
  end
endmodule
`;
  try {
    fs.writeFileSync(path.join(dir,'tb.v'),rtl+tb);
    const run=(tool,args)=>spawnSync(tool,args,{cwd:dir,env,encoding:'utf8',timeout:10000});
    const compile=run('iverilog',['-g2001','-o','sim','tb.v']);
    assert.equal(compile.status,0,compile.stderr);
    const sim=run('vvp',['sim']);
    assert.equal(sim.status,0,sim.stderr);
    assert.match(sim.stdout,/PASS/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
