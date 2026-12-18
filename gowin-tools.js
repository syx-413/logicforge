'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {constants} = require('node:fs');

function config(v, key, fallback) {
  const setting = v.workspace.getConfiguration('hdlHoverZh').inspect('gowin.'+key);
  return setting?.globalValue ?? fallback;
}
function installDir(v) {
  const value = String(config(v,'installDir','')).trim() || '/opt/gowin-eda-ide';
  if (!path.isAbsolute(value)) throw Error('请在用户设置 hdlHoverZh.gowin.installDir 中填写绝对路径。');
  return path.normalize(value);
}
async function resolveTool(v, key, tool) {
  const fixed = key && String(config(v,key,'')).trim();
  const candidates = fixed ? [fixed] : [path.join(installDir(v),'bin',tool),'/usr/bin/'+tool,
    ...(process.env.PATH || '').split(path.delimiter).filter(p=>path.isAbsolute(p)).map(p=>path.join(p,tool))];
  for (const file of new Set(candidates)) {
    if (!path.isAbsolute(file)) continue;
    try {
      if (!(await fs.stat(file)).isFile()) continue;
      await fs.access(file,constants.X_OK);
      return file;
    } catch { /* Continue searching the user's tool directories. */ }
  }
  throw Error(fixed?'工具路径不可执行：'+fixed:'找不到 '+tool+'。请检查用户设置 hdlHoverZh.gowin.installDir。');
}
function toolEnv(v,gui=false) {
  const env={...process.env,LD_LIBRARY_PATH:path.join(installDir(v),'lib'),QT_QUICK_BACKEND:'software'};
  // In this distribution the offscreen Qt plugin still initializes GLX.
  env.QT_QPA_PLATFORM=gui?'xcb':'minimal';
  if (gui) {
    const scale=Number(config(v,'ideScale',2));
    env.QT_SCALE_FACTOR=String(Number.isFinite(scale) && scale>=.5 && scale<=4?scale:2);
    env.QT_LINUX_ACCESSIBILITY_ALWAYS_ON='1';
  }
  return env;
}
function parseDevices(csv) {
  const safe=x=>x && /^[\w./+-]+$/.test(x);
  return csv.split(/\r?\n/).flatMap(row=>{
    const [id,label,series,device,base,version,pkg]=row.split(',');
    if (![id,label,series,device,base,pkg].every(safe) || !/^(?:[ABCD]|ES)?$/.test(version)) return [];
    return [{id,label,series,device,base,version,pkg,description:device+' · '+pkg+' · '+id}];
  });
}
async function readDevices(root) {
  return parseDevices(await fs.readFile(path.join(root,'data/device/device_info.csv'),'utf8'));
}
async function nearbyProject(file) {
  if (!file) return;
  if (/\.gprj$/i.test(file)) return file;
  let dir=path.dirname(file);
  for (let i=0;i<4 && dir!==path.dirname(dir);i++,dir=path.dirname(dir)) {
    const list=await fs.readdir(dir,{withFileTypes:true}).catch(()=>[]);
    const files=list.filter(e=>e.isFile() && /\.gprj$/i.test(e.name));
    if (files.length) return files.length===1?path.join(dir,files[0].name):undefined;
  }
}
function projectId(xml) {
  return xml.match(/<Device\b[^>]*>\s*([\w-]+)\s*<\/Device>/i)?.[1];
}
async function choosePart(v,ctx,arg,{replay=false}={}) {
  const parts=await readDevices(installDir(v));
  if (!parts.length) throw Error('未找到高云器件列表，请检查安装目录。');
  const file=arg?.scheme==='file'?arg.fsPath:undefined;
  const project=await nearbyProject(file);
  const id=project ? projectId(await fs.readFile(project,'utf8')) : ctx.workspaceState.get('gowin.device');
  const match=parts.find(x=>x.id===id);
  // Only a saved waveform in a known project can skip the device picker.
  // Always let the user confirm the target for live JTAG and IP generation.
  if (replay && project && match && /\.gwd$/i.test(file)) return match;
  if (project && !match) throw Error('无法匹配工程器件，请检查 '+project+' 和安装目录。');
  if (match) parts.unshift(...parts.splice(parts.indexOf(match),1));
  const part=await v.window.showQuickPick(parts,{
    title:project?'工程器件 · '+path.basename(project)+' · '+match.device:'Gowin 目标器件',
    placeHolder:'按料号或型号搜索，请核对版本后缀和封装',matchOnDescription:true
  });
  if (part) await ctx.workspaceState.update('gowin.device',part.id);
  return part;
}

module.exports={config,installDir,resolveTool,toolEnv,parseDevices,readDevices,nearbyProject,projectId,choosePart};
