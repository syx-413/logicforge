'use strict';
const path = require('node:path');
const prefix = 'hdlHoverZh.';

const toolGroups = [
  ['常用工作流', true, [
    ['Gowin 构建与烧录', 'gowin.build', 'rocket', 'gw_sh · .fs'],
    ['GAO 实板采集控制台', 'gao.console', 'debug-alt', 'gao_sh'],
    ['GAO 探针配置', 'gao.create', 'symbol-event', '.rao'],
    ['GAO 波形回放', 'gao.replay', 'graph-line', '.gwd'],
    ['CST / SDC 约束编辑', 'constraints.open', 'settings', '引脚 · 时钟'],
    ['高云 IP 可视化配置', 'gowin.editor', 'circuit-board', '内嵌生成'],
    ['Apio / RTL IP 配置', 'ip.editor', 'circuit-board', '纯 Verilog'],
    ['RTL 模块层级树', 'rtlTree.focus', 'list-tree', '源码层级'],
  ]],
  ['实板调试与波形', true, [
    ['快速单次采集', 'gao.capture', 'record', '单次导出'],
    ['打开官方分析仪', 'gao.open', 'pulse', 'gao_analyzer'],
    ['用 VaporView 打开', 'gao.vapor', 'graph-line', 'VCD 转换'],
  ]],
  ['更多与官方工具', false, [
    ['独立 Verilog IP 向导', 'ip.generate', 'add', '分步选择'],
    ['官方 IP 核生成器（外部）', 'gowin.official', 'circuit-board', 'gw_ide'],
    ['新建官方 IP 配置', 'gowin.create', 'new-file', '.ipc'],
    ['直接生成 Block RAM', 'gowin.generate', 'database', 'GowinModGen'],
    ['Gowin IP Tcl 工作台', 'gowin.open', 'tools', 'gw_sh'],
    ['新建 GAO 探针（分步向导）', 'gao.wizard', 'symbol-event', '向导'],
    ['插件设置', 'settings', 'gear', ''],
  ]],
];

const pattern = '**/*.{ipc,IPC,gprj,GPRJ,rao,RAO,gao,GAO,gwd,GWD,cst,CST,sdc,SDC,hdlip.json}';

function classifyFile(fsPath) {
  const lower = fsPath.toLowerCase();
  const ext = path.extname(lower);
  if (lower.endsWith('.hdlip.json')) {
    return { bucket: 'ip', cmd: 'gowin.editor', icon: 'circuit-board', context: 'hdlFile.hdlip' };
  }
  if (ext === '.gprj') {
    return { bucket: 'ip', cmd: 'gowin.build', icon: 'project', context: 'hdlFile.gprj' };
  }
  if (ext === '.ipc') {
    return { bucket: 'ip', cmd: 'gowin.official', icon: 'circuit-board', context: 'hdlFile.ipc' };
  }
  if (ext === '.cst' || ext === '.sdc') {
    return { bucket: 'constraints', cmd: 'constraints.open', icon: 'settings', context: 'hdlFile.constraint' };
  }
  if (ext === '.rao') {
    return { bucket: 'probes', cmd: 'gao.create', icon: 'symbol-event', context: 'hdlFile.rao' };
  }
  if (ext === '.gao') {
    return { bucket: 'probes', cmd: 'gao.open', icon: 'pulse', context: 'hdlFile.gao' };
  }
  return { bucket: 'waves', cmd: 'gao.replay', icon: 'graph-line', context: 'hdlFile.gwd' };
}

const fileBuckets = [
  ['ip', '工程与 IP 配置', 'folder-library'],
  ['constraints', '引脚与时序约束', 'settings'],
  ['probes', 'GAO 探针配置', 'symbol-event'],
  ['waves', '采集波形', 'graph-line'],
];

function registerSidebar(v, ctx) {
  const ws = v.workspace;
  const cmd = v.commands;
  const register = (id, fn) => ctx.subscriptions.push(cmd.registerCommand(prefix + id, fn));
  const Expanded = v.TreeItemCollapsibleState.Expanded;
  const Collapsed = v.TreeItemCollapsibleState.Collapsed ?? 1;

  register('settings', () => cmd.executeCommand('workbench.action.openSettings', '@ext:dot-hdl.hdl-hover-zh'));
  register('sidebar.open', () => cmd.executeCommand(prefix + 'tools.focus'));
  register('files.openSource', async arg => {
    const uri = arg?.resourceUri || arg;
    if (uri?.scheme === 'file') {
      const doc = await ws.openTextDocument(uri);
      await v.window.showTextDocument(doc);
    }
  });

  function item(label, id, icon, args = [], description = '') {
    const row = new v.TreeItem(label);
    row.iconPath = new v.ThemeIcon(icon);
    row.command = { title: label, command: prefix + id, arguments: args };
    if (description) row.description = description;
    return row;
  }

  const isLinux = process.platform === 'linux';
  const linuxOnly = id => /^gowin\.|^gao\.(open|capture|console)$/.test(id);

  const groups = toolGroups.map(([title, expanded, entries]) => {
    const group = new v.TreeItem(title, expanded ? Expanded : Collapsed);
    group.children = entries
      .filter(([, id]) => isLinux || !linuxOnly(id))
      .map(([label, id, icon, desc]) => item(label, id, icon, [], desc));
    return group;
  });

  if (isLinux) {
    const cores = new v.TreeItem('高云 IP 快捷目录', Collapsed);
    cores.children = Object.entries(require('./ip-core').catalog).map(([kind, [label]]) =>
      item(label, 'gowin.editor', kind === 'pll' ? 'pulse' : 'database', [null, kind], kind.toUpperCase())
    );
    groups.splice(2, 0, cores);
  }

  ctx.subscriptions.push(
    v.window.registerTreeDataProvider(prefix + 'tools', {
      getTreeItem: x => x,
      getChildren: x => (x ? x.children || [] : groups),
    })
  );

  const changed = new v.EventEmitter();
  const refresh = () => changed.fire(undefined);
  register('files.refresh', refresh);
  const watcher = ws.createFileSystemWatcher(pattern);

  ctx.subscriptions.push(
    changed,
    watcher,
    watcher.onDidCreate(refresh),
    watcher.onDidDelete(refresh),
    ws.onDidChangeWorkspaceFolders(refresh),
    v.window.registerTreeDataProvider(prefix + 'files', {
      onDidChangeTreeData: changed.event,
      getTreeItem: x => x,
      async getChildren(parent) {
        if (parent) return parent.children || [];
        const files = await ws.findFiles(pattern, '**/{node_modules,.git,impl,_build}/**', 300);
        const buckets = new Map(fileBuckets.map(([key]) => [key, []]));
        for (const uri of files.filter(f => f.scheme === 'file').sort((a, b) => a.fsPath.localeCompare(b.fsPath))) {
          const meta = classifyFile(uri.fsPath);
          const relDir = path.dirname(ws.asRelativePath(uri, true));
          const row = item(path.basename(uri.fsPath), meta.cmd, meta.icon, [uri], relDir === '.' ? '' : relDir);
          row.tooltip = uri.fsPath;
          row.resourceUri = uri;
          row.contextValue = meta.context;
          buckets.get(meta.bucket).push(row);
        }
        const sections = [];
        for (const [key, title, icon] of fileBuckets) {
          const list = buckets.get(key);
          if (!list.length) continue;
          const group = new v.TreeItem(title, Expanded);
          group.description = `${list.length}`;
          group.iconPath = new v.ThemeIcon(icon);
          group.children = list;
          sections.push(group);
        }
        return sections;
      },
    })
  );
}

module.exports = { registerSidebar, classifyFile };
