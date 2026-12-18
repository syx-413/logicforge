'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {spawnSync}=require('node:child_process');
const {script,properties}=require('../gowin-ip-model');
const base={project:'/tmp/LogicPi G1/top.gprj',ipc:'/tmp/LogicPi G1/fifo.ipc',moduleName:'FIFO_Top'};
test('query is read-only in the generated script; synthesis and programming are not emitted',()=>{
  const t=script({...base,mode:'inspect',values:'Data_Width=8'});
  assert.match(t,/open_project "\/tmp\/LogicPi G1\/top\.gprj"/);
  assert.match(t,/read_ipc "\/tmp\/LogicPi G1\/fifo\.ipc"/);
  assert.match(t,/report_property \$selected_ip/);
  assert.doesNotMatch(t,/^\s*(?:generate_target|set_property|run|source|saveto)\b/m);
});
test('generation preserves a batch of related properties and never uses -force',()=>{
  const t=script({...base,mode:'generate',values:'Data_Width=8\nCONFIG.Write_Depth=16\nRead_Depth=16'});
  assert.match(t,/set_property -dict \[list "CONFIG.Data_Width" "8" "CONFIG.Write_Depth" "16" "CONFIG.Read_Depth" "16"\] \$selected_ip/);
  assert.match(t,/generate_target \$selected_ip\n/);
  assert.doesNotMatch(t,/generate_target .* -force/);
});
test('validates file types, absolute paths, property names, and module names',()=>{
  for(const v of [{project:'test.gprj'},{ipc:'/tmp/source.tcl'},{moduleName:'M; exit'},{moduleName:'7fifo'}]){
    assert.throws(()=>script({...base,mode:'inspect',...v}));
  }
  assert.throws(()=>properties('WIDTH=8\nCONFIG.WIDTH=9'),/重复/);
  assert.throws(()=>properties('set width 8'),/名称=值/);
});
const haveTcl=!spawnSync('tclsh',{input:'exit\n'}).error;
test('Tcl executes previewed commands in order with path spaces and literal property values',{skip:!haveTcl},()=>{
  const stubs=[
    'proc open_project {file} {puts "PROJECT:$file"}',
    'proc read_ipc {file} {puts "IPC:$file"}',
    'proc get_ips {name} {return $name}',
    'proc set_property {flag kv obj} {puts "SET:$flag:[lindex $kv 1]:[lindex $kv 3]:$obj"}',
    'proc generate_target {obj} {puts "GENERATE:$obj"}',
  ].join('\n')+'\n';
  const chosen={...base,project:'/tmp/logic[pi]$g/top.gprj',mode:'generate',
                values:'WIDTH=8\nName=[error INJECTION]; $unbound "literal" \\path'};
  const r=spawnSync('tclsh',{input:stubs+script(chosen),encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stderr,'');
  assert.deepEqual(r.stdout.trimEnd().split('\n'),[
    'PROJECT:/tmp/logic[pi]$g/top.gprj',
    'IPC:/tmp/LogicPi G1/fifo.ipc',
    'SET:-dict:8:[error INJECTION]; $unbound "literal" \\path:FIFO_Top',
    'GENERATE:FIFO_Top',
    'HDL_GOWIN_IP_COMMANDS_DONE',
  ]);
});
test('Tcl stops if the requested module is missing, instead of generating all',{skip:!haveTcl},()=>{
  const stubs='proc open_project {file} {}\nproc read_ipc {file} {}\nproc get_ips {name} {return ""}\nproc generate_target {obj} {puts WRONG}\n';
  const r=spawnSync('tclsh',{input:stubs+script({...base,mode:'generate'}),encoding:'utf8'});
  assert.equal(r.status,1);
  assert.match(r.stderr,/No matching IP/);
  assert.doesNotMatch(r.stdout,/WRONG|HDL_GOWIN_IP_COMMANDS_DONE/);
});

