'use strict';
const {randomBytes}=require('node:crypto');
const {parse,render}=require('./constraints-model');
const command='hdlHoverZh.constraints.open';
const format=uri=>/\.(cst|sdc)$/i.exec(uri?.path??'')?.[1].toLowerCase();
const key=uri=>uri.toString();

function html(view,assets,vscode) {
  const nonce=randomBytes(16).toString('hex');
  const js=view.asWebviewUri(vscode.Uri.joinPath(assets,'constraints.js'));
  const wave=view.asWebviewUri(vscode.Uri.joinPath(assets,'clock-wave.js'));
  const base=view.asWebviewUri(vscode.Uri.joinPath(assets,'ui.css'));
  const css=view.asWebviewUri(vscode.Uri.joinPath(assets,'constraints.css'));
  return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src '+view.cspSource+'; script-src \'nonce-'+nonce+'\';">'+
    '<link rel="stylesheet" href="'+base+'"><link rel="stylesheet" href="'+css+'"><title>HDL 约束编辑器</title></head><body>'+
    '<div class="page cst-page">'+
    '<header class="topbar"><div class="topbar-title"><div class="eyebrow-row"><span class="eyebrow">HDL · CONSTRAINTS</span><span class="pill pill-accent pill-mono" id="formatBadge">CST / SDC</span></div>'+
    '<h1 id="heading">约束编辑器</h1><p class="sub" id="filename"></p></div>'+
    '<div class="actions"><button type="button" id="reload" class="ghost" title="放弃表格里尚未应用的修改">从源码重载</button><button type="button" id="source" class="ghost">打开源码</button><button type="button" id="apply" class="primary" disabled>应用到文件（未保存）</button></div></header>'+
    '<div class="callout" id="notes"></div>'+
    '<datalist id="dl-ioType"><option value="LVCMOS33"><option value="LVCMOS25"><option value="LVCMOS18"><option value="LVCMOS15"><option value="LVCMOS12"><option value="LVDS25"><option value="SSTL15"><option value="HSTL15"></datalist>'+
    '<datalist id="dl-pull"><option value="UP"><option value="DOWN"><option value="NONE"><option value="KEEPER"></datalist>'+
    '<datalist id="dl-drive"><option value="4"><option value="8"><option value="12"><option value="16"><option value="24"></datalist>'+
    '<main class="split-wide-left cst-main"><div class="stack" aria-label="约束表格"><div id="tables" class="stack"></div><div id="waveform"></div></div>'+
    '<section aria-label="生成的源码" class="card preview-sticky"><div class="card-head"><h2>源码实时预览</h2><span class="pill pill-mono" id="diffBadge">未修改</span></div>'+
    '<div id="status" class="status-banner" role="status" aria-live="polite">正在读取约束…</div>'+
    '<pre id="preview" class="code" tabindex="0"></pre></section></main></div>'+
    '<script nonce="'+nonce+'" src="'+wave+'"></script><script nonce="'+nonce+'" src="'+js+'"></script></body></html>';
}

function registerConstraints(vscode,context) {
  const panels=new Map(), ws=vscode.workspace, win=vscode.window;
  const assets=vscode.Uri.joinPath(context.extensionUri,'web');
  async function open(arg) {
    try {
      let uri=arg?.resourceUri||arg;
      if(!format(uri)) uri=win.activeTextEditor?.document.uri;
      if(!format(uri)) {
        const chosen=await win.showOpenDialog({canSelectMany:false,filters:{'Gowin / SDC':['cst','sdc']},openLabel:'打开约束文件'});
        uri=chosen?.[0];
      }
      const type=format(uri);
      if(!type) return;
      const existing=panels.get(key(uri));
      if(existing) { existing.reveal(); return; }
      const doc=await ws.openTextDocument(uri);
      if(doc.getText().length>250_000) {
        await win.showWarningMessage('文件过大，请用源码编辑器打开。');
        return;
      }
      const filename=ws.asRelativePath(uri);
      const panel=win.createWebviewPanel('hdlHoverZh.constraints','约束 · '+filename.split('/').at(-1),vscode.ViewColumn.Beside,{
        enableScripts:true,localResourceRoots:[assets]
      });
      panels.set(key(uri),panel);
      let model, version, approved, busy=false;
      const send=m=>panel.webview.postMessage(m);
      function load() {
        version=doc.version; approved=undefined;
        const text=doc.getText();
        model=parse(text,type);
        send({type:'load',format:type,filename,rows:model.rows,skipped:model.skipped,text});
      }
      const onChange=ws.onDidChangeTextDocument(e=>{
        if(!busy && key(e.document.uri)===key(uri) && doc.version!==version) {
          approved=undefined; send({type:'stale',message:'源码已在其他编辑器修改。先重新加载，再应用表格修改。'});
        }
      });
      const receiver=panel.webview.onDidReceiveMessage(async message=>{
        if(!message||typeof message!=='object') return;
        try {
          if(message.type==='ready'||message.type==='reload') { if(!busy) load(); return; }
          if(message.type==='source') {await win.showTextDocument(doc,vscode.ViewColumn.One);return;}
          if(busy) return;
          if(message.type==='preview') {
            approved=undefined;
            if(doc.version!==version) {send({type:'stale',message:'源码已修改，先重新加载。'});return;}
            const r=render(model,message.rows,message.profile);
            const changed=r.text!==doc.getText();
            const token=changed?randomBytes(16).toString('hex'):undefined;
            if(token) approved={token,text:r.text};
            send({type:'preview',seq:message.seq,text:r.text,warnings:r.warnings,changed,token});
          }
          if(message.type==='apply') {
            if(!approved||message.token!==approved.token||doc.version!==version) {
              send({type:'stale',message:'预览已失效。请重新加载后再试。'});return;
            }
            const text=approved.text; approved=undefined; busy=true;
            try {
              const edit=new vscode.WorkspaceEdit();
              edit.replace(uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),text);
              const ok=await ws.applyEdit(edit);
              if(!ok) throw Error('VS Code 没有应用编辑，请检查文件是否只读。');
              load();
              send({type:'status',message:'已应用到文本编辑器，插件未主动保存。打开源码并按 Ctrl+S 保存。'});
            } finally { busy=false; }
          }
        } catch(e) {
          approved=undefined;
          send({type:'error',seq:message.seq,message:e instanceof Error?e.message:'无法处理约束。'});
        }
      });
      panel.onDidDispose(()=>{ panels.delete(key(uri)); onChange.dispose(); receiver.dispose(); });
      panel.webview.html=html(panel.webview,assets,vscode);
    } catch(e) {
      await win.showErrorMessage('打不开约束编辑器：'+(e instanceof Error?e.message:String(e)));
    }
  }
  context.subscriptions.push(vscode.commands.registerCommand(command,open));
  context.subscriptions.push({dispose(){ for(const panel of panels.values())panel.dispose(); }});
}
module.exports={registerConstraints};
