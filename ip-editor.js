'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {choosePart,installDir,resolveTool,toolEnv,nearbyProject}=require('./gowin-tools');
const portableCore=require("./ip-portable");
const {catalog,model,initData,supported,generate,insert}=require('./ip-core');

async function saveFiles(base,name,files){
 const dest=path.join(base,name);
 await fs.mkdir(dest);
 const created=[];
 try{
  for(const [file,data] of Object.entries(files)){
   const target=path.join(dest,file);
   await fs.writeFile(target,data,{flag:'wx'});
   created.push(target);
  }
 }catch(e){
  for(const target of created)await fs.unlink(target).catch(()=>{});
  await fs.rmdir(dest).catch(()=>{});
  throw e;
 }
 return path.join(dest,name+'.v');
}
function registerEditor(v,ctx){
 const win=v.window,ws=v.workspace;
 async function open(arg,kind,forcePortable=false){
  if(!ws.isTrusted)throw Error('请在可信工作区使用。');
  arg=arg?.resourceUri||arg;
  const source=arg?.scheme==='file'?arg:win.activeTextEditor?.document.uri;
  const previous=!kind&&source?.scheme==='file'&&source.fsPath.endsWith('.hdlip.json')?
   JSON.parse(await fs.readFile(source.fsPath,'utf8')):null;
  const portable=forcePortable||previous?.backend==='portable';
  if(!portable&&process.platform!=='linux')throw Error('官方生成器仅支持 Linux，请使用 Apio / Verilog。');
  const part=portable?{device:'Apio',label:'Verilog-2001'}:await choosePart(v,ctx,source);
  if(!part)return;
  const root=portable?null:installDir(v);
  const list=portable?Object.entries(catalog).map(([kind,[label]])=>({kind,label})):await supported(root,part);
  const folder=source?.scheme==='file'?ws.getWorkspaceFolder(source):undefined;
  const workspace=folder||ws.workspaceFolders?.find(f=>f.uri.scheme==='file');
  const baseDir=source?.scheme==='file'&&path.basename(source.fsPath)==='apio.ini'?path.dirname(source.fsPath):workspace?.uri.fsPath;
  const apio=portable&&baseDir&&await fs.stat(path.join(baseDir,'apio.ini')).then(f=>f.isFile(),()=>false);
  kind=kind||previous?.kind||list[0]?.kind;
  if(!list.some(x=>x.kind===kind))throw Error('所选器件没有此核的内嵌配置，请使用官方完整目录。');
  const initial=previous?.kind===kind?previous:{kind,name:'ip_'+kind,width:8,depth:512,mhz:100,hex:''};
  const project=!portable&&source?.scheme==='file'?await nearbyProject(source.fsPath):undefined;
  const web=v.Uri.joinPath(ctx.extensionUri,'web');
  const panel=win.createWebviewPanel('hdlHoverZh.ipEditor','IP 配置 · '+part.device,v.ViewColumn.Active,
   {enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[web]});
  const view=panel.webview;
  const send=data=>view.postMessage(data);
  let busy=false;
  const listener=view.onDidReceiveMessage(async msg=>{
   if(!msg||busy)return;
   try{
    if(msg.type==='ready')return send({type:'init',initial,list,portable,apio:Boolean(apio),device:part.device+' · '+part.label});
    const {name,kind,width,depth,mhz,hex}=msg.job;
    const job={name,kind,width,depth,mhz,hex:kind==='rom'?hex:''};
    if(!list.some(x=>x.kind===kind))throw Error('不支持的 IP');
    const generated=portable?portableCore.create(job):null;
    const preview=generated?.preview||model(job);
    if(kind==='rom')initData(job);
    if(msg.type==='preview')return send({type:'preview',...preview});
    if(msg.type==='copy'){await v.env.clipboard.writeText(preview.template);return send({status:'例化模板已复制'});}
    if(!['save','import'].includes(msg.type)||!ws.isTrusted)return;
    busy=true;
    let doc,updated,before,base;
    const importing=msg.type==='import';
    if(portable){
     if(importing&&apio){
      base=path.join(baseDir,'rtl');
      if(await win.showWarningMessage('添加到 Apio 工程？',{modal:true,detail:path.join(base,name,name+'.v')+'\n不会改动顶层和 apio.ini。'},'添加')!=='添加')return send({status:'已取消'});
      await fs.mkdir(base,{recursive:true});
     }else{
      const folder=(await win.showOpenDialog({title:'选择 RTL 源码目录，将新建 '+name+' 子目录',defaultUri:workspace?.uri,canSelectFiles:false,canSelectFolders:true,canSelectMany:false}))?.[0];
      if(!folder)return send({status:'已取消'});
      if(folder.scheme!=='file')throw Error('请选择本机目录');
      base=folder.fsPath;
     }
     const file=await saveFiles(base,name,generated.files);
     send({status:'已生成 '+file+' · 复制例化模板连接到顶层'});
     await v.commands.executeCommand('hdlHoverZh.files.refresh');
     return;
    }
    const picked=(await win.showOpenDialog({title:importing?'选择目标 Gowin 工程':'选择输出目录，将新建 '+name+' 子目录',
     defaultUri:project?v.Uri.file(importing?project:path.dirname(project)):ws.workspaceFolders?.[0]?.uri,
     canSelectFiles:importing,canSelectFolders:!importing,canSelectMany:false,filters:importing?{Gowin:['gprj']}:undefined}))?.[0];
    if(!picked)return send({status:'已取消'});
    if(picked.scheme!=='file')throw Error('请选择本机路径');
    base=picked.fsPath;
    if(importing){
     if(!/\.gprj$/i.test(base))throw Error('请选择 .gprj 工程');
     doc=await ws.openTextDocument(picked);
     if(doc.isDirty)throw Error('请先保存工程文件');
     before=doc.getText();
     updated=insert(before,part.id,'src/'+name+'/'+name+'.v');
     if(await win.showWarningMessage('生成并添加 '+name+'.v 到工程？',{modal:true,detail:base+'\n会保存工程清单，不会编译或下载到板卡。'},'导入')!=='导入')return send({status:'已取消'});
     base=path.join(path.dirname(base),'src');
     await fs.mkdir(base,{recursive:true});
    }
    const tool=kind==='pll'?null:await resolveTool(v,'shellPath','gw_sh');
    const files=await win.withProgress({location:v.ProgressLocation.Notification,title:'高云正在生成 '+name},
     ()=>generate(root,tool,toolEnv(v),part,job));
    if(!importing){
     files[name+'_tmp.txt']=files[name+'_tmp.v'];
     delete files[name+'_tmp.v'];
    }
    const file=await saveFiles(base,name,files);
    if(doc){
     if(doc.isDirty||doc.getText()!==before|| (await fs.readFile(doc.uri.fsPath,'utf8')).replace(/^\uFEFF/,'')!==before)
      throw Error('工程已变化，未导入。已生成 '+file);
     const edit=new v.WorkspaceEdit();
     edit.replace(doc.uri,new v.Range(doc.positionAt(0),doc.positionAt(before.length)),updated);
     if(!await ws.applyEdit(edit)||!await doc.save())throw Error('工程保存失败，请检查清单。已生成 '+file);
    }
    send({status:(doc?'已导入工程 · ':'已生成 · ')+file});
    await v.commands.executeCommand('hdlHoverZh.files.refresh');
   }catch(e){if(msg.type!=='preview')send({type:'idle'});send({error:e.code==='EEXIST'?'模块目录已存在，请换名或更换目录。':e.message});}
   finally{if(busy){busy=false;send({type:'idle'});}}
  });
  panel.onDidDispose(()=>listener.dispose());
  const nonce=randomBytes(16).toString('hex');
  const asset=f=>view.asWebviewUri(v.Uri.joinPath(web,f)).toString();
  view.html=(await fs.readFile(path.join(web.fsPath,'ip.html'),'utf8'))
   .replaceAll('@source',view.cspSource).replaceAll('@nonce',nonce).replace('@base',asset('ui.css')).replace('@css',asset('ip.css')).replace('@js',asset('ip.js'));
 }
 ctx.subscriptions.push(v.commands.registerCommand('hdlHoverZh.ip.editor',(arg,kind)=>open(arg,kind,true).catch(e=>win.showErrorMessage(e.message))));
 ctx.subscriptions.push(v.commands.registerCommand('hdlHoverZh.gowin.editor',(...args)=>open(...args).catch(e=>win.showErrorMessage(e.message))));
}
module.exports={registerEditor,saveFiles};
