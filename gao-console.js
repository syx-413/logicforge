'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { installDir, resolveTool, toolEnv, readDevices, nearbyProject, projectId, config } = require('./gowin-tools');
const { inspectProjectBuild } = require('./gowin-build-model');
const { runBuildTcl, runProgrammer } = require('./gowin-build');

function shellQuote(arg) {
  return /^[\w./:=-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'";
}

function registerConsole(v, ctx, output, gao) {
  const win = v.window;
  const ws = v.workspace;
  let panel = null;
  let activeCancel = null;
  let running = false;

  async function open(arg) {
    if (!ws.isTrusted) throw Error('请在可信工作区使用 GAO 实板采集控制台。');
    if (process.platform !== 'linux') throw Error('此版本仅接入 Linux 的高云 gao_sh 工具。');

    const uri = arg?.resourceUri || arg;
    const pickedFile = uri?.scheme === 'file' && /\.(gao|rao)$/i.test(uri.fsPath)
      ? uri.fsPath
      : (win.activeTextEditor?.document.uri.scheme === 'file' && /\.(gao|rao)$/i.test(win.activeTextEditor.document.uri.fsPath)
        ? win.activeTextEditor.document.uri.fsPath
        : '');

    if (panel) {
      panel.reveal();
      if (pickedFile) panel.webview.postMessage({ type: 'setFile', file: pickedFile });
      return;
    }

    const parts = await readDevices(installDir(v)).catch(() => []);
    const workspaceRoot = ws.workspaceFolders?.find(f => f.uri.scheme === 'file')?.uri.fsPath || '';
    const saved = ctx.workspaceState.get('gao.console', {});
    const initialFile = pickedFile || saved.file || '';
    const initialOutDir = saved.outDir || (initialFile ? path.dirname(initialFile) : workspaceRoot);

    async function detectProjectDevice(file) {
      if (!file) return '';
      const proj = await nearbyProject(file).catch(() => undefined);
      if (!proj) return '';
      const xml = await fs.readFile(proj, 'utf8').catch(() => '');
      return projectId(xml) || '';
    }

    const assets = v.Uri.joinPath(ctx.extensionUri, 'web');
    panel = win.createWebviewPanel('hdlHoverZh.gaoConsole', 'GAO 实板采集控制台', v.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [assets],
    });
    const view = panel.webview;
    const post = data => view.postMessage(data);

    function partById(id) {
      return parts.find(p => p.id === id);
    }

    function buildCommandPreview(cfg) {
      const part = partById(cfg.deviceId);
      if (!cfg.file || !part || !cfg.outDir) return { error: '请先选择 .rao/.gao 配置、目标器件和输出目录。' };
      const targetDir = cfg.overwrite ? cfg.outDir : path.join(cfg.outDir, 'gao-<timestamp>');
      const opts = {
        location: cfg.location?.trim() || undefined,
        formats: cfg.formats,
        overwrite: Boolean(cfg.overwrite),
        forceTriggerTimeout: cfg.mode === 'single' && cfg.useForce ? Number(cfg.forceTimeout) : undefined,
        autoRun: cfg.mode === 'auto' ? Number(cfg.autoCount) : undefined,
      };
      const args = gao.gaoArgs(cfg.file, part, targetDir, cfg.cable, Number(cfg.stopTimeout), opts);
      return { args, command: 'gao_sh ' + args.map(shellQuote).join(' ') };
    }

    async function sendAdapterStatus() {
      const adapter = await gao.boundAdapter().catch(() => undefined);
      post({ type: 'adapter', adapter: adapter || null });
    }

    async function sendFsStatus(raoFile) {
      if (!raoFile) {
        post({ type: 'fsStatus', info: null });
        return;
      }
      const proj = await nearbyProject(raoFile).catch(() => undefined);
      if (!proj) {
        post({ type: 'fsStatus', info: null });
        return;
      }
      const info = await inspectProjectBuild(proj, raoFile).catch(() => null);
      post({ type: 'fsStatus', info });
    }

    const listener = view.onDidReceiveMessage(async m => {
      if (!m || typeof m !== 'object') return;
      try {
        if (m.type === 'ready') {
          const projId = await detectProjectDevice(initialFile);
          const defaultDevice = projId || saved.deviceId || ctx.workspaceState.get('gowin.device') || parts[0]?.id || '';
          const defaultTimeout = saved.stopTimeout ?? config(v, 'captureTimeout', 30);
          post({
            type: 'init',
            parts: parts.map(p => ({ id: p.id, label: p.label, device: p.device, pkg: p.pkg, base: p.base, version: p.version })),
            cables: gao.cables,
            allFormats: gao.allFormats,
            state: {
              file: initialFile,
              outDir: initialOutDir,
              deviceId: defaultDevice,
              cable: saved.cable || 'FT2CH',
              location: saved.location || '',
              mode: saved.mode || 'single',
              stopTimeout: defaultTimeout,
              useForce: Boolean(saved.useForce),
              forceTimeout: saved.forceTimeout ?? Math.min(10, defaultTimeout),
              autoCount: saved.autoCount ?? 3,
              formats: Array.isArray(saved.formats) && saved.formats.length ? saved.formats : ['gwd', 'vcd', 'csv'],
              overwrite: Boolean(saved.overwrite),
            },
          });
          await sendAdapterStatus();
          await sendFsStatus(initialFile);
          return;
        }
        if (m.type === 'checkUsb') {
          await sendAdapterStatus();
          await sendFsStatus(m.file || '');
          return;
        }
        if (m.type === 'openBuildWorkbench') {
          await v.commands.executeCommand('hdlHoverZh.gowin.build', m.project ? v.Uri.file(m.project) : undefined);
          return;
        }
        if (m.type === 'buildFs') {
          if (running || !m.project) return;
          running = true;
          activeCancel = new v.CancellationTokenSource();
          post({ type: 'running', command: `gw_sh (open_project ${path.basename(m.project)}; run all)`, label: '正在重新构建 .fs 码流…' });
          try {
            const res = await runBuildTcl(v, output, {
              project: m.project,
              action: 'all',
              token: activeCancel.token,
              onLog: chunk => post({ type: 'log', chunk }),
            });
            if (res.cancelled) post({ type: 'stopped' });
            else {
              await sendFsStatus(m.file || '');
              post({ type: 'status', ok: true, message: '构建完成！请点「下载 .fs 到 SRAM」，然后点击「开始采集」。' });
            }
          } finally {
            running = false;
            activeCancel?.dispose();
            activeCancel = null;
          }
          return;
        }
        if (m.type === 'downloadSram') {
          if (running) return;
          const part = partById(m.deviceId);
          const devName = part?.device || m.deviceName;
          if (!devName || !m.fsFile) throw Error('缺少目标器件或 .fs 码流路径，请先完成工程构建。');
          running = true;
          activeCancel = new v.CancellationTokenSource();
          post({ type: 'running', command: `programmer_cli --device ${devName} --operation_index 2 --fsFile ${path.basename(m.fsFile)}`, label: '正在下载 .fs 到板卡 SRAM…' });
          try {
            const res = await runProgrammer(v, output, gao, {
              device: devName,
              operation: 'sram',
              fsFile: m.fsFile,
              cable: m.cable || 'FT2CH',
              location: m.location?.trim() || undefined,
              token: activeCancel.token,
              onLog: chunk => post({ type: 'log', chunk }),
            });
            if (res.cancelled) post({ type: 'stopped' });
            else post({ type: 'status', ok: true, message: 'SRAM 下载成功！现在可以点击右上角「开始采集」。' });
          } finally {
            running = false;
            activeCancel?.dispose();
            activeCancel = null;
            await sendAdapterStatus();
          }
          return;
        }
        if (m.type === 'pickFile') {
          const found = await win.showOpenDialog({
            title: '选择 GAO 配置文件 (.rao / .gao)',
            defaultUri: m.current ? v.Uri.file(path.dirname(m.current)) : ws.workspaceFolders?.[0]?.uri,
            canSelectMany: false,
            filters: { GAO: ['rao', 'gao'] },
          });
          if (found?.[0]?.scheme === 'file') {
            const f = found[0].fsPath;
            const projId = await detectProjectDevice(f);
            post({ type: 'setFile', file: f, deviceId: projId || undefined });
            await sendFsStatus(f);
          }
          return;
        }
        if (m.type === 'pickOutDir') {
          const found = await win.showOpenDialog({
            title: '选择采集输出目录',
            defaultUri: m.current ? v.Uri.file(m.current) : ws.workspaceFolders?.[0]?.uri,
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
          });
          if (found?.[0]?.scheme === 'file') {
            post({ type: 'setOutDir', outDir: found[0].fsPath });
          }
          return;
        }
        if (m.type === 'preview') {
          try {
            const res = buildCommandPreview(m.cfg);
            post({ type: 'preview', ...res });
          } catch (e) {
            post({ type: 'preview', error: e.message });
          }
          return;
        }
        if (m.type === 'copyCmd' && typeof m.text === 'string') {
          await v.env.clipboard.writeText(m.text);
          post({ type: 'copied' });
          return;
        }
        if (m.type === 'stop') {
          activeCancel?.cancel();
          return;
        }
        if (m.type === 'openReplay' && m.file) {
          await v.commands.executeCommand('hdlHoverZh.gao.replay', v.Uri.file(m.file));
          return;
        }
        if (m.type === 'openVapor' && m.file) {
          await v.commands.executeCommand('hdlHoverZh.gao.vapor', v.Uri.file(m.file), m.source ? v.Uri.file(m.source) : undefined);
          return;
        }
        if (m.type === 'openAnalyzer' && m.file) {
          await v.commands.executeCommand('hdlHoverZh.gao.open', v.Uri.file(m.file));
          return;
        }
        if (m.type === 'reveal' && m.file) {
          await v.commands.executeCommand('revealFileInOS', v.Uri.file(m.file));
          return;
        }
        if (m.type === 'start') {
          if (running) return;
          const cfg = m.cfg;
          const part = partById(cfg.deviceId);
          if (!part) throw Error('请选择有效的目标器件。');
          if (!cfg.file || !(await fs.stat(cfg.file).catch(() => null))?.isFile()) throw Error('找不到所选 .rao/.gao 文件。');
          if (!cfg.outDir) throw Error('请选择输出目录。');

          await ctx.workspaceState.update('gao.console', cfg);
          await ctx.workspaceState.update('gowin.device', part.id);

          const tool = await resolveTool(v, null, 'gao_sh');
          const cableOpt = await gao.prepareCable(v, cfg.cable);
          if (!cableOpt) {
            post({ type: 'status', message: '已取消采集。' });
            return;
          }

          await fs.mkdir(cfg.outDir, { recursive: true });
          const dir = cfg.overwrite
            ? cfg.outDir
            : await fs.mkdtemp(path.join(cfg.outDir, 'gao-' + new Date().toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z-'));

          const opts = {
            location: cfg.location?.trim() || undefined,
            formats: cfg.formats,
            overwrite: Boolean(cfg.overwrite),
            forceTriggerTimeout: cfg.mode === 'single' && cfg.useForce ? Number(cfg.forceTimeout) : undefined,
            autoRun: cfg.mode === 'auto' ? Number(cfg.autoCount) : undefined,
          };
          const stopSec = Number(cfg.stopTimeout);
          const args = gao.gaoArgs(cfg.file, part, dir, cfg.cable, stopSec, opts);
          const spec = gao.processSpec(tool, args, toolEnv(v), cableOpt.adapter);

          running = true;
          activeCancel = new v.CancellationTokenSource();
          post({ type: 'running', dir, command: 'gao_sh ' + args.map(shellQuote).join(' ') });
          output.appendLine('GAO 控制台采集 · ' + part.device + ' · ' + cfg.cable + ' · ' + cfg.file + ' → ' + dir);

          try {
            const hardLimitMs = (stopSec * (opts.autoRun ? opts.autoRun : 1) + 15) * 1000;
            const files = await gao.capture(spec, dir, output, activeCancel.token, hardLimitMs, cfg.formats, chunk => {
              post({ type: 'log', chunk });
            });
            if (!files) {
              post({ type: 'stopped', dir });
            } else {
              post({
                type: 'done',
                dir,
                source: cfg.file,
                files: files.map(f => ({ path: f, name: path.basename(f), ext: path.extname(f).toLowerCase() })),
              });
              await v.commands.executeCommand('hdlHoverZh.files.refresh');
            }
          } finally {
            running = false;
            activeCancel?.dispose();
            activeCancel = null;
            await sendAdapterStatus();
          }
        }
      } catch (e) {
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
    view.html = (await fs.readFile(path.join(assets.fsPath, 'capture.html'), 'utf8'))
      .replaceAll('@source', view.cspSource)
      .replaceAll('@nonce', nonce)
      .replace('@base', asset('ui.css'))
      .replace('@css', asset('capture.css'))
      .replace('@js', asset('capture.js'));
  }

  ctx.subscriptions.push(
    v.commands.registerCommand('hdlHoverZh.gao.console', arg =>
      open(arg).catch(e => win.showErrorMessage(e.message))
    )
  );
}

module.exports = { registerConsole, shellQuote };
