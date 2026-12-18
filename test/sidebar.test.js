const test=require('node:test'),assert=require('node:assert/strict');
const {registerSidebar}=require('../sidebar');
test('native HDL tools, grouped file dispatch, inline context and extension settings',async()=>{
 const providers={},commands={},noop=()=>{};
 const opened=[];
 const v={TreeItem:class{constructor(label,state){this.label=label;this.collapsibleState=state;}},ThemeIcon:class{},TreeItemCollapsibleState:{Collapsed:1,Expanded:2},EventEmitter:class{fire(){}},
 commands:{registerCommand:(id,fn)=>commands[id]=fn,executeCommand:(...args)=>args},
 window:{registerTreeDataProvider:(id,p)=>providers[id]=p,showTextDocument:async doc=>opened.push(doc)},
 workspace:{createFileSystemWatcher:()=>({onDidCreate:noop,onDidDelete:noop}),onDidChangeWorkspaceFolders:noop,
 openTextDocument:async uri=>({uri}),
 findFiles:async()=>['a.ipc','b.gwd','c.rao','d.sdc'].map(name=>({scheme:'file',fsPath:'/project/'+name})),asRelativePath:u=>u.fsPath}};
 registerSidebar(v,{subscriptions:[]});
 const ids=require('../package.json').contributes.commands.map(c=>c.command);
 for(const g of providers['hdlHoverZh.tools'].getChildren())for(const row of g.children)
   assert.ok(ids.includes(row.command.command)||row.command.command==='hdlHoverZh.rtlTree.focus',row.command.command);
 assert.deepEqual(commands['hdlHoverZh.settings'](),['workbench.action.openSettings','@ext:dot-hdl.hdl-hover-zh']);
 const sections=await providers['hdlHoverZh.files'].getChildren();
 assert.deepEqual(sections.map(s=>s.label),['工程与 IP 配置','引脚与时序约束','GAO 探针配置','采集波形']);
 const files=sections.flatMap(s=>s.children);
 assert.deepEqual(files.map(f=>f.command.command),['gowin.official','constraints.open','gao.create','gao.replay'].map(x=>'hdlHoverZh.'+x));
 assert.deepEqual(files.map(f=>f.contextValue),['hdlFile.ipc','hdlFile.constraint','hdlFile.rao','hdlFile.gwd']);
 assert.ok(files.every(f=>f.command.arguments[0]===f.resourceUri));
 await commands['hdlHoverZh.files.openSource'](files[1]);
 assert.equal(opened.length,1);
 assert.equal(opened[0].uri,files[1].resourceUri);
});
