'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {installDir,resolveTool,toolEnv,choosePart,config}=require('./gowin-tools');
const {createIpc}=require('./gowin-ip-create');
const {createRao}=require('./gao-create');

const python='/usr/bin/python3';
const captureExt=/\.(gao|rao)$/i;
const viewExt=/\.(gao|rao|gwd)$/i;
const filePath=arg=>arg?.scheme==='file'?arg.fsPath:undefined;
const cables=['FT2CH','GWU2X','WINUSB'];
const allFormats=['gwd','vcd','csv','prn'];

function validTimeout(n) {
  return typeof n==='number' && Number.isFinite(n) && n>0 && n<=3600 && Math.round(n*1000)===n*1000;
}

function gaoArgs(file,part,dir,cable,seconds=30,opts={}) {
  if (!path.isAbsolute(file) || !viewExt.test(file)) throw Error('请指定本机 .gao、.rao 或 .gwd。');
  if (!dir) return ['-series',part.series,'-device',part.device,'-dir',path.dirname(file),'-gao',file];
  if (!captureExt.test(file) || !cables.includes(cable) || !path.isAbsolute(dir) || !validTimeout(seconds))
    throw Error('采集参数无效。');
  const {location,forceTriggerTimeout,autoRun,overwrite=false,formats=['gwd','vcd','csv']}=opts||{};
  if (!Array.isArray(formats) || !formats.length || formats.some(f=>!allFormats.includes(f)) ||
      new Set(formats).size!==formats.length)
    throw Error('导出格式仅支持 gwd、vcd、csv、prn 且至少选一项。');
  if (location!==undefined && location!=='' && !/^\d+$/.test(String(location)))
    throw Error('下载器 location 应为非负整数（SUG114 §5.2.6）。');
  if (forceTriggerTimeout!==undefined && autoRun!==undefined)
    throw Error('-force_trigger_timeout 与 -auto_run 互斥，不能同时启用（SUG114 §5.2.10）。');
  if (forceTriggerTimeout!==undefined) {
    if (!validTimeout(forceTriggerTimeout) || forceTriggerTimeout>seconds)
      throw Error('强制触发超时必须大于 0 且不超过总超时（最多 3 位小数）。');
  }
  if (autoRun!==undefined && (!Number.isInteger(autoRun) || autoRun<1 || autoRun>999))
    throw Error('自动循环采集次数应为 1 至 999 的正整数。');
  const args=['-gao',file,'-cable',cable];
  if (location!==undefined && location!=='') args.push('-location',String(location));
  args.push('-device',part.base,'-device_version',part.version || 'Default');
  if (forceTriggerTimeout!==undefined) args.push('-force_trigger_timeout',String(forceTriggerTimeout));
  args.push('-stop_timeout',String(seconds));
  if (autoRun!==undefined) args.push('-auto_run',String(autoRun));
  args.push('-out',...formats.map(ext=>path.join(dir,'capture.'+ext)));
  args.push('-report',path.join(dir,'gao.json'));
  if (overwrite) args.push('-overwrite');
  return args;
}

// Match only interface A on one unambiguous FT2232. Do not unload a driver
// system-wide or touch the independent UART on interface B.
async function boundAdapter(base='/sys/bus/usb/devices') {
  const read=async(d,k)=>(await fs.readFile(path.join(d,k),'utf8')).trim();
  const devices=[];
  for (const entry of await fs.readdir(base).catch(()=>[])) {
    if (!/^\d+-[\d.]+$/.test(entry)) continue;
    const dev=path.join(base,entry);
    try {
      if (await read(dev,'idVendor')==='0403' && await read(dev,'idProduct')==='6010') devices.push(dev);
    } catch { /* device removed during enumeration */ }
  }
  if (devices.length!==1) return;
  const dev=devices[0], iface=dev+':1.0';
  const tty=(await fs.readdir(iface).catch(()=>[])).find(x=>/^ttyUSB\d+$/.test(x));
  if (!tty || path.basename(await fs.realpath(path.join(iface,'driver')).catch(()=>''))!=='ftdi_sio') return;
  return {tty,bus:await read(dev,'busnum'),address:await read(dev,'devnum')};
}

async function prepareCable(v,cable) {
  if (cable && cable!=='FT2CH') return {};
  const adapter=await boundAdapter();
  if (!adapter) return {};
  const allow='临时释放 A 通道',skip='直接启动';
  const reply=await v.window.showWarningMessage('FT2232 的 JTAG 通道正由 Linux 串口驱动管理。',
    {modal:true,detail:'高云 FT2CH 需要独占 A 通道。确认后会暂时断开 /dev/'+adapter.tty+
      '，在 GAO 退出时恢复。B 通道保持连接。若正在用其他下载器，请选「直接启动」。'},allow,skip);
  if (reply===allow) return {adapter};
  if (reply===skip) return {};
}

