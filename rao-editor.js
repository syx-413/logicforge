'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {scanModules,manualBits}=require('./gao-create');
const {buildRao,depths}=require('./gao-rtl');
const {nearbyProject}=require('./gowin-tools');

// Only rewrite the exact standard subset we can reproduce, including inactive units.
function parseRao(text){
 const unsupported='该配置含不支持的格式或高级设置，请用原始 XML 或官方工具编辑。';
 try{
  const core=text.match(/<AoCore\b[^>]*>/)[0];
  const attr=k=>core.match(new RegExp(' '+k+'="([^"]+)"'))[1];
  const optAttr=k=>core.match(new RegExp(' '+k+'="([^"]+)"'))?.[1];
  const signals=Array.from(text.match(/<SignalList>([\s\S]*?)<\/SignalList>/)[1].matchAll(/<Signal>([^<]+)<\/Signal>/g),m=>m[1]);
  const m0=text.match(/<MatchUnit index="0"[^>]*>/)[0];
  const mAttr=k=>m0.match(new RegExp(' '+k+'="([^"]*)"'))?.[1];
  const exprType=text.match(/<Expressions\s+type="(Static|Dynamic)"/)?.[1];
  if(!exprType)throw Error();

  const depth=Number(attr('storage_depth'));
  const segments=Number(attr('window_num'));
  const captureAmount=Number(attr('capture_amount'));
  if(segments*captureAmount!==depth)throw Error();

  const job={
   moduleName:attr('module_name'),
   clock:attr('sample_clock'),
   signals,
   depth,
   position:Number(attr('trigger_pos')),
   edge:mAttr('value0'),
  };
  if(optAttr('trig_type')==='1')job.sampleEdge='F';
  if(segments!==1)job.segments=segments;
  if(exprType==='Dynamic')job.expressionType='Dynamic';
  const impl=Number(optAttr('implementation')??0);
  if(impl!==0)job.implementation=impl;
  if(optAttr('capture_init_data_enabled')==='true')job.captureInit=true;
  if(optAttr('force_trigger_by_falling_edge')==='true')job.forceFalling=true;
  if(mAttr('func')==='1')job.matchFunc=1;
  if(mAttr('counter_enable')==='1'){
   job.counterEnable=true;
   job.counterWidth=Number(mAttr('counter_width'));
   job.counter=Number(mAttr('counter'));
   if(mAttr('countinuous')==='1')job.continuous=true;
  }

  const normalize=s=>s.trim().replace(/>\s+</g,'><');
  if(normalize(buildRao(job))!==normalize(text))throw Error();
  return job;
 }catch{throw Error(unsupported);}
}

function prepare(job){
 const {
  moduleName,clock,depth,edge,position,trigger,signals,
  sampleEdge='R',segments=1,expressionType='Static',implementation=0,
  captureInit=false,forceFalling=false,counterEnable=false,
  counterWidth=2,counter=2,continuous=false,matchFunc=0
 }=job;
 if(!Array.isArray(signals)||!signals.includes(trigger))throw Error('请勾选探针并选择触发信号。');
 return buildRao({
  moduleName,clock,depth,edge,position,
  signals:[trigger,...signals.filter(s=>s!==trigger)],
  sampleEdge,segments,expressionType,implementation,
  captureInit,forceFalling,counterEnable,counterWidth,counter,continuous,matchFunc
 });
}

function projectTarget(project,xml){
 const paths=Array.from(xml.matchAll(/<File\b[^>]*\bpath="([^"]+\.rao)"[^>]*>/gi)).filter(m=>!m[0].includes('enable="0"'));
 if(paths.length!==1)return;
 const dir=path.dirname(project),dest=path.resolve(dir,paths[0][1]);
 if(dest.startsWith(dir+path.sep))return dest;
}

async function save(file,xml,previous){
 if(previous===undefined)return fs.writeFile(file,xml,{flag:'wx'});
 if((await fs.lstat(file)).isSymbolicLink()||await fs.readFile(file,'utf8')!==previous)
  throw Error('文件已变化或是符号链接，请重新打开或另存为。');
 if(previous===xml)return;
 const tmp=file+'.'+randomBytes(6).toString('hex')+'.tmp';
 await fs.writeFile(tmp,xml,{flag:'wx',mode:(await fs.stat(file)).mode});
 try{
  if(await fs.readFile(file,'utf8')!==previous)throw Error('文件已变化，请重新打开。');
  await fs.rename(tmp,file);
 }finally{await fs.unlink(tmp).catch(()=>{});}
}

