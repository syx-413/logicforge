'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {generateMath} = require('../portable-math');

test('arithmetic core validation', () => {
  const base = {kind:'MUL', name:'mul8', width:8};
  for (const width of [0, 65, 1.5, '8']) assert.throws(() => generateMath({...base, width}));
  assert.throws(() => generateMath({...base, name:'x;'}));
  assert.throws(() => generateMath({...base, kind:'DIV'}));
  assert.match(generateMath(base).rtl, /output reg \[15:0\] product/);
});

const skip = ['iverilog','vvp'].some(tool => spawnSync(tool,['-V']).error);
for (const width of [1, 4, 64]) {
  test('registered multiply and wrapping counter, width '+width, {skip}, t => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'hdl-math-'));
    t.after(() => fs.rmSync(cwd,{recursive:true,force:true}));
    const m = generateMath({kind:'MUL',name:'mul_test',width});
    const c = generateMath({kind:'COUNTER',name:'ctr_test',width});
    const max = (1n << BigInt(width)) - 1n;
    const steps = width < 64 ? Number(max) : 5;
    const source = `${m.rtl}
${c.rtl}
module tb;
reg clk, rst, en;
reg [${width-1}:0] a, b;
wire [${2*width-1}:0] product;
wire [${width-1}:0] count;
${m.template}
${c.template}
task tick;
begin
    #1 clk = 1;
    #1 clk = 0;
end
endtask
initial begin
    clk = 0; rst = 1; en = 1; a = -1; b = -1;
    tick;
    if (count !== 0 || product !== 0) $finish;
    rst = 0;
    tick;
    if (count !== 1 || product !== ${2*width}'d${max*max}) $finish;
    en = 0; b = 0;
    tick;
    if (count !== 1 || product !== ${2*width}'d${max*max}) $finish;
    en = 1;
    repeat (${steps}) tick;
    if (count !== ${width}'d${BigInt(steps+1)&max} || product !== 0) $finish;
    $display("PASS");
end
endmodule
`;
    fs.writeFileSync(path.join(cwd,'tb.v'),source);
    execFileSync('iverilog',['-g2001','-o','bench','tb.v'],{cwd});
    assert.match(execFileSync('vvp',['bench'],{cwd,encoding:'utf8'}), /PASS/);
  });
}