function processSpec(tool,args,env,adapter) {
  if (!adapter) return {tool,args,env};
  const {LD_LIBRARY_PATH,...system}=env;
  return {tool:python,args:['-I',path.join(__dirname,'gao-ftdi.py'),adapter.bus,adapter.address,
    adapter.tty,LD_LIBRARY_PATH,tool,...args],env:system};
}

async function launchGui(v,output,tool,args,{mode,file,adapter}={}) {
  const spec=processSpec(tool,args,toolEnv(v,true),adapter);
  const proc=spawn(spec.tool,spec.args,{env:spec.env,cwd:path.dirname(tool),shell:false,
    detached:true,stdio:['ignore','pipe','pipe']});
  let log='';
  const append=chunk=>{
    log=(log+chunk).slice(-4096);
    output.append(chunk.toString());
  };
  proc.stderr.on('data',append);
  proc.stdout.on('data',append);
  let started=false;
  const pid=await new Promise((resolve,reject)=>{
    proc.once('error',reject);
    proc.once('spawn',()=>{if (!adapter) resolve(proc.pid);});
    if (adapter) proc.stdout.on('data',()=>{
      const marker=log.match(/HDL_GAO_PID=(\d+)\r?\n/);
      if (marker) resolve(Number(marker[1]));
    });
    proc.once('exit',(code,signal)=>{
      const message='高云工具已退出（'+(signal??code)+'）。'+log.trim().slice(-400);
      if (!started) reject(Error(message));
      else if (code!==0 && !signal) v.window.showErrorMessage(message);
    });
  });
  started=true;
  proc.unref();
  proc.stdout.unref?.();
  proc.stderr.unref?.();
  if (!mode) return;
  const assist=()=>promisify(execFile)(python,['-I',path.join(__dirname,'gowin-ui.py'),String(pid),mode,...(file?[file]:[])],
    {cwd:__dirname,timeout:23000});
  try {
    await v.window.withProgress({location:v.ProgressLocation.Window,title:mode==='wave'?'打开 GAO 波形':'正在定位高云官方窗口'},assist);
  } catch (e) {
    output.appendLine('高云窗口定位失败：'+e.message);
    const fallback={
      wave:'请在 GAO 中选择 core 0 波形页。',
      project:'请在 IDE 中通过 File → Open 打开工程。',
      'project-ip':'请确认工程已经打开，再选择 Tools → IP Core Generator。',
      ipc:'请在 Tools → IP Core Generator 中点击文件夹图标打开 '+file
    };
    if (proc.exitCode===null) v.window.showWarningMessage('自动定位未完成。'+(fallback[mode] || '请在 IDE 中选择 Tools → IP Core Generator。'));
  }
}

async function launchIde(v,output,arg,showIP=true) {
  const tool=await resolveTool(v,'idePath','gw_ide');
  const input=filePath(arg);
  const file=input && /\.(gprj|ipc)$/i.test(input)?input:undefined;
  if (file && !(await fs.stat(file)).isFile()) throw Error('请选择文件。');
  const mode=file?.toLowerCase().endsWith('.gprj') ? (showIP?'project-ip':'project') : file?'ipc':showIP?'ip':undefined;
  return launchGui(v,output,tool,[],{mode,file});
}

async function readCapture(dir,formats=['gwd','vcd','csv']) {
  const report=JSON.parse(await fs.readFile(path.join(dir,'gao.json'),'utf8'));
  const entries=Array.isArray(report.results)?report.results:[];
  const failed=entries.find(e=>e.status!=='Success' || String(e.error_code)!=='0');
  if (!entries.length || failed) throw Error(failed?.message || '官方 GAO 报告没有确认采集成功。');
  const wanted=new Set(formats.map(f=>'.'+f.toLowerCase()));
  const extRe=new RegExp('^capture(?:_core\\d+)?(?:_autonum\\d+)?\\.('+formats.join('|')+')$','i');
  const files=(await fs.readdir(dir,{withFileTypes:true})).filter(e=>e.isFile() &&
    extRe.test(e.name)).map(e=>path.join(dir,e.name)).sort();
  if (!files.length) {
    const timedOut=(Array.isArray(report.events) && report.events.some(e=>e.type==='stop_timeout')) ||
      entries.some(e=>/stop timeout/i.test(String(e.message||'')));
    if (timedOut) {
      throw Error('等待触发超时（stop_timeout 内未满足触发条件），未导出波形。请确认板上触发信号已跳变，或在单次模式勾选「超时强制触发 (-force_trigger_timeout)」先采回现场波形。');
    }
    throw Error('GAO 未导出波形文件。');
  }
  const cores=new Map();
  for (const file of files) {
    const {name,ext}=path.parse(file);
    if (!(await fs.stat(file)).size) throw Error('GAO 导出文件为空：'+file);
    if (!cores.has(name)) cores.set(name,new Set());
    cores.get(name).add(ext.toLowerCase());
  }
  if ([...cores.values()].some(exts=>exts.size!==wanted.size)) throw Error('GAO 导出不完整，请检查输出目录。');
  return files;
}

