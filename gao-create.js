'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {validName} = require('./ip-wizard');
const {buildRao, depths} = require('./gao-rtl');

// Only expand literal packed ranges. Parameter expressions need manual bit names.
function expand(name, first, last) {
  if (first===undefined) return [name];
  if (![first,last].every(Number.isSafeInteger) || Math.abs(first-last)>=4096) return [];
  return Array.from({length:Math.abs(first-last)+1},(_,i)=>name+'['+(first+i*Math.sign(last-first))+']');
}
function scanModules(text) {
  const clean=text.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|\x60define\b[^\n]*/g,' ')
    .replace(/\b(function|task)\b[\s\S]*?\bend\1\b/g,' ');
  const result=[];
  for (const [,name,body] of clean.matchAll(/\bmodule\s+(?:(?:automatic|static)\s+)?([\w$]+)\b([\s\S]*?)\bendmodule\b/g)) {
    if (!validName(name)) continue;
    const nets=new Map();
    const tokens=body.match(/[\w$]+|[^\s]/g)||[];
    const decl=/^(input|inout|output|wire|reg|logic|bit|tri)$/;
    for (let i=0;i<tokens.length;i++) {
      if (!decl.test(tokens[i])) continue;
      let j=i+1;
      while (decl.test(tokens[j]) || /^(signed|unsigned|var)$/.test(tokens[j])) j++;
      let first,last;
      if (tokens[j]==='[') {
        if (!/^\d+$/.test(tokens[j+1]) || tokens[j+2]!==':' ||
            !/^\d+$/.test(tokens[j+3]) || tokens[j+4]!==']') continue;
        first=+tokens[j+1]; last=+tokens[j+3]; j+=5;
      }
      while (validName(tokens[j])) {
        const net=tokens[j++];
        if (![';',',',')','='].includes(tokens[j])) break;
        const bits=expand(net,first,last);
        if (bits.length) nets.set(net,bits);
        if (tokens[j]==='=') {
          let nesting=0;
          while (j<tokens.length && tokens[j]!==';' && (nesting || ![',',')'].includes(tokens[j]))) {
            const t=tokens[j++];
            if ('([{'.includes(t)) nesting++;
            if (')]}'.includes(t)) nesting--;
          }
        }
        if (tokens[j++]!==',') break;
      }
    }
    result.push({name,nets});
  }
  return result;
}

function manualBits(text) {
  return text.trim().split(/[,，\s]+/).flatMap(token=>{
    const range=token.match(/^([a-zA-Z_]\w*)\[(\d+):(\d+)\]$/);
    if (!range) return [token];
    const bits=expand(range[1],+range[2],+range[3]);
    if (!bits.length) throw Error('请拆分过长的总线范围，每次至多展开 4096 位。');
    return bits;
  });
}

async function createRao(v,arg) {
  const win=v.window;
  const manual='手动输入';
  const title='Gowin RTL 逻辑分析仪';
  const pick=(items,placeHolder,canPickMany=false)=>win.showQuickPick(items,{title,placeHolder,canPickMany});
  const source=arg?.fsPath ? arg : win.activeTextEditor?.document.uri;
  const uri=source?.scheme==='file' && /\.sv$|\.v$/i.test(source.fsPath) ? source :
    (await win.showOpenDialog({title:'选择 Verilog 或 SystemVerilog 文件',filters:{HDL:['v','sv']},canSelectMany:false}))?.[0];
  if (!uri) return;
  const modules=scanModules((await v.workspace.openTextDocument(uri)).getText());
  const chooseName=async (names,prompt)=>{
    const selected=names.length ? await pick([...names,manual],prompt) : manual;
    return selected===manual ? win.showInputBox({title:prompt,validateInput:s=>validName(s)?undefined:'请输入简单标识符，最多 63 个字符。'}) : selected;
  };
  const moduleName=await chooseName(modules.map(m=>m.name),'选择待观测的模块');
  if (!moduleName) return;
  const nets=modules.find(m=>m.name===moduleName)?.nets || new Map();
  const clocks=[...nets.keys()].filter(n=>nets.get(n)[0]===n);
  clocks.sort((a,b)=>Number(/clk|clock/i.test(b))-Number(/clk|clock/i.test(a)));
  const clock=await chooseName(clocks,'选择单比特采样时钟');
  if (!clock) return;
  const choices=[];
  for (const [net,bits] of nets) {
    if (net===clock) continue;
    if (net!==bits[0]) choices.push({label:net,description:'全部 '+bits.length+' 位',bits});
    for (const bit of bits) choices.push({label:bit,bits:[bit]});
  }
  const selected=choices.length ? await pick([...choices,{label:manual}],'多选探针，可选整条总线、单个位或手动输入',true) : [{label:manual}];
  if (!selected?.length) return;
  const signals=[...new Set(selected.flatMap(item=>item.bits||[]))];
  if (selected.some(item=>item.label===manual)) {
    const extra=await win.showInputBox({title:'追加探针，使用空格或逗号分隔',placeHolder:'valid data[3:0] count[7]',
      validateInput:text=>{
        try { buildRao({moduleName,clock,signals:signals.concat(manualBits(text)),depth:256}); }
        catch (e) {return e.message;}
      }});
    if (!extra) return;
    signals.push(...manualBits(extra));
  }
  const trigger=await pick(signals,'选择触发信号');
  if (!trigger) return;
  const mode=await pick([{label:'上升沿',edge:'R'},{label:'下降沿',edge:'F'},{label:'双边沿',edge:'B'}],'触发条件 · '+trigger);
  if (!mode) return;
  const depth=await pick([1024,...depths.filter(d=>d!==1024)].map(String),'选择采样深度（单段，共 '+signals.length+' 位）');
  if (!depth) return;
  const triggerAt=await pick([{label:'起点',position:0},{label:'中间',position:Number(depth)/2},
    {label:'末尾',position:Number(depth)-1}],'触发位置 · 选择中间可保留触发前后的数据');
  if (!triggerAt) return;
  const xml=buildRao({moduleName,clock,edge:mode.edge,position:triggerAt.position,signals:[trigger,...signals.filter(s=>s!==trigger)],depth:Number(depth)});
  const target=await win.showSaveDialog({title:'保存 RTL GAO 配置',filters:{'RTL GAO':['rao']},
    defaultUri:v.Uri.file(path.join(path.dirname(uri.fsPath),moduleName+'.rao'))});
  if (!target) return;
  if (target.scheme!=='file' || !/\.rao$/i.test(target.fsPath)) throw Error('请选择本机 .rao 文件。');
  await fs.writeFile(target.fsPath,xml,{flag:'wx'});
  await win.showTextDocument(target);
  await win.showInformationMessage('请将 .rao 加入 Gowin 工程，重新编译并将对应设计下载到板上，再用 GAO 采集。配置文件本身无法抓取信号。');
}
module.exports={createRao,scanModules,manualBits};
