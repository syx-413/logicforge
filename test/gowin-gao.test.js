'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {gaoArgs,readCapture,boundAdapter,processSpec,capture,registerOfficial}=require('../gowin-gao');
const {parseDevices,nearbyProject,projectId,resolveTool,toolEnv,choosePart}=require('../gowin-tools');
const {runShell}=require('../gowin-ip');
const csv='gw2a18c-011,GW2A-LV18PG256C8/I7,GW2A,GW2A-18C,GW2A-18,C,PBGA256,LV,C8/I7\r\n';
const [part]=parseDevices(csv);
const output={append(){},appendLine(){}};
async function temp(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gao test-'));
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  return dir;
}
test('native viewer uses full part name, CLI separates base and version and never loads a bitstream',()=>{
  const file='/a path/$(bad)[x].rao';
  assert.deepEqual(gaoArgs(file,part),['-series','GW2A','-device','GW2A-18C','-dir','/a path','-gao',file]);
  const args=gaoArgs(file,part,'/dir name','FT2CH',21);
  assert.deepEqual(args,['-gao',file,'-cable','FT2CH','-device','GW2A-18','-device_version','C',
    '-stop_timeout','21','-out','/dir name/capture.gwd','/dir name/capture.vcd','/dir name/capture.csv','-report','/dir name/gao.json']);
  for (const bad of [['/test.fs'],['relative.rao'],['/test.gwd',part,'/x','FT2CH'],[file,part,'/x','wrong'],[file,part,'/x','FT2CH',0]]) assert.throws(()=>gaoArgs(...bad));
  assert.equal(gaoArgs(file,{...part,version:''},'/x','GWU2X')[7],'Default');
});
test('resolve nearby projects without guessing between multiple designs',async t=>{
  const dir=await temp(t),src=path.join(dir,'src','debug');
  await fs.mkdir(src,{recursive:true});
  const proj=path.join(dir,'design.gprj');
  await fs.writeFile(proj,'<Device pn="pn">gw2a18c-011</Device>');
  assert.equal(await nearbyProject(path.join(src,'top.rao')),proj);
  assert.equal(projectId(await fs.readFile(proj,'utf8')),part.id);
  await fs.writeFile(path.join(dir,'other.gprj'),'');
  assert.equal(await nearbyProject(path.join(src,'top.rao')),undefined);
  assert.equal(parseDevices('invalid\n'+csv).length,1);
});
test('replay automatically uses a unique project while live GAO always asks to confirm the device',async t=>{
  const root=await temp(t);
  await fs.mkdir(path.join(root,'data/device'),{recursive:true});
  await fs.writeFile(path.join(root,'data/device/device_info.csv'),csv);
  await fs.writeFile(path.join(root,'demo.gprj'),'<Device>'+part.id+'</Device>');
  let count=0;
  const v={workspace:{getConfiguration:()=>({inspect:()=>({globalValue:root})})},
    window:{showQuickPick(items){count++;return items[0];}}};
  const ctx={workspaceState:{get:()=>part.id,update(){}}};
  const pick=(name,replay)=>choosePart(v,ctx,{scheme:'file',fsPath:path.join(root,name)},{replay});
  assert.deepEqual(await pick('wave.GWD',true),part);
  assert.equal(count,0);
  await pick('live.rao',true);
  await pick('live.gao',false);
  await pick('wave.gwd',false);
  assert.equal(count,3);
  await fs.writeFile(path.join(root,'other.gprj'),'<Device>'+part.id+'</Device>');
  await pick('wave.gwd',true);
  assert.equal(count,4);
});
test('install path comes only from user settings',async t=>{
  const dir=await temp(t);
  await fs.mkdir(path.join(dir,'bin'));
  const file=path.join(dir,'bin','gw_sh');
  await fs.writeFile(file,'#!/bin/sh\n',{mode:0o700});
  const v={workspace:{getConfiguration:()=>({inspect:k=>({globalValue:k==='gowin.installDir'?dir:undefined,workspaceValue:'/untrusted'})})}};
  assert.equal(await resolveTool(v,'shellPath','gw_sh'),file);
  assert.equal(toolEnv(v).QT_QPA_PLATFORM,'minimal');
  assert.equal(toolEnv(v,true).QT_QPA_PLATFORM,'xcb');
});
test('FTDI helper only applies to one unambiguous interface A',async t=>{
  const dir=await temp(t);
  async function add(n) {
    const d=path.join(dir,n);
    await fs.mkdir(d);
    for (const [k,s] of Object.entries({idVendor:'0403',idProduct:'6010',busnum:'1',devnum:'25'})) await fs.writeFile(path.join(d,k),s+'\n');
    return d;
  }
  const dev=await add('1-2');
  await fs.mkdir(dev+':1.1/ttyUSB1',{recursive:true});
  assert.equal(await boundAdapter(dir),undefined);
  await fs.mkdir(dev+':1.0/ttyUSB0',{recursive:true});
  await fs.mkdir(path.join(dir,'ftdi_sio'));
  await fs.symlink(path.join(dir,'ftdi_sio'),dev+':1.0/driver');
  const adapter=await boundAdapter(dir);
  assert.deepEqual(adapter,{tty:'ttyUSB0',bus:'1',address:'25'});
  const tool='/opt/test/bin/gao_sh';
  const wrapped=processSpec(tool,['-gao','x.rao'],{LD_LIBRARY_PATH:'/opt/test/lib'},adapter);
  assert.equal(wrapped.env.LD_LIBRARY_PATH,undefined);
  assert.deepEqual(wrapped.args.slice(2),['1','25','ttyUSB0','/opt/test/lib',tool,'-gao','x.rao']);
  await add('1-3');
  assert.equal(await boundAdapter(dir),undefined);
  assert.equal(processSpec(tool,[],{}).tool,tool);
});
test('reports must confirm success and all three files for each core, ignoring symlinks',async t=>{
  const dir=await temp(t),report=path.join(dir,'gao.json');
  const save=results=>fs.writeFile(report,JSON.stringify({results}));
  await save([{status:'Error',error_code:'1',message:'unplugged'}]);
  await assert.rejects(readCapture(dir),/unplugged/);
  await save([{status:'Success',error_code:'0'}]);
  await assert.rejects(readCapture(dir),/未导出/);
  for (const core of [0,1]) for (const ext of ['csv','vcd','gwd']) {
    await fs.writeFile(path.join(dir,'capture_core'+core+'.'+ext),'data');
  }
  assert.equal((await readCapture(dir)).length,6);
  await fs.writeFile(path.join(dir,'capture_core2.csv'),'data');
  await fs.symlink(report,path.join(dir,'capture_core2.gwd'));
  await assert.rejects(readCapture(dir),/不完整/);
});
test('cancellation stops the child, releases listeners and does not report success',async t=>{
  const dir=await temp(t);
  let cancelled=false,disposed=false;
  const token={get isCancellationRequested(){return cancelled;},onCancellationRequested:fn=>{
    setImmediate(()=>{cancelled=true;fn();});
    return {dispose(){disposed=true;}};
  }};
  assert.equal(await capture({tool:process.execPath,args:['-e','setInterval(()=>{},500)']},dir,output,token,3000),undefined);
  assert.ok(disposed);
});
test('a vendor ERROR invalidates even a successful Tcl return code and completion marker',async t=>{
  const dir=await temp(t),file=path.join(dir,'test.js');
  await fs.writeFile(file,"console.log('ERROR (IP0003) : test');console.log('HDL_GOWIN_IP_COMMANDS_DONE');");
  const result=await runShell(process.execPath,file,dir,output);
  assert.equal(result.code,0);
  assert.equal(result.found,true);
  assert.equal(result.failed,true);
});
test('restricted workspaces cannot start external tools',async()=>{
  const commands=[],messages=[];
  registerOfficial({workspace:{isTrusted:false},commands:{registerCommand(id,cb){commands.push(cb);}},
    window:{showErrorMessage:msg=>messages.push(msg)}},{subscriptions:[]},output);
  for (const fn of commands) await fn();
  assert.equal(messages.length,commands.length);
  assert.ok(messages.every(s=>s.includes('可信工作区')));
});
test('old Tcl workbench redirects FIFO SC and catches a mismatched target before launching gw_sh',async t=>{
  const {checkIpc}=require('../gowin-ip');
  const dir=await temp(t),project=path.join(dir,'top.gprj'),ipc=path.join(dir,'x.ipc');
  await fs.writeFile(project,'<Device>gw2a18c-011</Device>');
  await fs.writeFile(ipc,'[General]\r\ntype=fifo_sc\r\nmodule=Demo\r\n');
  await assert.rejects(checkIpc(project,ipc),/官方 IP 核生成器/);
  await fs.writeFile(ipc,'[General]\ntype=sp\ntarget_device=gw2a18-002\n');
  await assert.rejects(checkIpc(project,ipc),/不同/);
  await fs.writeFile(ipc,'[General]\ntype=sp\ntarget_device=gw2a18c-011\n');
  await checkIpc(project,ipc);
});