async function capture(spec,dir,output,token,timeout,formats=['gwd','vcd','csv'],onLog) {
  const completion=await new Promise((resolve,reject)=>{
    const proc=spawn(spec.tool,spec.args,{env:spec.env,cwd:dir,shell:false,stdio:['ignore','pipe','pipe']});
    let tail='',expired=false;
    let force;
    const stop=()=>{
      if (force) return;
      proc.kill('SIGTERM');
      // The USB helper terminates its own child and restores the driver.
      force=setTimeout(()=>proc.kill('SIGKILL'),5000);
    };
    const timer=setTimeout(()=>{expired=true;stop();},timeout);
    const cancel=token.onCancellationRequested(stop);
    if (token.isCancellationRequested) stop();
    const append=chunk=>{
      const text=chunk.toString();
      tail=(tail+text).slice(-1400);
      output.append(text);
      onLog?.(text);
    };
    proc.stderr.on('data',append);
    proc.stdout.on('data',append);
    proc.once('error',reject);
    proc.once('close',(code,signal)=>{
      clearTimeout(timer);
      clearTimeout(force);
      cancel.dispose();
      resolve({code,signal,tail,expired});
    });
  });
  if (token.isCancellationRequested) return;
  if (completion.expired) throw Error('GAO 采集超时。请检查触发条件和下载器。');
  try {
    const files=await readCapture(dir,formats);
    if (completion.code!==0) throw Error('GAO 异常退出（'+(completion.signal??completion.code)+'）。');
    return files;
  } catch(e) {
    throw Error((e.code==='ENOENT'?'没有收到 GAO 报告。':e.message)+' '+completion.tail.trim().slice(-350)+'\n'+dir);
  }
}

async function pickFile(v,arg,acquire) {
  const active=filePath(arg) || filePath(v.window.activeTextEditor?.document.uri);
  const ext=acquire?captureExt:viewExt;
  if (active && ext.test(active)) return v.Uri.file(active);
  const files=await v.window.showOpenDialog({title:acquire?'选择与板上设计匹配的 GAO 配置':'打开高云配置或波形',
    defaultUri:active?v.Uri.file(path.dirname(active)):v.workspace.workspaceFolders?.[0]?.uri,
    canSelectMany:false,filters:{GAO:acquire?['rao','gao']:['rao','gao','gwd']}});
  if (files?.[0] && !filePath(files[0])) throw Error('请选择本机文件。');
  return files?.[0];
}

