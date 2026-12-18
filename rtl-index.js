'use strict';
const id = s => typeof s === 'string' && (/^[A-Za-z_][A-Za-z0-9_$]*$/.test(s) || /^\\\S+$/.test(s));
const tokenPattern = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\\\S+|\x60(?:include|define|undef|ifdef|ifndef|elsif|else|endif|timescale|default_nettype|resetall)\b(?:\\\r?\n|[^\r\n])*|\x60[A-Za-z_][A-Za-z0-9_$]*|\$?[A-Za-z_][A-Za-z0-9_$]*|\d[\w']*|::|[^\s]/g;
const skipAreas = {__proto__:null,function:'endfunction', task:'endtask', class:'endclass',
  property:'endproperty', sequence:'endsequence', covergroup:'endgroup',
  specify:'endspecify', clocking:'endclocking'};
const reserved = new Set(('assign always always_comb always_ff always_latch initial final if else for foreach while do repeat forever case casex casez endcase begin end generate endgenerate assert assume cover restrict property sequence input output inout ref wire reg logic bit var int integer shortint longint byte time real realtime shortreal string chandle event signed unsigned parameter localparam genvar typedef struct union enum import export bind force release return wait automatic static virtual rand const unique priority default and or buf not xor xnor nand nor tran pullup pulldown bufif0 bufif1 notif0 notif1 tranif0 tranif1 cmos nmos pmos rcmos rnmos rpmos rtran rtranif0 rtranif1').split(' '));
const opener = {__proto__:null,'(':')','[':']','{':'}'};
function lex(text) {
  return [...text.matchAll(tokenPattern)]
    .filter(m => !m[0].startsWith('//') && !m[0].startsWith('/*') && !m[0].startsWith('\x60'))
    .map(m => ({v:m[0][0]==='"' ? '<string>' : m[0], offset:m.index}));
}
function closing(tokens, start, end=tokens.length) {
  const stack = [opener[tokens[start]?.v]];
  if (!stack[0]) return -1;
  for (let i=start+1;i<end;i++) {
    const s=tokens[i].v;
    if (opener[s]) stack.push(opener[s]);
    else if (s===stack.at(-1)) {
      stack.pop(); if (!stack.length) return i;
    }
  }
  return -1;
}
function moduleBlocks(text, uri) {
  const tokens=lex(text), out=[];
  for (let i=0;i<tokens.length;i++) {
    if (!['module','macromodule'].includes(tokens[i].v) || tokens[i-1]?.v==='extern') continue;
    const n=i+(['automatic','static'].includes(tokens[i+1]?.v)?2:1);
    if (!id(tokens[n]?.v)) continue;
    let header=n+1;
    for (;header<tokens.length && ![';','endmodule','module','macromodule'].includes(tokens[header].v);header++) {
      if (opener[tokens[header].v]) {
        const stop=closing(tokens,header);
        if (stop<0) break;
        header=stop;
      }
    }
    if (tokens[header]?.v!==';') continue;
    let end=header+1;
    while (end<tokens.length && !['endmodule','module','macromodule'].includes(tokens[end].v)) end++;
    out.push({name:tokens[n].v, uri, offset:tokens[n].offset, body:tokens.slice(header+1,end)});
    i=tokens[end]?.v==='endmodule'?end:end-1;
  }
  return out;
}
function instances(body, known) {
  const value = i => body[i]?.v;
  const out=[];
  for (let i=0;i<body.length;i++) {
    const type=value(i);
    if (skipAreas[type] && !['assert','assume','cover','restrict'].includes(value(i-1))) {
      const end=body.findIndex((t,j)=>j>i && t.v===skipAreas[type]);
      if (end>=0) {i=end; continue;}
    }
    if (!id(type) || reserved.has(type) || ['.', '::', 'bind','virtual'].includes(value(i-1))) continue;
    if (!known.has(type) && i>0 && ![';',')',':','begin','end','else','generate'].includes(value(i-1))) continue;
    let j=i+1;
    if (value(j)==='#') {
      const end=closing(body,j+1);
      if (end<0) continue;
      j=end+1;
    }
    const group=[];
    while (id(value(j)) && !reserved.has(value(j))) {
      const name=body[j++];
      while (value(j)==='[') {
        const end=closing(body,j);
        if (end<0) break;
        j=end+1;
      }
      if (value(j)!=='(') break;
      const end=closing(body,j);
      if (end<0) break;
      group.push({type,name:name.v,offset:name.offset});
      j=end+1;
      if (value(j)!==',') break;
      j++;
    }
    if (group.length && value(j)===';') {
      out.push(...group);
      i=j;
    }
  }
  return out;
}
function buildIndex(files) {
  const modules=new Map(), duplicates=[];
  for (const f of files) {
    for (const m of moduleBlocks(f.text,f.uri)) {
      if (modules.has(m.name)) duplicates.push(m.name);
      else modules.set(m.name,m);
    }
  }
  for (const m of modules.values()) {
    m.children=instances(m.body,modules);
    delete m.body;
  }
  return {modules,duplicates:[...new Set(duplicates)]};
}
const tbName=name=>/(?:^tb_|_tb$|^testbench$)/i.test(name);
function pickRoots(modules, preferred, explicit) {
  if (explicit && modules.has(explicit)) return [modules.get(explicit)];
  if (preferred && modules.has(preferred)) return [modules.get(preferred)];
  const nodes=[...modules.values()];
  const design=nodes.filter(m=>!tbName(m.name));
  const pool=design.length?design:nodes;
  const incoming=new Set(pool.flatMap(m=>m.children.map(c=>c.type)));
  const roots=pool.filter(m=>!incoming.has(m.name));
  return (roots.length?roots:pool).sort((a,b)=>a.name.localeCompare(b.name));
}
function readTop(text) {
  const sections=new Map();
  let current='';
  for (const raw of text.split(/\r?\n/)) {
    const line=raw.trim();
    if (!line || /^[;#]/.test(line)) continue;
    const section=line.match(/^\[([^\]]+)\]/);
    if (section) {current=section[1]; continue;}
    const key=line.match(/^(top-module|default-env)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^#;\s]+))/);
    if (key) {if (!sections.has(current)) sections.set(current,{});sections.get(current)[key[1]]=key[2]??key[3]??key[4];}
  }
  const def=sections.get('apio')?.['default-env'];
  const envs=[...sections.keys()].filter(x=>x.startsWith('env:'));
  return (def && sections.get('env:'+def)?.['top-module'])
    || (envs.length===1 && sections.get(envs[0])['top-module'])
    || sections.get('common')?.['top-module'] || sections.get('')?.['top-module']
    || envs.map(x=>sections.get(x)['top-module']).find(Boolean);
}
module.exports={buildIndex,pickRoots,readTop};

