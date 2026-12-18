'use strict';
const path=require('node:path');

function tclWord(s) {
  if(typeof s!=='string'||/[\u0000-\u001f\u007f]/.test(s))throw Error('路径或属性含控制字符。');
  return '"'+s.replace(/[\\"$\[\]{}]/g,c=>'\\'+c)+'"';
}
function filePath(s,ext) {
  if(typeof s!=='string'||!path.isAbsolute(s)||path.extname(s).toLowerCase()!=='.'+ext) throw Error('请选择本机的 .'+ext+' 文件。');
  return tclWord(s);
}
function properties(text='') {
  if(typeof text!=='string'||text.length>12000)throw Error('属性列表过大或格式不正确。');
  const entries=[], keys=new Set();
  for(const [i,line] of text.split(/\r?\n/).entries()){
    if(!line.trim()||line.trimStart().startsWith('#'))continue;
    const row=line.match(/^\s*(?:CONFIG\.)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if(!row||row[2].length>240)throw Error('属性第 '+(i+1)+' 行应为 名称=值，例如 Data_Width=8。');
    if(keys.has(row[1]))throw Error('属性重复：'+row[1]);
    keys.add(row[1]);entries.push(['CONFIG.'+row[1],row[2]]);
  }
  if(entries.length>60)throw Error('一次最多配置 60 个属性。');
  return entries;
}
function script({project,ipc,moduleName,values,mode,tclOut}) {
  const projectWord=filePath(project,'gprj'), ipcWord=filePath(ipc,'ipc');
  if(typeof moduleName!=='string'||!/^[A-Za-z_][A-Za-z_0-9]{0,95}$/.test(moduleName))throw Error('模块名需与 IP 配置里的 Module Name 一致，例如 FIFO_Top。');
  if(!['inspect','generate','write_tcl'].includes(mode))throw Error('无效的操作。');
  const props=mode==='generate'?properties(values):[];
  const body=[
    'open_project '+projectWord,
    'read_ipc '+ipcWord,
    'set selected_ip [get_ips '+tclWord(moduleName)+']',
    'if {$selected_ip eq ""} { error "No matching IP object; check Module Name." }',
  ];
  if(mode==='inspect')body.push('report_property $selected_ip');
  else if(mode==='write_tcl')body.push('write_ip_tcl $selected_ip '+filePath(tclOut,'tcl'));
  else {
    if(props.length)body.push('set_property -dict [list '+props.flat().map(tclWord).join(' ')+'] $selected_ip');
    body.push('generate_target $selected_ip');
  }
  return [
    '# HDL Gowin IP - '+mode+' (no -force)',
    'if {[catch {',
    ...body.map(s=>'  '+s),
    '} detail]} {',
    '  puts stderr $detail',
    '  exit 1',
    '}',
    'puts "HDL_GOWIN_IP_COMMANDS_DONE"',
    'exit 0',
    '',
  ].join('\n');
}
function ipcInfo(text) {
  const fields=Object.create(null);
  let general=false;
  for(const line of text.split(/\r?\n/)){
    if(line.trim().startsWith('['))general=/^\[general\]$/i.test(line.trim());
    const match=general && line.match(/^\s*(module|type|target_device)\s*=\s*([\w-]+)\s*$/i);
    if(match)fields[match[1].toLowerCase()]=match[2];
  }
  return {
    moduleName:/^[a-z_]\w{0,95}$/i.test(fields.module||'')?fields.module:'',
    type:fields.type?.toLowerCase()||'',
    device:fields.target_device||''
  };
}
const ipcModule=text=>ipcInfo(text).moduleName;
module.exports={ipcInfo,ipcModule,tclWord,properties,script};
