'use strict';
const {numeric,clock}=require('./web/clock-wave');
const portOk = name => /^[$A-Za-z_][\w$]*(?:\[\d+\])?$/.test(name);
const clockOk = name => /^[A-Za-z_][\w.-]*$/.test(name);
const pinOk = pin => /^[a-z]{0,3}\d{1,4}$/i.test(pin);
const atomOk = s => /^[A-Za-z0-9_.+-]+$/.test(s);
const periodOk = s => numeric(s) && Number(s)>0 && Number.isFinite(2*Number(s)) && Number.isFinite(1000/Number(s));
const visualAttrs = {ioType:'IO_TYPE',pull:'PULL_MODE',drive:'DRIVE'};

function parseCst(line) {
  const loc=line.match(/^(\s*)IO_LOC[ \t]+"([^"]+)"[ \t]+([^ \t;]+)[ \t]*;([ \t]*(?:\/\/.*)?)$/);
  if(loc && portOk(loc[2]) && pinOk(loc[3])) return {kind:'pin',data:{port:loc[2],pin:loc[3]},indent:loc[1],tail:loc[4]};
  const elec=line.match(/^(\s*)IO_PORT[ \t]+"([^"]+)"[ \t]+([^;]+);([ \t]*(?:\/\/.*)?)$/);
  if(!elec || !portOk(elec[2])) return;
  const attrs=[];
  for(const piece of elec[3].trim().split(/\s+/)) {
    const m=piece.match(/^([A-Z_][A-Z_0-9]*)=(.+)$/);
    if(!m || !atomOk(m[2]) || attrs.some(([k])=>k===m[1])) return;
    attrs.push([m[1],m[2]]);
  }
  const data={port:elec[2],ioType:'',pull:'',drive:''};
  for(const [field,key] of Object.entries(visualAttrs)) data[field]=attrs.find(([k])=>k===key)?.[1]??'';
  return {kind:'attr',data,attrs,indent:elec[1],tail:elec[4],extra:attrs.filter(([k])=>!Object.values(visualAttrs).includes(k)).map(a=>a.join('=')).join(' ')};
}
function parseSdc(line) {
  const m=line.match(/^(\s*)create_clock[ \t]+(.+?)[ \t]+\[get_ports[ \t]+(?:\{([^}]+)\}|([^ \t\]]+))[ \t]*\]([ \t]*(?:;[ \t]*(?:#.*)?)?)$/);
  if(!m) return;
  const port=m[3]??m[4];
  if(!portOk(port) || (!m[3] && port.includes('['))) return;
  const fields=m[2].match(/\{[^{}]*\}|[^ \t{}]+/g)??[], value={};
  if(fields.length%2||fields.join(' ').replace(/\s+/g,' ')!==m[2].trim().replace(/\s+/g,' ')) return;
  for(let i=0;i<fields.length;i+=2) {
    const key=fields[i], data=fields[i+1].replace(/^\{([^}]+)\}$/,'$1').trim();
    if(!['-name','-period','-waveform'].includes(key) || Object.hasOwn(value,key)) return;
    value[key]=data;
  }
  const period=value['-period']??'',name=value['-name']??'';
  const waveform=Object.hasOwn(value,'-waveform');
  const edges=waveform?value['-waveform'].split(/\s+/):['',''];
  if(!periodOk(period)||(name&&!clockOk(name))||(waveform&&(edges.length!==2||!clock(period,true,...edges))))return;
  return {kind:'clock',data:{port,name,period,waveform,rise:edges[0],fall:edges[1]},indent:m[1],tail:m[5]};
}
function parse(text,type) {
  if(type!=='cst' && type!=='sdc') throw Error('只支持 CST / SDC 文件。');
  const eol=text.match(/\r\n|\n|\r/)?.[0]??'\n';
  const parts=text.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g).filter(Boolean);
  const rows=[], lines=[];
  let skipped=0, continuation=false;
  let tclBraces=0, tclBrackets=0, blockComment=false;
  for(const part of parts) {
    const ending=part.match(/\r\n|\n|\r$/)?.[0]??'';
    const raw=ending?part.slice(0,-ending.length):part;
    const chained=/(?:^|[^\\])(?:\\\\)*\\$/.test(raw);
    // If a simple line resembles a clock within a multi-line Tcl body, leave it raw.
    const inTclBody=type==='sdc' && (tclBraces>0 || tclBrackets>0);
    const entry=(!continuation&&!chained&&!inTclBody&&!blockComment)?(type==='cst'?parseCst:parseSdc)(raw):undefined;
    if(entry) rows.push({id:lines.length,kind:entry.kind,...entry.data,extra:entry.extra,line:lines.length+1});
    else if(raw.trim() && !/^\s*(?:\/\/|#)/.test(raw)) skipped++;
    if(type==='sdc' && !/^\s*#/.test(raw)) {
      // Conservative guard; unsupported Tcl is not evaluated.
      const unquoted=raw.replace(/"(?:\\.|[^"\\])*"/g,'').replace(/\\./g,'').replace(/;\s*#.*/,'');
      for(const ch of unquoted) {
        if(ch==='{')tclBraces++;
        if(ch==='}')tclBraces=Math.max(0,tclBraces-1);
        if(ch==='[')tclBrackets++;
        if(ch===']')tclBrackets=Math.max(0,tclBrackets-1);
      }
    }
    if(type==='cst') {
      for(const token of raw.matchAll(/\/\*|\*\/|\/\//g)) {
        if(!blockComment && token[0]==='//') break;
        if(token[0]==='/*') blockComment=true;
        if(token[0]==='*/') blockComment=false;
      }
    }
    continuation=chained;
    lines.push({raw,ending,entry});
  }
  return {type,lines,rows,eol,skipped,unsafeAppend:blockComment||continuation||tclBraces>0||tclBrackets>0};
}
function clean(value) {
  if(typeof value!=='string'||value.length>160) throw Error('字段格式无效。');
  return value.trim();
}
function validate(item,base,type) {
  const kind=item.kind;
  if(!((type==='cst'&&['pin','attr'].includes(kind))||(type==='sdc'&&kind==='clock')) || (base&&base.kind!==kind)) throw Error('约束的类型不正确。');
  const port=clean(item.port);
  if(!portOk(port)) throw Error('端口名无效。示例：sys_clk、led[0]。');
  if(kind==='pin') {
    const pin=clean(item.pin);
    if(!pinOk(pin)) throw Error('引脚名格式无效。示例：T7、F12。');
    return {port,pin};
  }
  if(kind==='attr') {
    const ioType=clean(item.ioType),pull=clean(item.pull),drive=clean(item.drive);
    if((ioType&&!atomOk(ioType))||(pull&&!atomOk(pull))||(drive&&!/^\d+$/.test(drive))) throw Error('电气属性格式无效。示例：LVCMOS33、UP、8。');
    if(!ioType&&!pull&&!drive&&!base?.extra) throw Error('至少填写一个电气属性，或删除这一行。');
    return {port,ioType,pull,drive};
  }
  const name=clean(item.name), period=clean(item.period);
  if(name&&!clockOk(name)) throw Error('时钟名无效。示例：sys_clk。');
  if(!periodOk(period)) throw Error('周期必须是大于 0 的数字（ns）。');
  if(item.waveform!==undefined&&typeof item.waveform!=='boolean') throw Error('波形开关无效。');
  const waveform=item.waveform===true;
  const rise=waveform?clean(item.rise):'', fall=waveform?clean(item.fall):'';
  if(waveform&&!clock(period,true,rise,fall)) throw Error('波形需要非负上升沿，下降沿更晚，且高电平宽度小于周期。');
  return {port,name,period,waveform,rise,fall};
}
function renderLine(kind,data,base) {
  const {port}=data;
  let out;
  if(kind==='pin')out='IO_LOC "'+port+'" '+data.pin+';';
  if(kind==='attr') {
    const attrs=new Map(base?.attrs??[]);
    for(const [field,key] of Object.entries(visualAttrs)) {
      if(data[field]) attrs.set(key,data[field]); else attrs.delete(key);
    }
    out='IO_PORT "'+port+'" '+[...attrs].map(a=>a.join('=')).join(' ')+';';
  }
  if(kind==='clock')out='create_clock '+(data.name?'-name '+data.name+' ':'')+'-period '+data.period+(data.waveform?' -waveform {'+data.rise+' '+data.fall+'}':'')+' [get_ports {'+port+'}]';
  return (base?.indent??'')+out+(base?.tail??'');
}
function render(model,changes,profile='nextpnr') {
  if(profile!=='nextpnr'&&profile!=='gowin') throw Error('请选择有效的约束工具。');
  if(!Array.isArray(changes)||changes.length>5000) throw Error('约束行过多或数据无效。');
  const edits=new Map(), appended=[], warnings=[], usedPins=new Map(), usedLocations=new Set(), clockNames=new Set(), attrs=new Set();
  for(const item of changes) {
    if(!item||typeof item!=='object') throw Error('约束行无效。');
    const existing=item.id!==null;
    const base=existing&&Number.isInteger(item.id)?model.lines[item.id]?.entry:undefined;
    if(existing&&(!base||edits.has(item.id))) throw Error('已有约束行无效或重复，请重新加载。');
    const data=validate(item,base,model.type);
    if(item.kind==='clock'&&data.waveform&&profile==='nextpnr') throw Error('nextpnr 模式不写入 -waveform。关掉该时钟的自定义边沿，或切换 Gowin EDA。');
    if(item.kind==='pin') {
      const pin=data.pin.toUpperCase();
      if(usedLocations.has(data.port)) warnings.push('端口 '+data.port+' 出现多个 IO_LOC。');
      if(usedPins.has(pin) && usedPins.get(pin)!==data.port) warnings.push('引脚 '+pin+' 被 '+usedPins.get(pin)+' 和 '+data.port+' 同时使用。');
      usedPins.set(pin,data.port);
      usedLocations.add(data.port);
    } else if(item.kind==='attr') {
      if(attrs.has(data.port)) warnings.push('端口 '+data.port+' 有多条 IO_PORT。');
      attrs.add(data.port);
    } else {
      const n=data.name||data.port;
      if(clockNames.has(n)) warnings.push('时钟名 '+n+' 在表格中重复。');
      clockNames.add(n);
    }
    const unchanged=base&&Object.keys(data).every(k=>data[k]===base.data[k]);
    if(existing) edits.set(item.id,unchanged?model.lines[item.id].raw:renderLine(item.kind,data,base));
    else appended.push(renderLine(item.kind,data));
  }
  if(model.type==='sdc'&&profile==='nextpnr'&&model.lines.some(x=>!x.entry&&/^\s*create_clock\b.*\s-waveform\b/.test(x.raw))) warnings.push('未识别的原始 create_clock 仍含 -waveform；用 nextpnr 前请核对源码。');
  if(appended.length&&model.unsafeAppend) throw Error('文件末尾有未闭合或续行的约束，请先在源码中修正，再添加新行。');
  let text=model.lines.map((line,i)=>!line.entry?line.raw+line.ending:edits.has(i)?edits.get(i)+line.ending:'').join('');
  if(appended.length) text+=(text&&!/[\r\n]$/.test(text)?model.eol:'')+appended.join(model.eol)+model.eol;
  return {text,warnings:[...new Set(warnings)]};
}
module.exports={parse,render};

