const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {parseRao,prepare,projectTarget,save}=require('../rao-editor');
const {buildRao}=require('../gao-rtl');
const job={moduleName:'uart_demo_top',clock:'sys_clk',signals:['start','busy','uart_tx'],depth:8192,position:512,edge:'R'};
const xml=buildRao(job);
test('existing M0 config roundtrips, CRLF, trigger and bit order',()=>{
 assert.deepEqual(parseRao(xml.replaceAll('\n','\r\n')),job);
 assert.equal(prepare({...job,trigger:'start'}),xml);
 const changed=parseRao(prepare({...job,trigger:'busy',position:4096,edge:'F'}));
 assert.deepEqual(changed.signals,['busy','start','uart_tx']);
 assert.equal(changed.position,4096);
 assert.equal(changed.edge,'F');
 assert.throws(()=>prepare({...job,trigger:'missing'}));
});
test('reject lossy edits and invalid paths',()=>{
 for(const bad of [xml.replace('M0','M0 && M1'),xml.replace('Standard','Lite'),xml.replace('window_num="1"','window_num="2"'),'',xml+xml])assert.throws(()=>parseRao(bad));
 const f='<File path="top.rao" enable="1"/>';
 const p='/work/top.gprj';
 assert.equal(projectTarget(p,f),'/work/top.rao');
 for(const x of [f+f,f.replace('top','../top'),f.replace('1','0')])assert.equal(projectTarget(p,x),undefined);
});
test('create, reject overwrites and stale data, allow deliberate edits',async t=>{
 const dir=await fs.mkdtemp('/tmp/hdl-rao-editor-');
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const dest=path.join(dir,'top.rao');
 await save(dest,xml);
 await assert.rejects(save(dest,xml),{code:'EEXIST'});
 await assert.rejects(save(dest,'other','stale'));
 const updated=buildRao({...job,edge:'B'});
 await save(dest,updated,xml);
 assert.equal(await fs.readFile(dest,'utf8'),updated);
});
