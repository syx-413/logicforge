'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {generateFifo} = require('../portable-fifo');

const cfg = {name:'fifo_test', width:8, depth:16};
test('FIFO dimensions and identifiers', () => {
  for (const invalid of [{name:'bad name'}, {width:0}, {width:1.5}, {depth:8}, {depth:31}, {depth:32768}])
    assert.throws(()=>generateFifo({...cfg,...invalid}));
  assert.match(generateFifo({...cfg,width:1,depth:16384}).rtl,/\[14:0\] count/);
});

const available = ['iverilog','vvp'].every(cmd => !spawnSync(cmd,['-V']).error);
test('FIFO simultaneous requests, wraparound, reset, overflow and underflow', {skip:!available}, () => {
  const {rtl,template} = generateFifo(cfg);
  const queue = [];
  const steps = [];
  let out;
  function cycle(w,r,rst=0) {
    const value = steps.length % 256;
    const push = w && queue.length < cfg.depth;
    if (rst) queue.length=0;
    else {
      if (r && queue.length) out=queue.shift();
      if (push) queue.push(value);
    }
    steps.push(`rst=${rst}; wr_en=${w}; rd_en=${r}; din=${value};
    #5 clk=1; #1;
    if (count !== ${queue.length} || full !== ${+(queue.length===cfg.depth)} ||
        empty !== ${+(queue.length===0)} ${out===undefined?'':'|| dout !== '+out})
      begin $display("FAIL cycle ${steps.length}"); $finish; end
    #4 clk=0;`);
  }
  cycle(1,1,1);
  cycle(1,1);
  for(let i=0;i<17;i++) cycle(1,0);
  for(let i=0;i<40;i++) cycle(1,1);
  for(let i=0;i<18;i++) cycle(0,1);
  cycle(1,0);
  cycle(0,1,1);
  cycle(0,1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'fifo-test-'));
  try {
    fs.writeFileSync(path.join(dir,'test.v'),rtl+`
module tb;
    reg clk, rst, wr_en, rd_en;
    reg [7:0] din;
    wire [7:0] dout;
    wire full, empty;
    wire [4:0] count;
    ${template}
    initial begin
        clk=0;
        ${steps.join('\n')}
        $display("PASS");
    end
endmodule`);
    execFileSync('iverilog',['-g2001','-o','sim','test.v'],{cwd:dir});
    assert.equal(execFileSync('vvp',['sim'],{cwd:dir,encoding:'utf8'}).trim(),'PASS');
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