async function openRao(v,ctx,arg){
 const win=v.window,ws=v.workspace;
 let src=arg?.scheme==='file'?arg:win.activeTextEditor?.document.uri;
 if(src?.scheme!=='file'||! /\.(?:v|sv|rao)$/i.test(src.fsPath))
  src=(await win.showOpenDialog({title:'选择 RTL 源文件或已有 RAO',filters:{HDL:['v','sv','rao']},canSelectMany:false}))?.[0];
 if(!src)return;
 if(src.scheme!=='file')throw Error('请选择本机文件。');
 const editing=/\.rao$/i.test(src.fsPath);
 let file=editing?src.fsPath:undefined,original=editing?await fs.readFile(file,'utf8'):undefined;
 if(editing&&ws.textDocuments.some(d=>d.uri.fsPath===file&&d.isDirty))throw Error('请先保存 XML 编辑器中的修改。');
 const initial=editing?parseRao(original):null;
 const project=await nearbyProject(src.fsPath);
 const target=project?projectTarget(project,await fs.readFile(project,'utf8')):undefined;
 const folder=ws.getWorkspaceFolder(src);
 const uris=folder?await ws.findFiles(new v.RelativePattern(folder,'**/*.{v,sv,V,SV}'),'**/{_build,impl,build,obj_dir,.git,node_modules}/**',200):[];
 const modules=[];
 const files=new Map((editing?uris:[src,...uris]).map(u=>[u.fsPath,u]));
 let remaining=8*1024*1024;
 for(const [f,u] of files){
  const stat=await fs.stat(f).catch(()=>null);
  if(!stat?.isFile()||stat.size>remaining||stat.size>1024*1024)continue;
  remaining-=stat.size;
  const doc=ws.textDocuments.find(d=>d.uri.fsPath===f);
  const text=doc?doc.getText():await fs.readFile(f,'utf8').catch(()=>'');
  for(const {name,nets} of scanModules(text)){
   modules.push({name,file:ws.asRelativePath(u),nets:[...nets]});
  }
 }
 if(initial&&!modules.some(m=>m.name===initial.moduleName))
  modules.unshift({name:initial.moduleName,file:'仅配置，未找到 RTL',nets:[]});
 if(!modules.length)throw Error('没有找到可识别的 Verilog 模块。');
 const clocks=ws.getConfiguration('hdlHoverZh',src).get('gao.clocksMHz',{});
 const assets=v.Uri.joinPath(ctx.extensionUri,'web');
 const panel=win.createWebviewPanel('hdlHoverZh.rao','GAO · '+(file?path.basename(file):'新建探针'),v.ViewColumn.Active,
  {enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[assets]});
 const w=panel.webview;
 const post=data=>w.postMessage(data);
 let saving=false;
 const listener=w.onDidReceiveMessage(async m=>{
  if(saving||!m)return;
  try{
   if(m.type==='ready')return post({type:'init',initial,modules,clocks,depths,file,target,isLinux:process.platform==='linux'});
   if(m.type==='capture'&&file){await v.commands.executeCommand('hdlHoverZh.gao.console',v.Uri.file(file));return;}
   if(m.type==='analyzer'&&file){await v.commands.executeCommand('hdlHoverZh.gao.open',v.Uri.file(file));return;}
   if(m.type==='add'){
    if(m.text.length>1024)throw Error('请分批输入信号。');
    const bits=manualBits(m.text);
    buildRao({moduleName:'probe',clock:m.clock,signals:bits,depth:1024});
    return post({type:'bits',bits});
   }
   if(!['save','as'].includes(m.type))return;
   saving=true;
   const xml=prepare(m.job);
   let dest=file;
   if(!file||m.type==='as'){
    const suggested=file?file.replace(/\.rao$/i,'_copy.rao'):target||
     path.join(project?path.dirname(project):path.dirname(src.fsPath),m.job.moduleName+'.rao');
    const picked=await win.showSaveDialog({title:'保存 GAO 探针配置',defaultUri:v.Uri.file(suggested),filters:{GAO:['rao']}});
    if(!picked)return post({type:'cancel'});
    if(picked.scheme!=='file'||! /\.rao$/i.test(picked.fsPath))throw Error('请选择本地 .rao 文件。');
    dest=picked.fsPath;
   }
   if(ws.textDocuments.some(d=>d.uri.fsPath===dest&&d.isDirty))throw Error('XML 编辑器有未保存修改，请先处理。');
   if(dest===file&&original!==xml&&await win.showWarningMessage('更新探针配置？',{modal:true,detail:file},'保存')!=='保存')
    return post({type:'cancel'});
   await save(dest,xml,dest===file?original:undefined);
   file=dest;original=xml;panel.title='GAO · '+path.basename(file);
   post({type:'saved',file,target});
  }catch(e){post({type:'error',message:e.code==='EEXIST'?'文件已存在。请右键已有 RAO 选择可视化编辑，或换一个文件名。':e.message});}
  finally{saving=false;}
 });
 panel.onDidDispose(()=>listener.dispose());
 const asset=f=>w.asWebviewUri(v.Uri.joinPath(assets,f)).toString();
 w.html=(await fs.readFile(path.join(assets.fsPath,'rao.html'),'utf8'))
  .replaceAll('@source',w.cspSource).replaceAll('@nonce',randomBytes(16).toString('hex'))
  .replace('@base',asset('ui.css')).replace('@css',asset('rao.css')).replace('@js',asset('rao.js'));
}

module.exports={parseRao,prepare,projectTarget,save,openRao};
