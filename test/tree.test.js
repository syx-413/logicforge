'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {buildIndex,pickRoots,readTop}=require('../rtl-index');
const {registerTree}=require('../rtl-tree');
const src=(uri,text)=>({uri,text});
const top='module uart_demo_top(input wire clk); uart_tx #( .CLKS_PER_BIT(434) ) u_tx(.sys_clk(clk)); endmodule';
const tx='module uart_tx #(parameter CLKS_PER_BIT=434)(input wire sys_clk); endmodule';
const tb='module uart_demo_top_tb; uart_demo_top dut(); endmodule';

test('reads current UART fixture and finds the TX instance with exact source offset',()=>{
  const d=buildIndex([src('top.v',top),src('tx.v',tx),src('tb.sv',tb)]);
  assert.deepEqual(pickRoots(d.modules).map(x=>x.name),['uart_demo_top']);
  assert.deepEqual(d.modules.get('uart_demo_top').children,[{type:'uart_tx',name:'u_tx',offset:top.indexOf('u_tx')}]);
  assert.deepEqual(pickRoots(d.modules,'uart_demo_top','uart_demo_top_tb').map(x=>x.name),['uart_demo_top_tb']);
});

test('handles nested parameters, arrays, multiple instances and missing definitions',()=>{
  const t='module top; generate if (G) begin : nested\n leaf #(.N(foo(1, {2,3}))) a[1:0](.p(Bus[0])), b();\n end else begin\n vendor_ip missing(); end endgenerate endmodule';
  const d=buildIndex([src('a.sv',t),src('b.sv','module leaf; endmodule')]);
  assert.deepEqual(d.modules.get('top').children.map(x=>[x.type,x.name]),[['leaf','a'],['leaf','b'],['vendor_ip','missing']]);
});

test('ignores misleading code inside comments, strings and task bodies; keeps duplicate warning',()=>{
  const t='// module bad; endmodule\nmodule top; initial $display("module bogus;");\ntask a(); real zz; foo fake(); endtask\n/* leaf x(); */ leaf good(); endmodule';
  const d=buildIndex([src('a.sv',t),src('b.sv','module leaf; endmodule'),src('c.sv','module leaf; endmodule')]);
  assert.deepEqual([...d.modules.keys()],['top','leaf']);
  assert.deepEqual(d.duplicates,['leaf']);
  assert.deepEqual(d.modules.get('top').children.map(x=>x.name),['good']);
});

test('resolves Apio default environment and TOML top-module',()=>{
  assert.equal(readTop('[apio]\ndefault-env = sram\n[common]\ntop-module = common\n[env:sram]\ntop-module = uart_demo_top\n[env:other]\ntop-module = other'),'uart_demo_top');
  assert.equal(readTop('[env:sram]\nboard = logicpi-fpga-g1\ntop-module = uart_demo_top ; inline comment'),'uart_demo_top');
  assert.equal(readTop('board = "logicpi-fpga-g1"\ntop-module = "uart_demo_top"'),'uart_demo_top');
});

test('real UART project source chooses top and has testbench-to-top and top-to-TX edges',{skip:!require('fs').existsSync('../logicpi-g1-uart-tx/rtl/uart_demo_top.v')},()=>{
  const root='../logicpi-g1-uart-tx/';
  const paths=['rtl/uart_tx.v','rtl/uart_demo_top.v','sim/uart_tx_tb.sv','sim/uart_demo_top_tb.sv'];
  const d=buildIndex(paths.map(p=>src(p,readFileSync(root+p,'utf8'))));
  assert.equal(pickRoots(d.modules,readTop(readFileSync(root+'apio.ini','utf8')))[0].name,'uart_demo_top');
  assert.deepEqual(d.modules.get('uart_demo_top').children.map(x=>x.name),['u_tx']);
  assert.equal(d.modules.get('uart_demo_top_tb').children[0].type,'uart_demo_top');
});

test('sidebar provider creates tree, opens instance/definition and stops on cycles',async()=>{
  const uri=path=>({path,toString:()=>path});
  const root={uri:uri('/project')};
  const docs=new Map([
    ['/project/apio.ini','[env:sram]\ntop-module=uart_demo_top'],
    ['/project/rtl/uart_demo_top.v',top],
    ['/project/rtl/uart_tx.v',tx.replace('endmodule','uart_demo_top loopback(); endmodule')],
    ['/project/sim/uart_demo_top_tb.sv',tb],
  ]);
  const commands={};
  const returnsDisposable=()=>({});
  let provider;
  const opened=[];
  const fake={
    window:{
      createTreeView(id,opts) {assert.equal(id,'hdlHoverZh.rtlTree'); provider=opts.treeDataProvider; return {};},
      showTextDocument(doc,opts) {opened.push([doc.uri.path,opts.selection.start]);},
      onDidChangeActiveTextEditor:returnsDisposable,
      showQuickPick:async opts=>opts.find(o=>o.mode==='uart_demo_top_tb'),
    },
    workspace:{
      workspaceFolders:[root],
      findFiles:async()=>[...docs.keys()].filter(x=>/\.(?:sv|v)$/.test(x)).map(uri),
      openTextDocument:async u=>{if(!docs.has(u.path)) throw Error('missing');return {uri:u,getText:()=>docs.get(u.path),positionAt:i=>i};},
      asRelativePath:u=>u.path,
      createFileSystemWatcher:()=>({onDidChange:returnsDisposable,onDidCreate:returnsDisposable,onDidDelete:returnsDisposable}),
      onDidSaveTextDocument:returnsDisposable,onDidChangeWorkspaceFolders:returnsDisposable,
    },
    commands:{registerCommand(name,fn){commands[name]=fn;return {};}},
    Uri:{joinPath:(u,name)=>uri(u.path+'/'+name)},
    RelativePattern:class {},
    EventEmitter:class {fire(){}},
    TreeItem:class {constructor(label,collapsibleState){Object.assign(this,{label,collapsibleState});}},
    TreeItemCollapsibleState:{None:0,Collapsed:1},
    ThemeIcon:class {},
    Range:class {constructor(start,end){Object.assign(this,{start,end});}}
  };
  registerTree(fake,{subscriptions:[]});
  const [main]=await provider.getChildren();
  assert.equal(main.label,'uart_demo_top');
  const [child]=await provider.getChildren(main);
  assert.equal(provider.getTreeItem(child).description,'uart_tx');
  await commands['hdlHoverZh.rtl.open'](child);
  await commands['hdlHoverZh.rtl.definition'](child);
  assert.deepEqual(opened,[['/project/rtl/uart_demo_top.v',top.indexOf('u_tx')],['/project/rtl/uart_tx.v',tx.indexOf('uart_tx')]]);
  const [loop]=await provider.getChildren(child);
  assert.equal(loop.cycle,true);
  assert.deepEqual(await provider.getChildren(loop),[]);
  await commands['hdlHoverZh.rtl.selectTop']();
  assert.equal((await provider.getChildren())[0].label,'uart_demo_top_tb');
});
