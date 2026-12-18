'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {catalog,createIpc} = require('../gowin-ip-create');
const part = {label:'GW2A-LV18QN88A6',series:'GW2A',device:'GW2A-18C',id:'gw2a18c-000',version:'C'};
function mock(root,id) {
  return {workspace:{isTrusted:true},ProgressLocation:{Notification:1},window:{
    showQuickPick:async items=>items.find(i=>i.id===id),showInputBox:async ()=>'Test_'+id,
    showOpenDialog:async ()=>[{scheme:'file',fsPath:root}],withProgress:async (_,fn)=>fn()
  }};
}

test('IPC filters specs, validates output, never overwrites files or runs generation',async t=>{
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'test-ipc-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const sub = path.join(root,'ipcore','FIFO');
  await fs.mkdir(sub,{recursive:true});
  for (const [id,model] of [['fifo','GW2A'],['sp','GW1N'],['pll','GW2A']])
    await fs.writeFile(path.join(sub,id+'.ipspec'),'<ip id="'+id+'"></ip><device supported="true">'+model+'-*</device>'+(id==='pll'?'':'<option tclcommand="Depth"/>'));
  assert.deepEqual((await catalog(root,part)).map(i=>i.id),['fifo']);
  const tool = path.join(root,'dummy');
  const opts = {root,tool,env:process.env,choosePart:async ()=>part};
  const run = ()=>createIpc(mock(root,'fifo'),{},null,opts);
  await fs.writeFile(tool,'#!/bin/sh\necho "ERROR: bad spec"\necho IPC_CREATED\n',{mode:0o700});
  await assert.rejects(run,/bad spec.*Gowin 官方 IP 核生成器/);
  await fs.writeFile(tool,`#!/bin/sh
set -e
if grep generate_target "$1"; then exit 1; fi
grep -q 'create_ipc -name "fifo"' "$1"
mkdir -p ipc_project/src/Test_fifo
cat > ipc_project/src/Test_fifo/Test_fifo.ipc <<END
[General]
module=Test_fifo
type=fifo
file=Test_fifo
target_device=gw2a18c-000
END
echo IPC_CREATED
`);
  const target = await run();
  assert.equal(target,path.join(root,'Test_fifo','Test_fifo.ipc'));
  await assert.rejects(run,/已存在/);
  assert.match(await fs.readFile(target,'utf8'),/module=Test_fifo/);
});

test('installed Gowin GW2A-18C IPC smoke test',{skip:process.env.TEST_GOWIN_IPC!=='1'},async t=>{
  const root='/opt/gowin-eda-ide';
  const dest=await fs.mkdtemp(path.join(os.tmpdir(),'test-ipc-'));
  t.after(()=>fs.rm(dest,{recursive:true,force:true}));
  const env={...process.env,LD_LIBRARY_PATH:root+'/lib',QT_QPA_PLATFORM:'minimal'};
  delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;
  for (const id of ['fifo','fifo_sc','fifo_hs','fifo_sc_hs','sp','dp','sdp','rom','revised_sp','revised_dp','ram16s','ram16sdp','rom16']) {
    const output=await createIpc(mock(dest,id),{},null,{root,tool:root+'/bin/gw_sh',env,choosePart:async()=>part});
    assert.equal(output,path.join(dest,'Test_'+id,'Test_'+id+'.ipc'));
  }
});
