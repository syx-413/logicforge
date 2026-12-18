'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const run=require('node:util').promisify(require('node:child_process').execFile);
const {validName}=require('./ip-wizard');
const {tclWord}=require('./gowin-ip-model');
const {projectId}=require('./gowin-tools');
const catalog={
 fifo_sc:['同步 FIFO','FIFO_SC/fifo_sc'],sp:['单口 RAM','RAM_SP/sp'],
 sdp:['简单双口 RAM','RAM_SDPB/sdpb'],dp:['真双口 RAM','RAM_DPB/dpb'],
 rom:['只读 ROM','RAM_pROM/prom'],pll:['rPLL 时钟','rPLL/pll']
};
async function supported(root,part){
 const result=[];
 for(const [kind,[label,file]] of Object.entries(catalog)){
  if(kind==='pll'&&part.device!=='GW2A-18C')continue;
  const xml=await fs.readFile(path.join(root,'ipcore',file+'.ipspec'),'utf8').catch(()=>'');
  const map=new Map([...xml.matchAll(/<device supported="(true|false)">([\w-]+)-\*<\/device>/g)].map(m=>[m[2],m[1]]));
  if((map.get(part.device)??map.get(part.series))==='true')result.push({kind,label});
 }
 return result;
}
function model(j){
 const {kind,name,width:w,depth:d}=j;
 if(!Object.hasOwn(catalog,kind)||!validName(name))throw Error('请填写有效 Verilog 模块名，避开保留字。');
 let inputs,outputs,summary,div;
 if(kind==='pll'){
  // Conservative fixed profiles for the LogicPi 50 MHz oscillator.
  div=new Map([[25,[2,1,32]],[50,[1,1,16]],[75,[2,3,8]],[100,[1,2,8]],[125,[2,5,8]],[150,[1,3,4]],[200,[1,4,4]]]).get(j.mhz);
  if(!div)throw Error('请选择支持的输出频率。');
  inputs=['clkin'];outputs=['clkout','lock'];summary='50 → '+j.mhz+' MHz · IDIV / FBDIV / ODIV = '+div.join(' / ');
 }else{
  if(![8,16,32].includes(w)||![32,64,128,256,512,1024,2048,4096].includes(d))throw Error('位宽或深度不支持。');
  const a=Math.log2(d);
  summary=w+' bit × '+d+' · '+w*d/8+' B';
  if(kind==='fifo_sc'){
   inputs=[['Data',w],'Clk','WrEn','RdEn','Reset'];outputs=['Almost_Empty','Almost_Full',['Q',w],'Empty','Full'];
   summary+=' · 将空 4 / 将满 '+(d-4);
  }else if(kind==='dp'){
   inputs=['a','b'].flatMap(s=>['clk'+s,'oce'+s,'ce'+s,'reset'+s,'wre'+s,['ad'+s,a],['din'+s,w]]);
   outputs=[['douta',w],['doutb',w]];
  }else{
   outputs=[['dout',w]];
   inputs=kind==='sdp'?['clka','cea','reseta','clkb','ceb','resetb','oce',['ada',a],['din',w],['adb',a]]:
    ['clk','oce','ce','reset',...(kind==='sp'?['wre',['din',w]]:[]),['ad',a]];
  }
 }
 const normalize=x=>typeof x==='string'?[x,1]:x;
 inputs=inputs.map(normalize);outputs=outputs.map(normalize);
 const template=name+' u_'+name+' (\n'+inputs.concat(outputs).map(([n])=>'    .'+n+'('+n+')').join(',\n')+'\n);';
 return {inputs,outputs,template,summary,div};
}
function initData(j){
 const data=(j.hex||'').trim().split(/[,\s]+/).filter(Boolean);
 if(data.length>j.depth||data.some(s=>!/^[\da-f]+$/i.test(s)||s.length>j.width/4))throw Error('请用空格分隔十六进制字，检查位宽和深度。');
 return ['#File_format=Hex','#Address_depth='+j.depth,'#Data_width='+j.width,
 ...Array.from({length:j.depth},(_,i)=>(data[i]||'0').padStart(j.width/4,'0')),''].join('\n');
}
function script(j,p){
 const {kind:k,name:n,width:w,depth:d}=j;
 const props=k==='fifo_sc'?{Write_Depth:d,Write_Data_Width:w,Almost_Full_Set:d-4,Almost_Empty_Set:4}:
 ['dp','sdp'].includes(k)?{Address_Depth_A:d,Data_Width_A:w,Address_Depth_B:d,Data_Width_B:w}:{Address_Depth:d,Data_Width:w};
 return [
 'create_project -name work -dir [pwd] -pn '+tclWord(p.label)+(p.version?' -device_version '+tclWord(p.version):''),
 'create_ipc -name '+k+' -module_name '+n+' -language Verilog -file_name '+n,
 'set ip [get_ips '+n+']',
 'set_property -dict [list '+Object.entries(props).map(([key,value])=>'CONFIG.'+key+' '+value).join(' ')+
 (k==='rom'?' CONFIG.Memory_Initialization_File [file normalize [file join [pwd] .. init.mi]]':'')+'] $ip',
 'generate_target $ip','puts DONE','exit 0',''].join('\n');
}
function pll(j,p,dir,[i,f,o]){
 const opts={series:p.series,device:p.device,package:p.pkg,part_number:p.label,mod_name:j.name,file_name:j.name,path:dir+'/',
 type:'PLL',rPll:true,file_type:'vlg',dev_type:p.device,dyn_idiv_sel:false,idiv_sel:i,dyn_fbdiv_sel:false,fbdiv_sel:f,
 dyn_odiv_sel:false,odiv_sel:o,dyn_sdiv_sel:6,dyn_da_en:false,rst_sig:false,rst_sig_p:false,fclkin:50,clkfb_sel:0,
 en_lock:true,clkout_bypass:false,en_clkoutp:false,clkoutp_bypass:false,psda_sel:0,dutyda_sel:8,en_clkoutd:false,
 clkoutd_bypass:false,clkoutd_src:'CLKOUT',en_clkoutd3:false};
 return Object.entries(opts).map(([key,value])=>'-'+key+' '+value+'\n').join('');
}
async function generate(root,tool,env,p,j){
 const m=model(j), n=j.name;
 if(!(await supported(root,p)).some(x=>x.kind===j.kind))throw Error('器件不支持该核。');
 const dir=await fs.mkdtemp('/tmp/hdl-core-');
 try{
  const files={};
  if(j.kind==='rom'){
   files['init.mi']=initData(j);
   await fs.writeFile(path.join(dir,'init.mi'),files['init.mi']);
  }
  const isPll=j.kind==='pll';
  await fs.writeFile(path.join(dir,'job'),isPll?pll(j,p,dir,m.div):script(j,p));
  const {stdout,stderr}=await run(isPll?path.join(root,'bin/GowinModGen'):tool,isPll?['-do','job']:['job'],{cwd:dir,env,timeout:90000});
  const error=(stdout+stderr).match(/^\s*(ERROR|FATAL|FAILED).*$/im);
  if(error||!(isPll?/MG0007/:/^DONE\s*$/m).test(stdout))throw Error(error?.[0]||stderr||'生成未完成');
  const src=isPll?dir:path.join(dir,'work/src',n);
  for(const suffix of ['.v','_tmp.v',...(!isPll?['.ipc']:[]),...(j.kind==='fifo_sc'?['.vo']:[])]){
   let data=await fs.readFile(path.join(src,n+suffix),'utf8');
   if(!data.trim())throw Error('生成文件为空');
   if(suffix==='.ipc'){
    if(!data.includes('target_device='+p.id+'\n'))throw Error('器件不一致');
    data=data.replace(/^MEM_FILE=.*$/m,'MEM_FILE=init.mi');
   }
   files[n+suffix]=data;
  }
  const template=files[n+'_tmp.v'];
  for(const [ports,dirName] of [[m.inputs,'input'],[m.outputs,'output']])for(const [pin,width] of ports){
   const line=template.split('\n').find(s=>s.includes('.'+pin+'('));
   if(!line?.includes('//'+dirName+' '+(width>1?'['+(width-1)+':0] ':'')+pin))throw Error('端口校验失败 '+pin);
  }
  if(j.kind==='fifo_sc'){
   const param=await fs.readFile(path.join(src,'temp/FIFO_SC/fifo_sc_parameter.v'),'utf8');
   if(!param.includes('DEPTH = '+j.depth+';')||!param.includes('DSIZE = '+j.width+';'))throw Error('FIFO 参数校验失败');
  }
  if(isPll&&!['IDIV_SEL','FBDIV_SEL','ODIV_SEL'].every((k,i)=>files[n+'.v'].includes('.'+k+' = '+(m.div[i]-(i===2?0:1))+';')))throw Error('PLL 分频参数校验失败');
  files[n+'.hdlip.json']=JSON.stringify({...j,device:p.id},null,2)+'\n';
  return files;
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
function insert(xml,device,relative){
 if(projectId(xml)!==device||xml.split('</FileList>').length!==2)throw Error('工程器件不匹配或文件列表无效。');
 if(!/^src\/[a-zA-Z_]\w*\/[a-zA-Z_]\w*\.v$/.test(relative))throw Error('无效导入路径');
 if(xml.includes('/'+path.basename(relative)+'"'))throw Error('工程中已有同名文件。');
 return xml.replace(/([ \t]*)<\/FileList>/,(_,indent)=>indent+'    <File path="'+relative+'" type="file.verilog" enable="1"/>'+(xml.includes('\r\n')?'\r\n':'\n')+indent+'</FileList>');
}
module.exports={catalog,supported,model,initData,generate,insert};
