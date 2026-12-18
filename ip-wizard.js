'use strict';
const {randomUUID} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {homedir} = require('node:os');

const catalog = [
  ['SP','单口 RAM','单端口读写'],
  ['SDP','简单双口 RAM','独立读写端口'],
  ['DP','真双口 RAM','两个端口均支持读写'],
  ['FIFO','同步 FIFO','单时钟 · 满空标志 · 占用计数'],
  ['MUL','无符号乘法器','寄存输出'],
  ['COUNTER','循环计数器','带使能']
].map(([kind,label,description])=>({kind,label,description}));
const reserved = new Set((`always and assign automatic begin buf bufif0 bufif1 case casex casez cell
cmos config deassign default defparam design disable edge else end endcase endconfig
endfunction endgenerate endmodule endprimitive endspecify endtable endtask event for
force forever fork function generate genvar highz0 highz1 if ifnone incdir include
initial inout input instance integer join large liblist library localparam macromodule
medium module nand negedge nmos nor noshowcancelled not notif0 notif1 or output parameter
pmos posedge primitive pull0 pull1 pulldown pullup pulsestyle_onevent pulsestyle_ondetect
rcmos real realtime reg release repeat rnmos rpmos rtran rtranif0 rtranif1 scalared
showcancelled signed small specify specparam strong0 strong1 supply0 supply1 table task
time tran tranif0 tranif1 tri tri0 tri1 triand trior trireg unsigned use vectored wait
wand weak0 weak1 while wire wor xnor xor uwire logic class package interface bit int
return enum struct typedef always_ff always_comb import export type byte string assert
program priority unique virtual var ref shortint longint static union inside final`).split(/\s+/));
function validName(name) {
  return typeof name==='string' && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name) && !reserved.has(name);
}
function validNumber(text,depth) {
  return /^[1-9]\d*$/.test(text) && (depth ? +text>=16 && +text<=16384 && !(+text & (+text-1)) : +text<=64);
}
function portable(job) {
  if (!validName(job.name) || !validNumber(String(job.width),false)) throw Error('无效的模块名或位宽');
  if (['MUL','COUNTER'].includes(job.kind)) return require('./portable-math').generateMath(job);
  if (!validNumber(String(job.depth),true)) throw Error('深度必须是 16 至 16384 之间的 2 的幂');
  if (job.kind==='FIFO') return require('./portable-fifo').generateFifo(job);
  if (['SP','DP','SDP'].includes(job.kind)) return require('./portable-ram').generateRam(job);
  throw Error('未知模块类型');
}

function registerWizard(v,ctx) {
  const win=v.window, ws=v.workspace, previews=new Map();
  function command(id,fn) {
    ctx.subscriptions.push(v.commands.registerCommand('hdlHoverZh.ip.'+id,async (...args)=>{
      try { return await fn(...args); }
      catch(e) { await win.showErrorMessage(e.code==='EEXIST'?'目标文件已存在，未覆盖。请另选文件名。':e.message); }
    }));
  }
  ctx.subscriptions.push(ws.registerTextDocumentContentProvider('hdl-gowin',{
    provideTextDocumentContent:uri=>previews.get(uri.toString())?.rtl
  }),ws.onDidCloseTextDocument(doc=>previews.delete(doc.uri.toString())));
  function current(uri) {
    const data=previews.get((uri || win.activeTextEditor?.document.uri)?.toString());
    if (!data) throw Error('请先打开 IP 预览。');
    return data;
  }
  async function preview(arg,name,result) {
    const uri=v.Uri.from({scheme:'hdl-gowin',path:'/'+name+'.v',query:randomUUID()});
    const base=arg?.scheme==='file' ? ((await fs.stat(arg.fsPath)).isDirectory()?arg:v.Uri.file(path.dirname(arg.fsPath))) :
      ws.workspaceFolders?.find(f=>f.uri.scheme==='file')?.uri;
    previews.set(uri.toString(),{...result,name,base});
    try {
      await win.showTextDocument(await ws.openTextDocument(uri),{preview:true});
    } catch(e) { previews.delete(uri.toString()); throw e; }
    win.setStatusBarMessage('IP 预览 · 点击编辑器右上角保存或复制例化模板',8000);
  }
  command('save',async uri=>{
    const {base,name,rtl}=current(uri);
    const target=await win.showSaveDialog({defaultUri:v.Uri.joinPath(base || v.Uri.file(homedir()),name+'.v'),filters:{Verilog:['v']}});
    if (!target) return;
    if (target.scheme!=='file' || !/\.v$/i.test(target.fsPath)) throw Error('请选择本机 .v 文件。');
    await fs.writeFile(target.fsPath,rtl,{flag:'wx'});
    await win.showTextDocument(target,{preview:false});
  });
  command('copy',async uri=>{
    await v.env.clipboard.writeText(current(uri).template);
    win.setStatusBarMessage('已复制 Verilog 例化模板',4000);
  });
  command('generate',async arg=>{
    const type=await win.showQuickPick(catalog,{title:'生成 Verilog IP',placeHolder:'选择模块 · 无需安装 Gowin IDE',matchOnDescription:true});
    if (!type) return;
    const {kind,label}=type;
    const input=(prompt,value,validateInput)=>win.showInputBox({title:label,prompt,value,validateInput});
    const name=await input('Verilog 模块名','ip_'+kind.toLowerCase(),s=>validName(s)?undefined:'请使用合法标识符，最多 63 字符，避开保留字');
    if (!name) return;
    const width=Number(await input('数据位宽（1 至 64）','8',s=>validNumber(s,false)?undefined:'请输入 1 至 64 之间的整数'));
    if (!width) return;
    let depth;
    if (!['COUNTER','MUL'].includes(kind)) {
      depth=Number(await input('深度（字）',kind==='FIFO'?'16':'512',s=>validNumber(s,true)?undefined:'请输入 16 至 16384 之间的 2 的幂'));
      if (!depth) return;
    }
    await preview(arg,name,portable({kind,name,width,depth}));
  });
  return preview;
}
module.exports={registerWizard,validName,portable,catalog};
