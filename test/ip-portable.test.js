const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {create}=require('../ip-portable');
const {registerEditor}=require('../ip-editor');
const job={kind:'fifo_sc',name:'queue1',width:8,depth:512,mhz:100,hex:''};
test('Apio outputs just one Verilog file per module with matching preview',()=>{
 for(const kind of Object.keys(require('../ip-core').catalog)){
  const {preview,files}=create({...job,kind,hex:'55 aa'});
  assert.deepEqual(Object.keys(files),['queue1.v','queue1.hdlip.json']);
  assert.equal(JSON.parse(files['queue1.hdlip.json']).backend,'portable');
  for(const [pin] of [...preview.inputs,...preview.outputs])assert.ok(preview.template.includes('.'+pin+'('));
  if(kind==='rom')assert.match(files['queue1.v'],/8'h55/);
  if(kind==='fifo_sc')assert.ok(preview.template.includes('.count(count)'));
 }
});
test('Apio command needs no IDE, adds under rtl, honors cancel and protects existing output',async t=>{
 const dir=await fs.mkdtemp('/tmp/hdl-apio-');
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=fsPath=>({scheme:'file',fsPath}),folder={uri:file(dir)},ini=file(path.join(dir,'apio.ini'));
 await fs.writeFile(ini.fsPath,'[env:test]\n');
 const cmds={},messages=[];
 let handler,confirm;
 const webview={asWebviewUri:u=>u.fsPath,onDidReceiveMessage:fn=>{handler=fn;},postMessage:m=>messages.push(m)};
 const v={commands:{registerCommand:(id,fn)=>cmds[id]=fn,executeCommand(){}},
 workspace:{isTrusted:true,getWorkspaceFolder:()=>folder},window:{createWebviewPanel:()=>({webview,onDidDispose(){}}),showWarningMessage:()=>confirm},
 Uri:{file,joinPath:(u,p)=>file(path.join(u.fsPath,p))},ViewColumn:{Active:1}};
 registerEditor(v,{extensionUri:file(path.resolve(__dirname,'..')),subscriptions:[]});
 await cmds['hdlHoverZh.ip.editor'](ini);
 await handler({type:'ready'});
 assert.ok(messages[0].portable&&messages[0].apio);
 const save=()=>handler({type:'import',job});
 await save();assert.deepEqual(await fs.readdir(dir),['apio.ini']);
 confirm='添加';await save();
 const target=path.join(dir,'rtl/queue1/queue1.v');
 assert.match(await fs.readFile(target,'utf8'),/module queue1/);
 await save();assert.ok(messages.some(x=>x.error?.includes('已存在')));
 assert.equal(await fs.readFile(ini.fsPath,'utf8'),'[env:test]\n');
});
