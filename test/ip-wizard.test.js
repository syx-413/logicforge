'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {registerWizard,catalog,portable}=require('../ip-wizard');
const {ipcModule,tclWord}=require('../gowin-ip-model');

test('IPC uses General.module and braces cannot escape Tcl catch',()=>{
  assert.equal(ipcModule('\uFEFF[General]\r\nfile=other\r\nmodule=Gowin_rPLL\r\n[Config]\r\nmodule=x'),'Gowin_rPLL');
  assert.equal(ipcModule('[Config]\nmodule=x'),'');
  assert.equal(tclWord('} {'),'"\\} \\{"');
});
test('portable catalog validates identifiers, width and depth',()=>{
  const base={kind:'SP',width:8,depth:16,name:'demo'};
  for(const {kind} of catalog) {
    const result=portable({...base,kind});
    assert.match(result.rtl,/module demo /);
    assert.match(result.template,/demo /);
  }
  for (const change of [{name:'module'},{name:'bad#'},{width:65},{depth:33},{kind:'PLL'}])
    assert.throws(()=>portable({...base,...change}));
});
test('standalone VS Code command previews, copies, saves and protects existing files',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ip-test-'));
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const commands={},errors=[];
  let provider,doc,copied;
  const file=fsPath=>({fsPath,scheme:'file'});
  const target=file(path.join(dir,'test.v'));
  const v={
    Uri:{from:x=>({...x,toString:()=>x.query}),file,joinPath:(b,s)=>file(path.join(b.fsPath,s))},
    commands:{registerCommand:(id,fn)=>{commands[id]=fn;}},
    env:{clipboard:{writeText:s=>{copied=s;}}},
    workspace:{isTrusted:false,registerTextDocumentContentProvider:(_,p)=>{provider=p;},
      onDidCloseTextDocument(){},openTextDocument:uri=>({uri,text:provider.provideTextDocumentContent(uri)})},
    window:{showQuickPick:items=>items.find(x=>x.kind==='FIFO'),showInputBox:o=>o.value,
      showTextDocument:d=>{if(d.uri)doc=d;},setStatusBarMessage(){},showSaveDialog:()=>target,
      showErrorMessage:m=>errors.push(m)}
  };
  registerWizard(v,{subscriptions:[]});
  await commands['hdlHoverZh.ip.generate'](file(dir));
  assert.match(doc.text,/module ip_fifo/);
  await commands['hdlHoverZh.ip.copy'](doc.uri);
  assert.match(copied,/ip_fifo/);
  await commands['hdlHoverZh.ip.save'](doc.uri);
  assert.equal(await fs.readFile(target.fsPath,'utf8'),doc.text);
  await commands['hdlHoverZh.ip.save'](doc.uri);
  assert.deepEqual(errors,['目标文件已存在，未覆盖。请另选文件名。']);
});
