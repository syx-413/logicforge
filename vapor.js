'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {parseWave}=require('./wave');

function decode(text){
 const windows=parseWave(text);
 if(windows.length!==1)throw Error('仅支持单窗口 GAO，多个窗口请使用内嵌回放。');
 const w=windows[0];
 const tag=[...text.matchAll(/<AoCore\b[^>]*>/g)].map(m=>m[0]).find(x=>x.includes('index="'+w.core+'"'));
 const clock=tag?.match(/\bsample_clock="([^"]+)"/)?.[1];
 if(!clock)throw Error('找不到采样时钟。');
 return {...w,clock,module:tag.match(/\bmodule_name="([^"]+)"/)?.[1]||'GAO'};
}
function render(w,mhz){
 if(!Number.isFinite(mhz)||mhz<0.01||mhz>2000)throw Error('采样频率必须在 0.01 至 2000 MHz 之间。');
 const ps=1e6/mhz;
 const names=new Set();
 const clean=s=>s.replace(/[^A-Za-z0-9_$.[\]:]/g,'_')||'signal';
 const lines=['$timescale 1 ps $end','$comment Reconstructed sample clock, MHz '+mhz+' $end',
  '$scope module '+clean(w.module)+' $end'];
 [w.clock,'gao_trigger',...w.signals.map(s=>s.name)].forEach((s,i)=>{
  let n=clean(s);
  while(names.has(n))n+='_';
  names.add(n);
  lines.push('$var wire 1 s'+i+' '+n+' $end');
 });
 lines.push('$upscope $end','$enddefinitions $end');
 const time=i=>'#'+Math.round(i*ps);
 for(let i=0;i<w.size;i++){
  lines.push(time(i),'1s0');
  if(!i||i===w.trigger||i===w.trigger+1)lines.push((i===w.trigger?'1':'0')+'s1');
  for(let j=0;j<w.signals.length;j++){
   const b=w.signals[j].bits;
   if(!i||b[i]!==b[i-1])lines.push(b[i].toLowerCase()+'s'+(j+2));
  }
  lines.push(time(i+0.5),'0s0');
 }
 lines.push(time(w.size),'');
 return lines.join('\n');
}
async function convert(file,getFrequency){
 const src=file.replace(/\.(csv|vcd)$/i,'.gwd');
 if(!/\.gwd$/i.test(src)||!path.isAbsolute(src))throw Error('请选择 GAO 波形。');
 const stat=await fs.stat(src).catch(()=>null);
 if(!stat?.isFile()||stat.size>4*1024*1024)throw Error('需要同目录、同名的 GAO .gwd 文件（最大 4 MiB）。');
 const w=decode(await fs.readFile(src,'utf8'));
 if(w.size>262144||w.size*w.signals.length>2000000)throw Error('采样数据太大，请使用官方分析仪。');
 const mhz=await getFrequency(w.clock);
 if(mhz===undefined)return;
 const data=render(w,mhz);
 const dest=src.slice(0,-4)+'_'+mhz+'MHz.vcd';
 try{await fs.writeFile(dest,data,{flag:'wx'});}
 catch(e){
  if(e.code!=='EEXIST')throw e;
  const stat=await fs.lstat(dest);
  if(!stat.isFile()||stat.size!==Buffer.byteLength(data)||await fs.readFile(dest,'utf8')!==data)
   throw Error('已有不同内容的文件，未覆盖 '+dest);
 }
 return {dest,flat:w.signals.every(s=>/^0+$/.test(s.bits))};
}
function registerVapor(v,ctx){
 ctx.subscriptions.push(v.commands.registerCommand('hdlHoverZh.gao.vapor',async (uri,source)=>{
  try{
   uri=uri?.resourceUri||uri;
   if(uri?.scheme!=='file')uri=(await v.window.showOpenDialog({filters:{GAO:['gwd']},canSelectMany:false}))?.[0];
   if(!uri)return;
   if(uri.scheme!=='file')throw Error('请使用本地 GAO 文件。');
   const settings=v.workspace.getConfiguration('hdlHoverZh',source?.scheme==='file'?source:uri);
   const result=await convert(uri.fsPath,async clock=>{
    const clocks=settings.get('gao.clocksMHz',{});
    if(Object.hasOwn(clocks,clock))return clocks[clock];
    const s=await v.window.showInputBox({title:clock+' 的实际采样频率（MHz）',placeHolder:'例如 50，按实际探针时钟填写',
      validateInput:x=>Number(x)>=0.01&&Number(x)<=2000?undefined:'请输入 0.01 到 2000 的数字'});
    return s===undefined?undefined:Number(s);
   });
   if(!result)return;
   if(result.flat)v.window.showWarningMessage('GAO 探针全部为零，请检查板上调试位流、时钟和复位。');
   const target=v.Uri.file(result.dest);
   if(v.extensions.getExtension('lramseyer.vaporview'))
    await v.commands.executeCommand('vscode.openWith',target,'vaporview.waveformViewer');
   else v.window.showInformationMessage('已生成 '+result.dest+'。请安装 VaporView 查看。');
  }catch(e){v.window.showErrorMessage('GAO 波形转换失败 · '+e.message);}
 }));
}
module.exports={decode,render,convert,registerVapor};
