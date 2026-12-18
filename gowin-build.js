'use strict';
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { installDir, resolveTool, toolEnv, readDevices, nearbyProject } = require('./gowin-tools');
const {
  OPERATIONS,
  fileTypeFor,
  toggleProjectFile,
  addProjectFile,
  removeProjectFile,
  buildTcl,
  programmerArgs,
  inspectProjectBuild,
} = require('./gowin-build-model');
const shellQuote = arg => (/^[\w./:=-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'");

async function resolveProgrammer(v) {
  const candidates = [
    path.join(installDir(v), 'Programmer', 'bin', 'programmer_cli'),
    '/opt/gowin-eda-programmer/bin/programmer_cli',
    '/usr/bin/programmer_cli',
    ...(process.env.PATH || '').split(path.delimiter).filter(p => path.isAbsolute(p)).map(p => path.join(p, 'programmer_cli')),
  ];
  for (const file of new Set(candidates)) {
    try {
      if (!(await fs.stat(file)).isFile()) continue;
      await fs.access(file, constants.X_OK);
      return file;
    } catch { /* continue */ }
  }
  throw Error('找不到 programmer_cli。请确认已安装高云 Programmer（默认位于 /opt/gowin-eda-programmer/bin/programmer_cli）。');
}

function spawnStreamed(tool, args, { cwd, env, output, token, onLog }) {
  return new Promise((resolve, reject) => {
    const proc = spawn(tool, args, { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let combined = '';
    let killed = false;
    let force;
    const stop = () => {
      if (killed) return;
      killed = true;
      proc.kill('SIGTERM');
      force = setTimeout(() => proc.kill('SIGKILL'), 5000);
    };
    const cancel = token?.onCancellationRequested(stop);
    if (token?.isCancellationRequested) stop();

    const feed = chunk => {
      const text = chunk.toString();
      combined = (combined + text).slice(-16384);
      output?.append(text);
      onLog?.(text);
    };
    proc.stdout.on('data', feed);
    proc.stderr.on('data', feed);
    proc.once('error', e => {
      clearTimeout(force);
      cancel?.dispose();
      reject(e);
    });
    proc.once('close', (code, signal) => {
      clearTimeout(force);
      cancel?.dispose();
      resolve({ code, signal, output: combined, cancelled: Boolean(token?.isCancellationRequested) });
    });
  });
}

async function runBuildTcl(v, output, { project, action, savePath, createOpts, token, onLog }) {
  const tool = await resolveTool(v, 'shellPath', 'gw_sh');
  const scriptText = buildTcl({ project, action, savePath, createOpts });
  const cwd = project ? path.dirname(project) : createOpts.dir;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'hdl-gowin-build-'));
  try {
    const file = path.join(temp, 'flow.tcl');
    await fs.writeFile(file, scriptText, { mode: 0o600, flag: 'wx' });
    output?.appendLine(`Gowin 构建 (${action}) · ${project || createOpts.name}\n`);
    const res = await spawnStreamed(tool, [file], { cwd, env: toolEnv(v), output, token, onLog });
    if (res.cancelled) return { cancelled: true };
    const hasError = /^\s*(?:ERROR|FATAL)\b/im.test(res.output);
    const done = /^HDL_GOWIN_BUILD_DONE\s*$/m.test(res.output);
    if (res.code !== 0 || hasError || !done) {
      throw Error(`gw_sh 执行失败（退出 ${res.signal ?? res.code}），请查看构建日志。`);
    }
    return { cancelled: false, output: res.output };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

async function runProgrammer(v, output, gao, { device, operation = 'sram', fsFile, cable = 'FT2CH', location, scan = false, token, onLog }) {
  const op = OPERATIONS.find(o => o.id === operation);
  if (!scan && op?.destructive) {
    const reply = await v.window.showWarningMessage(
      `确认执行「${op.label}」？`,
      { modal: true, detail: `器件：${device}\n码流：${fsFile}\n\n此操作会擦除并写入板卡 Flash。调试 GAO 建议优先使用「SRAM 下载」。` },
      '确认烧录 Flash'
    );
    if (reply !== '确认烧录 Flash') return { cancelled: true };
  }
  const tool = await resolveProgrammer(v);
  const args = programmerArgs({ device, operation, fsFile, cable, location, scan });
  const cableOpt = await gao.prepareCable(v, cable);
  if (!cableOpt) return { cancelled: true };
  const env = { ...process.env, LD_LIBRARY_PATH: path.dirname(tool) };
  const spec = gao.processSpec(tool, args, env, cableOpt.adapter);
  output?.appendLine(`Gowin Programmer · ${args.join(' ')}\n`);
  const res = await spawnStreamed(spec.tool, spec.args, { cwd: path.dirname(tool), env: spec.env, output, token, onLog });
  if (res.cancelled) return { cancelled: true };
  const failed = /Error:|FAIL|Failed|cannot open|not found/i.test(res.output) && !/Finished\./i.test(res.output);
  if (res.code !== 0 || failed) {
    throw Error(`programmer_cli 执行失败（退出 ${res.signal ?? res.code}），请查看日志确认 JTAG 连接与器件型号。`);
  }
  return { cancelled: false, output: res.output };
}

async function atomicUpdateProject(projectPath, transform) {
  const before = await fs.readFile(projectPath, 'utf8');
  const after = transform(before);
  if (after === before) return;
  const tmp = projectPath + '.' + randomBytes(6).toString('hex') + '.tmp';
  await fs.writeFile(tmp, after, { flag: 'wx' });
  try {
    await fs.rename(tmp, projectPath);
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}

function registerBuild(v, ctx, output, gao) {
  const win = v.window;
  const ws = v.workspace;
  let panel = null;
  let activeCancel = null;
  let running = false;

  async function open(arg) {
    if (!ws.isTrusted) throw Error('请在可信工作区使用 Gowin 构建与烧录工作台。');
    if (process.platform !== 'linux') throw Error('此版本仅接入 Linux 的高云构建与烧录工具。');

    const uri = arg?.resourceUri || arg;
    const active = uri?.scheme === 'file' ? uri.fsPath : (win.activeTextEditor?.document.uri.scheme === 'file' ? win.activeTextEditor.document.uri.fsPath : '');
    let detectedProject = active ? await nearbyProject(active).catch(() => undefined) : undefined;
    if (!detectedProject) {
      const found = await ws.findFiles('**/*.{gprj,GPRJ}', '**/{node_modules,.git,impl,_build}/**', 5);
      if (found.length === 1 && found[0].scheme === 'file') detectedProject = found[0].fsPath;
    }

    if (panel) {
      panel.reveal();
      if (detectedProject) panel.webview.postMessage({ type: 'selectProject', project: detectedProject });
      return;
    }

    const parts = await readDevices(installDir(v)).catch(() => []);
    const saved = ctx.workspaceState.get('gowin.build', {});
    let currentProject = detectedProject || saved.project || '';

    const assets = v.Uri.joinPath(ctx.extensionUri, 'web');
    panel = win.createWebviewPanel('hdlHoverZh.gowinBuild', 'Gowin 构建与烧录工作台', v.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [assets],
    });
    const view = panel.webview;
    const post = data => view.postMessage(data);

    async function sendProjectState(projPath) {
      currentProject = projPath || '';
      if (!currentProject) {
        post({ type: 'projectState', state: null });
        return;
      }
      try {
        const state = await inspectProjectBuild(currentProject);
        post({ type: 'projectState', state });
      } catch (e) {
        post({ type: 'projectState', state: null, error: e.message });
      }
    }

    async function sendUsb() {
      const adapter = await gao.boundAdapter().catch(() => undefined);
      post({ type: 'adapter', adapter: adapter || null });
    }

    const listener = view.onDidReceiveMessage(async m => {
      if (!m || typeof m !== 'object') return;
      try {
        if (m.type === 'ready') {
          post({
            type: 'init',
            parts: parts.map(p => ({ id: p.id, device: p.device, label: p.label, pkg: p.pkg, version: p.version })),
            cables: gao.cables,
            operations: OPERATIONS,
            saved: {
              project: currentProject,
              cable: saved.cable || 'FT2CH',
              location: saved.location || '',
              operation: saved.operation || 'sram',
            },
          });
          await sendProjectState(currentProject);
          await sendUsb();
          return;
        }
        if (m.type === 'refresh') {
          await sendProjectState(currentProject);
          await sendUsb();
          return;
        }
        if (m.type === 'pickProject') {
          const picked = await win.showOpenDialog({
            title: '选择 Gowin 工程 (.gprj)',
            defaultUri: currentProject ? v.Uri.file(path.dirname(currentProject)) : ws.workspaceFolders?.[0]?.uri,
            canSelectMany: false,
            filters: { Gowin: ['gprj'] },
          });
          if (picked?.[0]?.scheme === 'file') {
            await ctx.workspaceState.update('gowin.build', { ...saved, project: picked[0].fsPath });
            await sendProjectState(picked[0].fsPath);
          }
          return;
        }
        if (m.type === 'pickFs') {
          const picked = await win.showOpenDialog({
            title: '选择码流文件 (.fs)',
            defaultUri: currentProject ? v.Uri.file(path.join(path.dirname(currentProject), 'impl', 'pnr')) : ws.workspaceFolders?.[0]?.uri,
            canSelectMany: false,
            filters: { Bitstream: ['fs'] },
          });
          if (picked?.[0]?.scheme === 'file') post({ type: 'setFs', fsFile: picked[0].fsPath });
          return;
        }
        if (m.type === 'createProject') {
          if (running) return;
          const dirPick = await win.showOpenDialog({
            title: '选择新建工程所在目录',
            defaultUri: ws.workspaceFolders?.[0]?.uri,
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
          });
          if (!dirPick?.[0] || dirPick[0].scheme !== 'file') return;
          const name = await win.showInputBox({
            title: '输入新建 Gowin 工程名称',
            placeHolder: '例如 my_fpga_demo',
            validateInput: s => /^[A-Za-z_][\w-]{0,62}$/.test(s) ? undefined : '仅支持字母、数字、下划线和短横线，且以字母或下划线开头',
          });
          if (!name) return;
          const part = await win.showQuickPick(parts, {
            title: '选择目标 Gowin 器件',
            placeHolder: '搜索器件型号或料号，例如 GW2A-18C',
            matchOnDescription: true,
          });
          if (!part) return;
          const addNow = await win.showOpenDialog({
            title: '可选：选择要立即加入工程的源文件（取消则创建空工程）',
            defaultUri: dirPick[0],
            canSelectMany: true,
            filters: { HDL: ['v', 'sv', 'cst', 'sdc', 'rao', 'gao'] },
          });
          const files = (addNow || []).filter(u => u.scheme === 'file').map(u => u.fsPath);
          running = true;
          activeCancel = new v.CancellationTokenSource();
          post({ type: 'busy', label: `正在创建工程 ${name}…` });
          try {
            const res = await runBuildTcl(v, output, {
              action: 'create',
              createOpts: { name, dir: dirPick[0].fsPath, pn: part.label, version: part.version || 'NA', files },
              token: activeCancel.token,
              onLog: chunk => post({ type: 'log', chunk }),
            });
            if (!res.cancelled) {
              const createdGprj = path.join(dirPick[0].fsPath, name, name + '.gprj');
              const altGprj = path.join(dirPick[0].fsPath, name + '.gprj');
              const target = (await fs.stat(createdGprj).catch(() => null))?.isFile() ? createdGprj : altGprj;
              post({ type: 'done', message: `已创建工程 ${target}` });
              await sendProjectState(target);
              await v.commands.executeCommand('hdlHoverZh.files.refresh');
            }
          } finally {
            running = false;
            activeCancel?.dispose();
            activeCancel = null;
          }
          return;
        }
        if (m.type === 'toggleFile' && currentProject) {
          await atomicUpdateProject(currentProject, xml => toggleProjectFile(xml, m.path, Boolean(m.enable)));
          await sendProjectState(currentProject);
          post({ type: 'status', message: `${m.enable ? '已启用' : '已停用'} ${m.path}` });
          return;
        }
        if (m.type === 'addFiles' && currentProject) {
          const projDir = path.dirname(currentProject);
          const picked = await win.showOpenDialog({
            title: '添加文件到 Gowin 工程（需位于工程目录内）',
            defaultUri: v.Uri.file(projDir),
            canSelectMany: true,
            filters: { 'HDL / Constraints / GAO': ['v', 'sv', 'vh', 'svh', 'cst', 'sdc', 'rao', 'gao', 'ipc'] },
          });
          if (!picked?.length) return;
          await atomicUpdateProject(currentProject, xml => {
            let cur = xml;
            for (const u of picked) {
              if (u.scheme !== 'file') continue;
              const rel = path.relative(projDir, u.fsPath).replaceAll('\\', '/');
              cur = addProjectFile(cur, rel, fileTypeFor(rel));
            }
            return cur;
          });
          await sendProjectState(currentProject);
          post({ type: 'status', message: `已添加 ${picked.length} 个文件到工程。` });
          return;
        }
        if (m.type === 'removeFile' && currentProject) {
          const ok = await win.showWarningMessage(`从工程清单移除 ${m.path}？`, { modal: true, detail: '仅修改 .gprj 清单，不会删除磁盘上的源文件。' }, '移除');
          if (ok !== '移除') return;
          await atomicUpdateProject(currentProject, xml => removeProjectFile(xml, m.path));
          await sendProjectState(currentProject);
          post({ type: 'status', message: `已从工程清单移除 ${m.path}` });
          return;
        }
        if (m.type === 'openFile' && currentProject && m.path) {
          const full = path.resolve(path.dirname(currentProject), m.path);
          const doc = await ws.openTextDocument(v.Uri.file(full));
          await win.showTextDocument(doc);
          return;
        }
        if (m.type === 'exportTcl' && currentProject) {
          const dest = await win.showSaveDialog({
            title: '导出可复现 Tcl 脚本 (saveto)',
            defaultUri: v.Uri.file(currentProject.replace(/\.gprj$/i, '.tcl')),
            filters: { Tcl: ['tcl'] },
          });
          if (!dest || dest.scheme !== 'file') return;
          running = true;
          activeCancel = new v.CancellationTokenSource();
          post({ type: 'busy', label: '正在导出 Tcl 脚本…' });
          try {
            const res = await runBuildTcl(v, output, {
              project: currentProject,
              action: 'saveto',
              savePath: dest.fsPath,
              token: activeCancel.token,
              onLog: chunk => post({ type: 'log', chunk }),
            });
            if (!res.cancelled) post({ type: 'done', message: `已导出工程脚本 ${dest.fsPath}` });
          } finally {
            running = false;
            activeCancel?.dispose();
            activeCancel = null;
          }
          return;
        }
        if (m.type === 'preview') {
          try {
            const tcl = currentProject && ['syn', 'pnr', 'all'].includes(m.buildAction)
              ? buildTcl({ project: currentProject, action: m.buildAction }).replace(/^puts HDL_GOWIN_BUILD_DONE\n?/m, '')
              : '';
            let progCmd = '';
            try {
              const pArgs = programmerArgs({
                device: m.device,
                operation: m.operation,
                fsFile: m.fsFile,
                cable: m.cable,
                location: m.location,
                scan: Boolean(m.scan),
              });
              progCmd = 'programmer_cli ' + pArgs.map(shellQuote).join(' ');
            } catch (e) {
              progCmd = '⚠ ' + e.message;
            }
            post({ type: 'preview', tcl, progCmd });
          } catch (e) {
            post({ type: 'preview', tcl: '⚠ ' + e.message, progCmd: '' });
          }
          return;
        }
        if (m.type === 'copyText' && typeof m.text === 'string') {
          await v.env.clipboard.writeText(m.text);
          post({ type: 'copied', target: m.target });
          return;
        }
        if (m.type === 'stop') {
          activeCancel?.cancel();
          return;
        }
        if (m.type === 'openGaoConsole') {
          const rao = m.raoFile ? v.Uri.file(m.raoFile) : undefined;
          await v.commands.executeCommand('hdlHoverZh.gao.console', rao);
          return;
        }
        if (m.type === 'build') {
          if (running) return;
          if (!currentProject) throw Error('请先选择 .gprj 工程。');
          running = true;
          activeCancel = new v.CancellationTokenSource();
          post({ type: 'busy', label: `正在执行 gw_sh run ${m.action}…` });
          try {
            const res = await runBuildTcl(v, output, {
              project: currentProject,
              action: m.action,
              token: activeCancel.token,
              onLog: chunk => post({ type: 'log', chunk }),
            });
            if (res.cancelled) post({ type: 'stopped' });
            else {
              await sendProjectState(currentProject);
              post({ type: 'done', message: `构建完成（run ${m.action}）。如已连接开发板，可直接点击「下载 .fs 到 SRAM」。` });
              await v.commands.executeCommand('hdlHoverZh.files.refresh');
            }
          } finally {
            running = false;
            activeCancel?.dispose();
            activeCancel = null;
          }
          return;
        }
        if (m.type === 'program' || m.type === 'scan') {
          if (running) return;
          const isScan = m.type === 'scan';
          await ctx.workspaceState.update('gowin.build', {
            project: currentProject,
            cable: m.cable,
            location: m.location,
            operation: m.operation,
          });
          running = true;
          activeCancel = new v.CancellationTokenSource();
          post({ type: 'busy', label: isScan ? '正在扫描 JTAG 链路…' : `正在执行下载（${m.operation}）…` });
          try {
            const res = await runProgrammer(v, output, gao, {
              device: m.device,
              operation: m.operation,
              fsFile: m.fsFile,
              cable: m.cable,
              location: m.location,
              scan: isScan,
              token: activeCancel.token,
              onLog: chunk => post({ type: 'log', chunk }),
            });
            if (res.cancelled) post({ type: 'stopped' });
            else post({ type: 'done', message: isScan ? 'JTAG 扫描完成，请查看右侧日志。' : '板卡下载完成！现在可以直接打开「GAO 采集控制台」抓取波形。' });
          } finally {
            running = false;
            activeCancel?.dispose();
            activeCancel = null;
            await sendUsb();
          }
        }
      } catch (e) {
        running = false;
        post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    });

    panel.onDidDispose(() => {
      activeCancel?.cancel();
      listener.dispose();
      panel = null;
    });

    const nonce = randomBytes(16).toString('hex');
    const asset = f => view.asWebviewUri(v.Uri.joinPath(assets, f)).toString();
    view.html = (await fs.readFile(path.join(assets.fsPath, 'build.html'), 'utf8'))
      .replaceAll('@source', view.cspSource)
      .replaceAll('@nonce', nonce)
      .replace('@base', asset('ui.css'))
      .replace('@css', asset('build.css'))
      .replace('@js', asset('build.js'));
  }

  ctx.subscriptions.push(
    v.commands.registerCommand('hdlHoverZh.gowin.build', arg =>
      open(arg).catch(e => win.showErrorMessage(e.message))
    )
  );
}

module.exports = { resolveProgrammer, runBuildTcl, runProgrammer, registerBuild };
