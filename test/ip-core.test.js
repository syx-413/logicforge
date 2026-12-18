const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {generate,model,insert,initData,catalog}=require('../ip-core');
const {saveFiles}=require('../ip-editor');
const job={kind:'sp',width:16,depth:512,name:'mem0',mhz:100,hex:'FE 07'};
test('memory, clock, ROM data and invalid settings',()=>{
 assert.deepEqual(model(job).outputs,[['dout',16]]);
 assert.ok(model(job).inputs.some(([pin,width])=>pin==='ad'&&width===9));
 assert.deepEqual(model({...job,kind:'pll'}).div,[1,2,8]);
 assert.match(initData(job),/00FE\n0007\n0000/);
 assert.throws(()=>initData({...job,hex:'FFFFF'}));
 for(const bad of [{kind:'bogus'},{name:'bad;'},{depth:78},{width:'8'},{kind:'pll',mhz:12}])assert.throws(()=>model({...job,...bad}));
});
test('project preserves CRLF, protects duplicates and mismatched devices',()=>{
 const xml='<Device>chip</Device>\r\n<FileList>\r\n</FileList>';
 const out=insert(xml,'chip','src/x/x.v');
 assert.ok(out.includes('type="file.verilog" enable="1"/>\r\n'));
 assert.throws(()=>insert(out,'chip','src/x/x.v'));
 assert.throws(()=>insert(xml,'wrong','src/x/x.v'));
});
test('generation does not overwrite existing directory',async t=>{
 const base=await fs.mkdtemp('/tmp/ip-save-');
 t.after(()=>fs.rm(base,{recursive:true,force:true}));
 const file=await saveFiles(base,'x',{'x.v':'a'});
 await assert.rejects(saveFiles(base,'x',{'x.v':'b'}),{code:'EEXIST'});
 assert.equal(await fs.readFile(file,'utf8'),'a');
});
test('official six cores and ROM data',{skip:process.env.TEST_GOWIN_IPC!=='1'},async()=>{
 const root='/opt/gowin-eda-ide';
 const p=(await require('../gowin-tools').readDevices(root)).find(x=>x.id==='gw2a18c-011');
 for(const kind of Object.keys(catalog)){
  const files=await generate(root,root+'/bin/gw_sh',{...process.env,LD_LIBRARY_PATH:root+'/lib',QT_QPA_PLATFORM:'minimal'},p,{...job,kind,width:8});
  assert.ok(files['mem0.v'].length>100);
  if(kind==='rom')assert.match(files['mem0.v'],/07FE;/i);
 }
});
test('GWD reads indexed signals and rejects truncated windows',()=>{
 const {parseWave}=require('../wave');
 const xml='<Window core="1"><TriggerPosition>1</TriggerPosition><Signal name="a[0]">01</Signal></Window>';
 assert.equal(parseWave(xml)[0].signals[0].bits,'01');
 assert.throws(()=>parseWave(xml.replace('01','0')));
});