function registerOfficial(v,ctx,output) {
  const win=v.window;
  const partFor=arg=>choosePart(v,ctx,arg);
  let busy=false;
  function command(id,fn) {
    ctx.subscriptions.push(v.commands.registerCommand('hdlHoverZh.'+id,async arg=>{
      try {
        if (!v.workspace.isTrusted) throw Error('请在可信工作区使用高云工具。');
        if (process.platform!=='linux' && id!=='gao.create') throw Error('此版本仅接入 Linux 的高云工具。');
        return await fn(arg?.resourceUri || arg);
      } catch(e) {
        const message=e.code==='EEXIST'?'文件已存在，未覆盖。':e.message;
        output.appendLine(message);
        win.showErrorMessage(message);
      }
    }));
  }
  command('gowin.official',arg=>launchIde(v,output,arg || win.activeTextEditor?.document.uri));
  command('gowin.create',async arg=>{
    const file=await createIpc(v,ctx,arg || win.activeTextEditor?.document.uri,{root:installDir(v),tool:await resolveTool(v,'shellPath','gw_sh'),
      env:toolEnv(v),choosePart:partFor});
    if (!file) return;
    output.appendLine('已创建官方配置 '+file);
    await launchIde(v,output,v.Uri.file(file));
  });
  command('gao.create',arg=>require('./rao-editor').openRao(v,ctx,arg));
  command('gao.wizard',arg=>createRao(v,arg));

  async function openAnalyzer(uri,part) {
    const tool=await resolveTool(v,null,'gao_analyzer');
    // A saved waveform contains all sample data. Leave JTAG and both UARTs alone.
    const mode=/\.gwd$/i.test(uri.fsPath)?'wave':undefined;
    const options=mode==='wave'?{}:await prepareCable(v);
    if (!options) return;
    return launchGui(v,output,tool,gaoArgs(uri.fsPath,part),{...options,mode});
  }
  command('gao.open',async arg=>{
    const uri=await pickFile(v,arg,false);
    if (!uri) return;
    const part=await choosePart(v,ctx,uri,{replay:/\.gwd$/i.test(uri.fsPath)});
    if (part) await openAnalyzer(uri,part);
  });

  async function acquire(arg) {
    const uri=await pickFile(v,arg,true);
    if (!uri) return;
    const part=await partFor(uri);
    if (!part) return;
    const cable=await win.showQuickPick(cables,{title:'GAO 采集 · '+part.device,
      placeHolder:'选择已连接的 JTAG 下载器。LogicPi G1 使用 FT2CH'});
    if (!cable) return;
    const folder=await win.showOpenDialog({title:'选择采集目录，将新建文件夹保存 GWD、CSV、VCD 和 JSON',
      canSelectFiles:false,canSelectFolders:true,canSelectMany:false,defaultUri:v.Uri.file(path.dirname(uri.fsPath))});
    if (!folder?.length) return;
    if (!filePath(folder[0])) throw Error('请选择本机目录。');
    const tool=await resolveTool(v,null,'gao_sh');
    const options=await prepareCable(v,cable);
    if (!options) return;
    const seconds=config(v,'captureTimeout',30);
    const dir=await fs.mkdtemp(path.join(folder[0].fsPath,'gao-'+new Date().toISOString().slice(0,19).replace(/[-:]/g,'')+'Z-'));
    const args=gaoArgs(uri.fsPath,part,dir,cable,seconds);
    const spec=processSpec(tool,args,toolEnv(v),options.adapter);
    output.appendLine('GAO 采集 · '+part.device+' · '+cable+' · '+uri.fsPath+' → '+dir);
    const files=await win.withProgress({location:v.ProgressLocation.Notification,cancellable:true,
      title:'GAO · 等待触发并采集（'+seconds+' 秒超时）'},(_,token)=>capture(spec,dir,output,token,(seconds+10)*1000));
    if (!files) {win.setStatusBarMessage('已取消采集。'+dir,5000);return;}
    output.appendLine('GAO 采集成功\n'+files.join('\n'));
    const waves=files.filter(f=>/\.gwd$/i.test(f));
    return {waves,part,source:uri};
  }

  command('gao.capture',async arg=>{
    if (busy) throw Error('GAO 正在采集，请等待本次采集结束。');
    busy=true;
    const result=await acquire(arg).finally(()=>{busy=false;});
    if (!result) return;
    const {waves,part,source}=result;
    const vapor='用 VaporView 打开';
    const auto=v.workspace.getConfiguration('hdlHoverZh',source).get('gao.autoVaporView',false);
    const embedded='内嵌回放',view='打开官方波形',show='查看文件';
    const reply=auto?vapor:await win.showInformationMessage('GAO 采集完成，已导出 '+waves.length+' 个采样核的波形。',vapor,embedded,view,show);
    if (reply===vapor||reply===view||reply===embedded) {
      const chosen=waves.length===1?waves[0]:await win.showQuickPick(waves,{title:'选择波形文件'});
      if (chosen&&reply===vapor) return v.commands.executeCommand('hdlHoverZh.gao.vapor',v.Uri.file(chosen),source);
      if (chosen&&reply===embedded) return v.commands.executeCommand('hdlHoverZh.gao.replay',v.Uri.file(chosen));
      if (chosen) await openAnalyzer(v.Uri.file(chosen),part);
    } else if (reply===show) await v.commands.executeCommand('revealFileInOS',v.Uri.file(waves[0]));
  });

  const gaoApi={cables,allFormats,gaoArgs,boundAdapter,prepareCable,processSpec,capture};
  require('./gao-console').registerConsole(v,ctx,output,gaoApi);
  require('./gowin-build').registerBuild(v,ctx,output,gaoApi);
}
module.exports={registerOfficial,launchIde,gaoArgs,boundAdapter,prepareCable,readCapture,capture,processSpec,cables,allFormats};
