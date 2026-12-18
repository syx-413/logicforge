'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {promisify} = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const rootDefault = '/opt/gowin-eda-ide';
const types = {
  SP: ['单口 RAM', 'RAM_SP/sp'],
  SDP: ['简单双口 RAM · A 写 B 读', 'RAM_SDPB/sdpb'],
  DP: ['真双口 RAM · 两端均可读写', 'RAM_DPB/dpb']
};

async function devices(root, kind) {
  const spec = await fs.readFile(path.join(root,'ipcore',types[kind][1]+'.ipspec'),'utf8');
  const support = Array.from(spec.matchAll(/<device supported="true">([\w-]+)-\*<\/device>/g), m=>m[1]);
  const csv = await fs.readFile(path.join(root,'data/device/device_package.csv'),'utf8');
  return csv.split(/\r?\n/).flatMap(line=>{
    const [id,label,series,device,pkg] = line.split(',');
    if (![id,label,series,device,pkg].every(x=>x && /^[\w./+-]+$/.test(x))) return [];
    if (!support.some(s=>device===s || series===s)) return [];
    return [{id,label,series,device,pkg,description:device+' · '+pkg+' · '+id}];
  });
}

const {validName,registerWizard}=require('./ip-wizard');
function config({kind,part,name,width,depth},dir) {
  if (!Object.hasOwn(types,kind) || !validName(name) ||
      ![1,2,4,8,16,32].includes(width) || !Number.isInteger(depth) ||
      depth<16 || depth>16384 || (depth & (depth-1))) throw Error('RAM 参数无效');
  const options = {
    series:part.series, device:part.device, package:part.pkg, part_number:part.label,
    mod_name:name, file_name:name, path:dir+'/', type:'RAM_'+kind, file_type:'vlg',
    bram_b:true, reset_mode:'sync'
  };
  for (const suffix of kind==='SP'?['']:['_0','_1']) {
    options['depth'+suffix]=depth;
    options['width'+suffix]=width;
  }
  for (const suffix of kind==='DP'?['_0','_1']:['']) {
    options['read_mode'+suffix]='bypass';
    if (kind!=='SDP') options['write_mode'+suffix]='normal';
  }
  return Object.entries(options).map(([key,value])=>'-'+key+' '+value+'\n').join('');
}

async function generate(root, job) {
  const dir = await fs.mkdtemp('/tmp/hdl-modgen-');
  try {
    await fs.writeFile(path.join(dir,'ram.mod'),config(job,dir));
    const {stdout,stderr} = await execFile(path.join(root,'bin/GowinModGen'),['-do','ram.mod'],
      {cwd:dir,timeout:30000,env:{...process.env,LD_LIBRARY_PATH:path.join(root,'lib')}});
    if (!stdout.includes('MG0007') || /error\s*\(/i.test(stdout+stderr)) throw Error(stdout+stderr || '生成失败');
    const read = suffix=>fs.readFile(path.join(dir,job.name+suffix),'utf8');
    const rtl = await read('.v'), template = await read('_tmp.v');
    if (!rtl.includes('module '+job.name+' ') || !template.includes(job.name+' your_instance_name'))
      throw Error('生成结果与所选模块不一致');
    return {rtl,template};
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
}

function registerNative(v,ctx) {
  const win = v.window, ws = v.workspace;
  const preview=registerWizard(v,ctx);
  async function wizard(arg) {
    if (!ws.isTrusted) throw Error('请在可信工作区中运行 GowinModGen。');
    const root = ws.getConfiguration('hdlHoverZh').inspect('gowin.installDir')?.globalValue?.trim() || rootDefault;
    if (!path.isAbsolute(root)) throw Error('请将 gowin.installDir 设置为安装目录的绝对路径。');
    const pick = (items,placeHolder)=>win.showQuickPick(items,{title:'Gowin IP 生成器',placeHolder,matchOnDescription:true});
    const type = await pick(Object.entries(types).map(([kind,[label]])=>({kind,label,description:kind})),'选择 Block RAM 类型');
    if (!type) return;
    const {kind} = type;
    const parts = await devices(root,kind);
    if (!parts.length) throw Error('未找到可用器件，请检查安装目录和 IP 规格文件。');
    let preferred = ctx.workspaceState.get('gowin.device');
    if (arg?.scheme==='file' && /\.gprj$/i.test(arg.fsPath)) {
      const xml = await fs.readFile(arg.fsPath,'utf8');
      preferred = xml.match(/<Device\b[^>]*>\s*([\w-]+)\s*<\/Device>/i)?.[1];
      if (!parts.some(p=>p.id===preferred)) throw Error('工程器件不在此 IP 的支持列表中。');
    }
    parts.sort((a,b)=>Number(b.id===preferred)-Number(a.id===preferred));
    const part = await pick(parts,'搜索器件料号，核对型号后缀和封装');
    if (!part) return;
    const name = await win.showInputBox({title:'Verilog 模块名',value:'gowin_'+kind.toLowerCase(),
      validateInput:s=>validName(s)?undefined:'使用字母或下划线开头的标识符，最多 63 个字符，避开保留字'});
    if (!name) return;
    const width = Number(await pick(['8','16','32','4','2','1'],'数据位宽（bit）'));
    if (!width) return;
    const depth = Number(await pick(['512','1024','2048','4096','8192','16384','256','128','64','32','16'],'地址深度（字）'));
    if (!depth) return;
    const result = await win.withProgress({location:v.ProgressLocation.Notification,
      title:'GowinModGen · '+part.device+' · '+width+' × '+depth},()=>generate(root,{kind,part,name,width,depth}));
    await ctx.workspaceState.update('gowin.device',part.id);
    await preview(arg,name,result);
  }
  ctx.subscriptions.push(v.commands.registerCommand('hdlHoverZh.gowin.generate',arg=>
    wizard(arg).catch(e=>win.showErrorMessage(e.code==='EEXIST'?'目标已存在，未覆盖。':e.message))));
}
module.exports={devices,generate,config,registerNative};
