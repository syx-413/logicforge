const {test}=require('node:test'),assert=require('node:assert/strict');
const {decode,render,convert}=require('../vapor');
const fs=require('node:fs/promises'),path=require('node:path');
const xml='<AoCore index="0" sample_clock="clk" module_name="top"/><Window core="0"><TriggerPosition>1</TriggerPosition><Signal name="a">011</Signal></Window>';
test('VCD time and trigger use sample clock, not original microsecond labels',()=>{
 const w=decode(xml);
 const data=render(w,50);
 assert.match(data,/\$timescale 1 ps/);
 assert.match(data,/#20000\n1s0\n1s1\n1s2/);
 assert.ok(data.endsWith('#60000\n'));
 assert.ok(render(w,75).endsWith('#40000\n'));
 assert.throws(()=>render(w,0));
 assert.throws(()=>decode(xml+xml));
});
test('use GWD beside raw VCD, protect both existing files and cancellation',async t=>{
 const dir=await fs.mkdtemp('/tmp/vapor-');
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'capture_core0.vcd');
 await fs.writeFile(file,'unaltered');
 await fs.writeFile(file.replace('.vcd','.gwd'),xml);
 assert.equal(await convert(file,async()=>undefined),undefined);
 const {dest}=await convert(file,async clock=>clock==='clk'?50:0);
 assert.equal(await fs.readFile(file,'utf8'),'unaltered');
 assert.equal((await convert(file,async()=>50)).dest,dest);
 await fs.writeFile(dest,'other');
 await assert.rejects(convert(file,async()=>50),/未覆盖/);
});
