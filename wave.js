'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes}=require('node:crypto');

function parseWave(text){
 const windows=[];
 for(const m of text.matchAll(/<Window\b([^>]*)>([\s\S]*?)<\/Window>/g)){
  const signals=[...m[2].matchAll(/<Signal\b[^>]*\bname="([^"]*)"[^>]*>([01xXzZ]+)<\/Signal>/g)].map(x=>({name:x[1],bits:x[2]}));
  const trigger=Number(m[2].match(/<TriggerPosition>(\d+)<\/TriggerPosition>/)?.[1]);
  const size=signals[0]?.bits.length;
  if(signals.length>512||!size||!Number.isInteger(trigger)||trigger>=size||signals.some(s=>s.bits.length!==size)||
     signals.length!==(m[2].match(/<Signal\b/g)||[]).length)throw Error('不支持此波形编码，请用官方 GAO 打开。');
  windows.push({signals,trigger,size,core:m[1].match(/core="(\d+)"/)?.[1]||'0'});
 }
 if(!windows.length)throw Error('未找到采样窗口，请用官方 GAO 打开。');
 return windows;
}

function groupBusSignals(signals){
 const busMap=new Map(),order=[];
 for(const sig of signals){
  const m=/^(.*)\[(\d+)\]$/.exec(sig.name);
  if(m){
   const base=m[1],bit=Number(m[2]);
   let g=busMap.get(base);
   if(!g){g={kind:'bus',base,members:[]};busMap.set(base,g);order.push(g);}
   g.members.push({bit,sig});
  }else order.push({kind:'bit',name:sig.name,sig});
 }
 return order.map(item=>{
  if(item.kind==='bit')return item;
  if(item.members.length===1)return {kind:'bit',name:item.members[0].sig.name,sig:item.members[0].sig};
  item.members.sort((a,b)=>b.bit-a.bit);
  return {kind:'bus',name:`${item.base}[${item.members[0].bit}:${item.members.at(-1).bit}]`,members:item.members};
 });
}

function formatBits(bin,radix='hex'){
 if(/[xXzZ]/.test(bin))return bin.toUpperCase();
 if(radix==='bin')return bin;
 const u=BigInt('0b'+bin);
 if(radix==='oct')return u.toString(8);
 if(radix==='udec'||radix==='dec')return u.toString(10);
 if(radix==='sdec'){
  const sign=1n<<BigInt(bin.length-1);
  return (u>=sign?u-(sign<<1n):u).toString(10);
 }
 if(radix==='ascii'){
  const padded=bin.padStart(Math.ceil(bin.length/8)*8,'0');
  let out='';
  for(let i=0;i<padded.length;i+=8){
   const code=parseInt(padded.slice(i,i+8),2);
   out+=code<=0x20||code>=0x7f?' ':String.fromCharCode(code);
  }
  return out;
 }
 return '0x'+u.toString(16).toUpperCase().padStart(Math.ceil(bin.length/4),'0');
}

function exportTable(winData,format='csv',radix='udec'){
 const cols=groupBusSignals(winData.signals);
 const sep=format==='prn'?'\t':',';
 const escape=s=>format==='csv'&&/[",\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
 const header=['sample',...(cols.map(c=>escape(c.name)))].join(sep);
 const lines=[header];
 for(let i=0;i<winData.size;i++){
  const row=[String(i)];
  for(const c of cols){
   if(c.kind==='bit')row.push(c.sig.bits[i]);
   else{
    let bits='';
    for(const m of c.members)bits+=m.sig.bits[i]||'x';
    row.push(escape(formatBits(bits,radix)));
   }
  }
  lines.push(row.join(sep));
 }
 return lines.join('\n')+'\n';
}

function registerWave(v,ctx){
 ctx.subscriptions.push(v.commands.registerCommand('hdlHoverZh.gao.replay',async uri=>{
  try{
   uri=uri?.resourceUri||uri;
   if(uri?.scheme!=='file'||!/\.gwd$/i.test(uri.fsPath))uri=(await v.window.showOpenDialog({filters:{GAO:['gwd']},canSelectMany:false}))?.[0];
   if(!uri)return;
   if(uri.scheme!=='file'||(await fs.stat(uri.fsPath)).size>16*1024*1024)throw Error('请选择 16 MB 以内的本地 GWD。');
   const windows=parseWave(await fs.readFile(uri.fsPath,'utf8'));
   const root=v.Uri.joinPath(ctx.extensionUri,'web');
   const p=v.window.createWebviewPanel('hdlHoverZh.wave','波形 · '+path.basename(uri.fsPath),v.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true,localResourceRoots:[root]});
   const w=p.webview,nonce=randomBytes(16).toString('hex');
   const listener=w.onDidReceiveMessage(async m=>{
    if(m==='ready'||m?.type==='ready')return w.postMessage({type:'init',filename:path.basename(uri.fsPath),fullPath:uri.fsPath,windows});
    if(m?.type==='vapor')return v.commands.executeCommand('hdlHoverZh.gao.vapor',uri);
    if(m?.type==='export'){
     const fmt=m.format==='prn'?'prn':'csv';
     const winData=windows[m.windowIndex];
     if(!winData)return;
     const suggested=uri.fsPath.replace(/\.gwd$/i,'_w'+m.windowIndex+'.'+fmt);
     const dest=await v.window.showSaveDialog({title:'导出 '+fmt.toUpperCase()+' 波形数据',defaultUri:v.Uri.file(suggested),filters:{[fmt.toUpperCase()]:[fmt]}});
     if(!dest||dest.scheme!=='file')return;
     await fs.writeFile(dest.fsPath,exportTable(winData,fmt,m.radix||'udec'),'utf8');
     v.window.showInformationMessage('已导出 '+dest.fsPath);
    }
   });
   p.onDidDispose(()=>listener.dispose());
   const asset=f=>w.asWebviewUri(v.Uri.joinPath(root,f)).toString();
   w.html=(await fs.readFile(path.join(root.fsPath,'wave.html'),'utf8'))
    .replaceAll('@source',w.cspSource).replaceAll('@nonce',nonce)
    .replace('@base',asset('ui.css')).replace('@css',asset('wave.css')).replace('@js',asset('wave.js'));
  }catch(e){v.window.showErrorMessage(e.message);}
 }));
}

module.exports={parseWave,groupBusSignals,formatBits,exportTable,registerWave};
