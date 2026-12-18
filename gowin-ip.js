'use strict';
const {randomBytes}=require('node:crypto');
const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const {resolveTool,toolEnv,projectId}=require('./gowin-tools');
const {registerOfficial,launchIde}=require('./gowin-gao');
const os=require('node:os');
const path=require('node:path');
const {script,ipcInfo}=require('./gowin-ip-model');

const outputName='HDL · Gowin';
const allowed=(uri,ext)=>uri?.scheme==='file'&&path.extname(uri.fsPath).toLowerCase()==='.'+ext;
function runShell(exe,file,cwd,output,env=process.env) {
  return new Promise((resolve,reject)=>{
    const p=spawn(exe,[file],{cwd,env,shell:false,stdio:['ignore','pipe','pipe']});
    let found=false,failed=false;
    for(const stream of [p.stdout,p.stderr]){
      let buffer='';
      stream.setEncoding('utf8');
      stream.on('data',line=>{
        output.append(line);
        buffer+=line;
        if(stream===p.stdout && /^HDL_GOWIN_IP_COMMANDS_DONE\s*$/m.test(buffer))found=true;
        if(/^\s*(?:ERROR|FATAL|FAILED)\b/im.test(buffer))failed=true;
        buffer=buffer.slice(-256);
      });
    }
    p.once('error',reject);
    p.once('close',(code,signal)=>resolve({code,signal,found,failed}));
  });
}
// V1.9.12.04 can crash in read_ipc on its own FIFO SC output.
// The official IP Customization window reads the same files correctly.
const fifoNote='单时钟 FIFO 请点上方「官方 IP 核生成器」查看、修改和生成。当前高云版本的 read_ipc 读取此类型可能异常退出。';
async function readHeader(file){
  const handle=await fs.open(file,'r');
  try {
    const {buffer,bytesRead}=await handle.read(Buffer.alloc(16384),0,16384,0);
    return ipcInfo(buffer.toString('utf8',0,bytesRead));
  } finally {await handle.close();}
}
async function checkIpc(project,ipc){
  const info=await readHeader(ipc);
  if(info.type==='fifo_sc')throw Error(fifoNote);
  const device=projectId(await fs.readFile(project,'utf8'));
  if(device && info.device && device!==info.device)
    throw Error('所选工程器件 '+device+' 和 IP 器件 '+info.device+' 不同，请核对。');
}
function markup(w,vscode,assets) {
  const nonce=randomBytes(16).toString('hex');
  const url=file=>w.asWebviewUri(vscode.Uri.joinPath(assets,file));
  return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src '+w.cspSource+'; script-src \'nonce-'+nonce+'\';">'+
    '<link rel="stylesheet" href="'+url('ui.css')+'"><link rel="stylesheet" href="'+url('gowin-ip.css')+'"><title>Gowin IP 工作台</title></head><body>'+
    '<div class="page">'+
    '<header class="topbar"><div class="topbar-title"><div class="eyebrow-row"><span class="eyebrow">GOWIN · TOOLCHAIN</span><span class="pill pill-mono">Linux 官方工具</span></div>'+
    '<h1>Gowin IP 工作台</h1><p class="sub">通过本机 Gowin 工具读取配置、打开官方参数窗口或通过 Tcl 生成 IP。</p></div>'+
    '<div class="actions"><button type="button" id="tools" class="ghost">检测工具</button><button type="button" id="ide" class="primary">打开 Gowin IDE</button></div></header>'+
    '<section class="tool-strip" id="toolStrip" aria-label="本机工具检测状态"></section>'+
    '<section class="quick-grid" aria-label="官方工具快捷入口">'+
    '<button type="button" class="quick-card" id="official"><span class="quick-tag">GUI</span><strong>官方 IP 核生成器</strong><span class="hint">在 gw_ide 中浏览完整厂商 IP 目录</span></button>'+
    '<button type="button" class="quick-card" id="create"><span class="quick-tag">IPC</span><strong>新建官方 IP 配置</strong><span class="hint">按器件筛选并生成新 .ipc 配置</span></button>'+
    '<button type="button" class="quick-card" id="native"><span class="quick-tag">BSRAM</span><strong>直接生成 Block RAM</strong><span class="hint">免工程直接调用 GowinModGen</span></button>'+
    '<button type="button" class="quick-card" id="analyzer"><span class="quick-tag">GAO</span><strong>GAO 逻辑分析仪</strong><span class="hint">启动官方实板在线调试与波形窗口</span></button>'+
    '</section>'+
    '<main class="split-even gowin-main">'+
    '<section class="card"><div class="card-head"><h2>工程与 IP 配置（Tcl 流程）</h2><span class="pill pill-mono">gw_sh</span></div>'+
    '<div class="field"><label for="project">Gowin 工程 (.gprj)</label><div class="pick-row"><input id="project" type="text" readonly placeholder="请选择 .gprj 工程文件"><button type="button" id="projectPick" class="ghost sm">浏览…</button></div></div>'+
    '<div class="field"><label for="ipc">IP 配置 (.ipc)</label><div class="pick-row"><input id="ipc" type="text" readonly placeholder="请选择 .ipc 配置文件"><button type="button" id="ipcPick" class="ghost sm">浏览…</button></div></div>'+
    '<div class="field"><label for="module">Module Name</label><input id="module" type="text" placeholder="FIFO_Top" autocomplete="off" spellcheck="false" maxlength="96"></div>'+
    '<div id="ipcNote" class="callout callout-warn" hidden></div>'+
    '<div class="field"><label for="values">可选：覆盖属性（每行填写 名称=值）</label>'+
    '<textarea rows="4" id="values" maxlength="12000" spellcheck="false" placeholder="例如 Data_Width=8（请先用读取参数确认支持的名称和取值）"></textarea></div>'+
    '<div class="actions"><button type="button" id="inspect" class="ghost">预览 · 读取参数</button><button type="button" id="write_tcl" class="ghost">预览 · 导出 IP Tcl</button><button type="button" id="generate" class="primary">预览 · 生成 IP</button></div></section>'+
    '<section class="card tcl-card"><div class="card-head"><h2>Tcl 脚本预览</h2><button type="button" id="run" class="primary sm" disabled>运行预览</button></div>'+
    '<div id="status" class="status-banner" role="status" aria-live="polite">选择工程和 .ipc 后，建议先预览「读取参数」。</div>'+
    '<pre id="preview" class="code" tabindex="0"></pre></section></main></div>'+
    '<script nonce="'+nonce+'" src="'+url('gowin-ip.js')+'"></script></body></html>';
}

