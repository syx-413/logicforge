'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
const {validName} = require('./ip-wizard');
const {tclWord} = require('./gowin-ip-model');

const common = ['fifo_sc','fifo','fifo_sc_hs','fifo_hs','sp','sdp','dp','rom','ram16s','ram16sdp','rom16'];
const rank = id => common.includes(id) ? common.indexOf(id) : common.length;
const fallback = '建议使用命令「Gowin 官方 IP 核生成器」。';

async function catalog(root, part) {
  const dir = path.join(root,'ipcore');
  const items = new Map();
  for (const folder of await fs.readdir(dir,{withFileTypes:true})) {
    if (!folder.isDirectory()) continue;
    const sub = path.join(dir,folder.name);
    for (const file of await fs.readdir(sub)) {
      if (!file.endsWith('.ipspec')) continue;
      const xml = await fs.readFile(path.join(sub,file),'utf8');
      if (!/<option\b[^>]*\btclcommand\s*=\s*"[^"]+"/i.test(xml)) continue;
      const tag = xml.match(/<ip\s[^>]*>/i)?.[0] || '';
      const id = tag.match(/\bid\s*=\s*"(\w+)"/i)?.[1];
      if (!id) continue;
      const supported = new Map();
      for (const [,flag,key] of xml.matchAll(/<device\s+supported\s*=\s*"(true|false)"\s*>\s*([\w-]+)-\*\s*<\/device>/gi))
        supported.set(key,flag.toLowerCase()==='true');
      if (!(supported.get(part.device) ?? supported.get(part.series))) continue;
      const label = tag.match(/\blabel\s*=\s*"([^"]+)"/i)?.[1] || id;
      items.set(id,{id,label,description:folder.name+' · '+id});
    }
  }
  return [...items.values()].sort((a,b)=>rank(a.id)-rank(b.id)||a.label.localeCompare(b.label));
}

async function createConfig(tool,env,part,id,name) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'hdl-ipc-'));
  try {
    const version = part.version ? ' -device_version '+tclWord(part.version) : '';
    const script = [
      'if {[catch {',
      '  create_project -name ipc_project -dir [pwd] -pn '+tclWord(part.label)+version,
      '  create_ipc -name '+tclWord(id)+' -module_name '+name+' -language Verilog -file_name '+name,
      '} err]} {puts stderr "FAILED: $err"; exit 1}',
      'puts "IPC_CREATED"', 'exit 0',''
    ].join('\n');
    await fs.writeFile(path.join(dir,'create.tcl'),script);
    const result = await execFile(tool,['create.tcl'],{cwd:dir,env,timeout:60000})
      .catch(err=>({stdout:err.stdout,stderr:err.stderr,error:err}));
    const log = [result.stdout,result.stderr].join('\n');
    const message = log.match(/^\s*(?:ERROR|FATAL|FAILED)\b.*$/im)?.[0]?.trim();
    if (result.error || message || !/^IPC_CREATED\s*$/m.test(log))
      throw Error(message || result.error?.message || log.trim().slice(-500) || 'gw_sh 未确认完成');
    const ipc = await fs.readFile(path.join(dir,'ipc_project','src',name,name+'.ipc'));
    const fields = Object.fromEntries([...ipc.toString().matchAll(/^([\w]+)=([^\r\n]*)/gm)].map(m=>[m[1],m[2]]));
    if (fields.module!==name || fields.type!==id || fields.target_device!==part.id || fields.file!==name)
      throw Error('配置中的器件、类型或模块名与选择不符');
    return ipc;
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
}

async function createIpc(v,ctx,arg,{root,tool,env,choosePart}) {
  if (!v.workspace.isTrusted) throw Error('请先信任工作区再创建 Gowin IP。');
  const part = await choosePart(arg);
  if (!part) return;
  const win = v.window;
  const items = await catalog(root,part).catch(e=>{throw Error('无法读取 IP 目录：'+e.message+'。'+fallback);});
  if (!items.length) throw Error(part.device+' 没有可通过 Tcl 配置的 IP。'+fallback);
  const item = await win.showQuickPick(items,{title:'新建 Gowin IP · '+part.device,matchOnDescription:true,placeHolder:'选择 IP 类型'});
  if (!item) return;
  const name = await win.showInputBox({title:'Verilog 模块名',value:'ip_'+item.id,
    validateInput:s=>validName(s)?undefined:'请输入合法标识符，最多 63 个字符，避开保留字'});
  if (!name) return;
  if (!validName(name)) throw Error('模块名无效');
  const folders = await win.showOpenDialog({title:'选择输出父目录，将新建 '+name+' 子目录',
    canSelectFiles:false,canSelectFolders:true,canSelectMany:false,
    defaultUri:arg?.scheme==='file' ? ((await fs.stat(arg.fsPath)).isDirectory()?arg:v.Uri.file(path.dirname(arg.fsPath)))
      : v.workspace.workspaceFolders?.find(f=>f.uri.scheme==='file')?.uri});
  if (!folders?.length) return;
  if (folders[0].scheme!=='file') throw Error('请选择本机目录。');
  const dest = path.join(folders[0].fsPath,name);
  const target = path.join(dest,name+'.ipc');
  await fs.mkdir(dest).catch(e=>{
    if (e.code==='EEXIST') throw Error('路径已存在，未覆盖：'+dest);
    throw e;
  });
  try {
    const ipc = await win.withProgress({location:v.ProgressLocation.Notification,title:'创建 '+name+'.ipc'},
      ()=>createConfig(tool,env,part,item.id,name))
      .catch(e=>{throw Error('创建 '+item.label+' 配置失败：'+e.message+'。'+fallback);});
    await fs.writeFile(target,ipc,{flag:'wx'});
    return target;
  } catch(e) {
    await fs.rmdir(dest).catch(()=>{});
    throw e;
  }
}
module.exports = {createIpc,catalog};
