'use strict';
const {buildIndex,pickRoots,readTop}=require('./rtl-index');
const VIEW='hdlHoverZh.rtlTree';
const fileGlob='**/*.{v,vh,sv,svh,V,VH,SV,SVH}';
const exclude='**/{.git,node_modules,_build,build,.apio,obj_dir,out,dist}/**';
const relevant=/\.(v|vh|sv|svh)$|\/(?:apio\.ini|fpga-project\.toml)$/i;
const limit=500;

function registerTree(vscode, context) {
  const changes = new vscode.EventEmitter();
  let cached, view;
  const selected = new Map();
  const window=vscode.window, ws=vscode.workspace;
  function folder() {
    const uri=window.activeTextEditor?.document.uri;
    return (uri && ws.getWorkspaceFolder(uri)) || ws.workspaceFolders?.[0];
  }
  function refresh() { cached=undefined; changes.fire(); }
  async function scan(f) {
    const uris=(await ws.findFiles(new vscode.RelativePattern(f,fileGlob),exclude,limit+1))
      .sort((a,b)=>a.path.localeCompare(b.path));
    let failed=0;
    const files=[];
    for(let i=0;i<Math.min(uris.length,limit);i+=16) {
      const batch=await Promise.all(uris.slice(i,Math.min(i+16,limit)).map(async uri=>{
        try {
          const doc=await ws.openTextDocument(uri), text=doc.getText();
          if(text.length>2_000_000) { failed++; return; }
          return {uri,text};
        } catch { failed++; }
      }));
      files.push(...batch.filter(Boolean));
    }
    let preferred;
    for(const name of ['apio.ini','fpga-project.toml']) {
      try {
        const txt=await ws.openTextDocument(vscode.Uri.joinPath(f.uri,name));
        preferred=readTop(txt.getText());
      } catch { /* Optional project configuration. */ }
      if(preferred) break;
    }
    return {...buildIndex(files),preferred,failed,capped:uris.length>limit};
  }
  function indexFor(f) {
    const key=f.uri.toString();
    if(cached?.key!==key) cached={key,promise:scan(f)};
    return cached.promise;
  }
  function instanceNode(data, parent, child, i) {
    const mod=data.modules.get(child.type);
    const cycle=!!mod && parent.lineage.includes(mod.name);
    return {key:parent.key+'/'+i,label:child.name,moduleType:child.type,
      origin:{uri:parent.mod.uri,offset:child.offset},mod, data,cycle,
      lineage:[...parent.lineage,child.type]};
  }
  const provider={
    onDidChangeTreeData: changes.event,
    async getChildren(node) {
      if(node) {
        if(!node.mod||node.cycle) return [];
        return node.mod.children.map((child,i)=>instanceNode(node.data,node,child,i));
      }
      const f=folder();
      if(!f) { view.message='请先打开包含 RTL 文件的工程文件夹。'; return []; }
      try {
        const data=await indexFor(f);
        const key=f.uri.toString();
        const mode=selected.get(key);
        const roots=mode==='@all'
          ? [...data.modules.values()].sort((a,b)=>a.name.localeCompare(b.name))
          : pickRoots(data.modules,data.preferred,mode);
        const notices=[];
        if(!roots.length) notices.push('未找到 Verilog/SystemVerilog 模块。');
        if(data.capped) notices.push('仅索引前 '+limit+' 个源文件。');
        if(data.failed) notices.push('跳过 '+data.failed+' 个过大或无法读取的文件。');
        if(data.duplicates.length) notices.push('重名模块使用首个定义。');
        if(mode===undefined && data.preferred && !data.modules.has(data.preferred)) notices.push('未找到配置中的顶层 '+data.preferred+'，已改为自动识别。');
        view.message=notices.join(' ');
        return roots.map(mod=>({key:key+'#'+mod.name,label:mod.name,mod,data,lineage:[mod.name]}));
      } catch(e) {
        view.message='无法读取 RTL 源码。请检查工程文件夹后刷新。';
        return [];
      }
    },
    getTreeItem(node) {
      const hasChildren=!!node.mod?.children.length && !node.cycle;
      const item=new vscode.TreeItem(node.label,hasChildren
        ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
      item.id=node.key;
      item.iconPath=new vscode.ThemeIcon(node.cycle?'warning':node.mod?'symbol-module':'question');
      item.description=node.moduleType
        ? node.moduleType+(node.cycle?'（循环引用）':!node.mod?'（未找到定义）':'') : '顶层';
      item.tooltip=node.lineage.join(' → ')+(node.origin?'\n点击打开例化；右键可跳模块定义。':'\n点击打开模块定义。');
      item.contextValue=node.mod?'hdlRtlWithDefinition':'hdlRtlInstanceOnly';
      item.command={command:'hdlHoverZh.rtl.open',title:'打开 RTL 源码',arguments:[node]};
      return item;
    },
  };
  view=window.createTreeView(VIEW,{treeDataProvider:provider,showCollapseAll:true});
  async function open(ref) {
    if(!ref) return;
    const doc=await ws.openTextDocument(ref.uri);
    const at=doc.positionAt(ref.offset);
    await window.showTextDocument(doc,{preview:true,selection:new vscode.Range(at,at)});
  }
  const commands=vscode.commands;
  const watcher=ws.createFileSystemWatcher(fileGlob);
  context.subscriptions.push(changes,view,watcher,
    commands.registerCommand('hdlHoverZh.rtl.refresh',refresh),
    commands.registerCommand('hdlHoverZh.rtl.open',node=>open(node?.origin||node?.mod)),
    commands.registerCommand('hdlHoverZh.rtl.definition',node=>open(node?.mod)),
    commands.registerCommand('hdlHoverZh.rtl.selectTop',async()=>{
      const f=folder();
      if(!f) { await window.showInformationMessage('请先打开 HDL 工程文件夹。'); return; }
      let data;
      try {data=await indexFor(f);} catch { await window.showWarningMessage('无法读取 RTL 工程。'); return; }
      const opts=[{label:'自动选择顶层',mode:undefined},{label:'显示所有模块和 testbench',mode:'@all'}];
      for(const mod of [...data.modules.values()].sort((a,b)=>a.name.localeCompare(b.name))) {
        opts.push({label:mod.name,description:ws.asRelativePath(mod.uri),mode:mod.name});
      }
      const answer=await window.showQuickPick(opts,{placeHolder:'选择 RTL 顶层或 testbench'});
      if(!answer) return;
      selected.set(f.uri.toString(),answer.mode);
      changes.fire();
    }),
    watcher.onDidCreate(refresh),watcher.onDidDelete(refresh),watcher.onDidChange(refresh),
    ws.onDidSaveTextDocument(doc=>{if(relevant.test(doc.uri.path)) refresh();}),
    ws.onDidChangeWorkspaceFolders(refresh),
    window.onDidChangeActiveTextEditor(()=>{
      const f=folder();
      if(cached && f?.uri.toString()!==cached.key) refresh();
    }),
  );
}
module.exports={registerTree};