function registerGowin(vscode,context) {
  require('./gowin-native').registerNative(vscode,context);
  let panel,currentPick;
  const win=vscode.window,ws=vscode.workspace;
  const assets=vscode.Uri.joinPath(context.extensionUri,'web');
  const output=win.createOutputChannel(outputName);
  context.subscriptions.push(output);
  registerOfficial(vscode,context,output);
  require('./ip-editor').registerEditor(vscode,context);
  require('./wave').registerWave(vscode,context);
  require('./vapor').registerVapor(vscode,context);
  require('./sidebar').registerSidebar(vscode,context);
  const exe=name=>resolveTool(vscode,name+'Path',name==='shell'?'gw_sh':'gw_ide');
  async function open(arg){
    if(process.platform!=='linux'){await win.showWarningMessage('这版 Gowin 工作台只接入 Linux 上的 gw_ide 和 gw_sh。');return;}
    if(panel){panel.reveal();if(allowed(arg,'gprj')||allowed(arg,'ipc'))currentPick?.(arg);return;}
    let project=allowed(arg,'gprj')?arg:undefined;
    let ipc=allowed(arg,'ipc')?arg:undefined;
    let approved,running=false;
    panel=win.createWebviewPanel('hdlHoverZh.gowin','Gowin IP 工作台',vscode.ViewColumn.Beside,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[assets]});
    const view=panel.webview;
    const send=(data)=>view.postMessage(data);
    async function inputs(){
      const selected=ipc;
      const info=selected?await readHeader(selected.fsPath).catch(()=>({})):{};
      if(selected===ipc)send({type:'inputs',project:project?.fsPath??'',ipc:ipc?.fsPath??'',
        moduleName:info.moduleName,note:info.type==='fifo_sc'?fifoNote:''});
    }
    currentPick=uri=>{if(running)return;if(allowed(uri,'gprj'))project=uri;if(allowed(uri,'ipc'))ipc=uri;approved=undefined;inputs();};
    async function assertFiles(){
      if(!project||!ipc) throw Error('请先选择 Gowin 工程和 .ipc。');
      for(const uri of [project,ipc]){
        if(!(await fs.stat(uri.fsPath)).isFile())throw Error('无法读取：'+uri.fsPath);
      }
      await checkIpc(project.fsPath,ipc.fsPath);
    }
    const receiver=view.onDidReceiveMessage(async m=>{
      if(!m||typeof m!=='object'||running)return;
      try {
        if(m.type==='ready'){
          inputs();
          const names=['gw_ide','gw_sh','gao_analyzer','gao_sh'];
          const checks=await Promise.allSettled([exe('ide'),exe('shell'),resolveTool(vscode,null,'gao_analyzer'),resolveTool(vscode,null,'gao_sh')]);
          send({type:'tools',items:checks.map((item,i)=>({name:names[i],ok:item.status==='fulfilled',detail:item.status==='fulfilled'?item.value:item.reason.message}))});
          return;
        }
        if(m.type==='pick'){
          const ext=m.kind==='project'?'gprj':m.kind==='ipc'?'ipc':null;
          if(!ext)return;
          const found=await win.showOpenDialog({canSelectMany:false,canSelectFiles:true,filters:{[ext.toUpperCase()]:[ext]},defaultUri:project?vscode.Uri.file(path.dirname(project.fsPath)):ws.workspaceFolders?.[0]?.uri});
          if(allowed(found?.[0],ext))currentPick?.(found[0]);
          return;
        }
        if(m.type==='official'){await vscode.commands.executeCommand('hdlHoverZh.gowin.official',ipc||project);return;}
        if(m.type==='create'){await vscode.commands.executeCommand('hdlHoverZh.gowin.create',project);return;}
        if(m.type==='analyzer'){await vscode.commands.executeCommand('hdlHoverZh.gao.open',project);return;}
        if(m.type==='native'){await vscode.commands.executeCommand('hdlHoverZh.gowin.generate',project);return;}
        if(m.type==='tools'){
          const names=['gw_ide','gw_sh','gao_analyzer','gao_sh'];
          const checks=await Promise.allSettled([exe('ide'),exe('shell'),
            resolveTool(vscode,null,'gao_analyzer'),resolveTool(vscode,null,'gao_sh')]);
          const items=checks.map((item,i)=>({name:names[i],ok:item.status==='fulfilled',detail:item.status==='fulfilled'?item.value:item.reason.message}));
          send({type:'tools',items});
          const okCount=items.filter(x=>x.ok).length;
          send({type:'status',message:`已检测本机工具：${okCount}/${items.length} 可用（悬停上方状态胶囊查看路径；未检查许可证与硬件）。`});
          return;
        }
        if(m.type==='ide'){
          if(!ws.isTrusted)throw Error('请在可信工作区中启动 Gowin IDE。');
          await launchIde(vscode,output,project,false);
          send({type:'status',message:'已启动 Gowin IDE。'});
          return;
        }
        if(m.type==='preview'){
          approved=undefined;
          const selection={project,ipc};
          await assertFiles();
          if(selection.project!==project||selection.ipc!==ipc)return;
          const moduleName=typeof m.module==='string'?m.module.trim():'';
          const tclOut=m.mode==='write_tcl'?path.join(path.dirname(ipc.fsPath),(moduleName||'ip')+'_repro.tcl'):undefined;
          const text=script({project:project.fsPath,ipc:ipc.fsPath,moduleName,values:m.values,mode:m.mode,tclOut});
          approved={id:randomBytes(16).toString('hex'),text,mode:m.mode,moduleName,project:project.fsPath,ipc:ipc.fsPath,tclOut};
          send({type:'preview',seq:m.seq,id:approved.id,text,mode:m.mode});
          return;
        }
        if(m.type==='run'){
          if(!approved||m.id!==approved.id)throw Error('预览已失效，请重新预览。');
          if(!ws.isTrusted)throw Error('受限模式不能运行 Gowin。请在你信任的工作区中使用。');
          const job=approved;approved=undefined;running=true;
          send({type:'busy'});
          try{
            if(job.mode==='generate'){
              const ok=await win.showWarningMessage('生成 '+job.moduleName+' 可能写入工程目录并添加 IP 文件。不会使用 -force。',{modal:true,detail:job.project},'生成 IP');
              if(ok!=='生成 IP'){send({type:'status',message:'已取消，没有运行。'});return;}
            }
            await assertFiles();
            const tool=await exe('shell'), temp=await fs.mkdtemp(path.join(os.tmpdir(),'hdl-gowin-ip-'));
            try{
              const file=path.join(temp,'ipflow.tcl');
              await fs.writeFile(file,job.text,{mode:0o600,flag:'wx'});
              output.clear();output.show(true);
              output.appendLine('工程：'+job.project+'\nIPC：'+job.ipc+'\n工具：'+tool+'\n');
              const result=await runShell(tool,file,path.dirname(job.project),output,toolEnv(vscode));
              if(result.signal==='SIGSEGV')throw Error('当前高云命令行工具异常退出。请用「官方 IP 核生成器」打开配置。');
              if(result.failed)throw Error('高云工具报告错误，生成文件可能使用了默认参数。请检查输出。');
              if(result.code!==0||!result.found)throw Error('Gowin 没有确认 Tcl 完成（退出 '+(result.signal??result.code)+'）。请查看「'+outputName+'」输出。');
              send({type:'status',message:job.mode==='inspect'?'已运行 report_property，属性列表在「'+outputName+'」输出。':job.mode==='write_tcl'?'已导出 IP 脚本至 '+job.tclOut:'Tcl 命令执行完毕。请检查输出和工程内生成的文件。'});
            }finally{await fs.rm(temp,{recursive:true,force:true});}
          }finally{running=false;send({type:'idle'});}
        }
      }catch(e){send({type:'error',seq:m.seq,message:e instanceof Error?e.message:String(e)});}
    });
    panel.onDidDispose(()=>{receiver.dispose();panel=undefined;currentPick=undefined;});
    view.html=markup(view,vscode,assets);
  }
  context.subscriptions.push(vscode.commands.registerCommand('hdlHoverZh.gowin.open',open));
  context.subscriptions.push({dispose(){panel?.dispose();}});
}
module.exports={registerGowin,resolveTool,runShell,checkIpc};
