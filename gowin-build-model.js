'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { tclWord: tclArg } = require('./gowin-ip-model');

const CABLE_INDEX = Object.freeze({ GWU2X: 0, FT2CH: 1, WINUSB: 5 });

const OPERATIONS = Object.freeze([
  { id: 'sram', index: 2, label: 'SRAM 下载（推荐 · 掉电恢复）', needsFs: true, destructive: false },
  { id: 'sram_verify', index: 4, label: 'SRAM 下载并校验', needsFs: true, destructive: false },
  { id: 'read_id', index: 0, label: '读取器件 ID（只读）', needsFs: false, destructive: false },
  { id: 'emb_flash', index: 5, label: '烧录片内 embFlash（擦写）', needsFs: true, destructive: true },
  { id: 'ex_flash', index: 8, label: '烧录外部 exFlash（擦写）', needsFs: true, destructive: true },
]);

function fileTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.v' || ext === '.sv' || ext === '.vh' || ext === '.svh') return 'file.verilog';
  if (ext === '.vhd' || ext === '.vhdl') return 'file.vhdl';
  if (ext === '.cst') return 'file.cst';
  if (ext === '.sdc') return 'file.sdc';
  if (ext === '.rao' || ext === '.gao') return 'file.gao';
  if (ext === '.ipc') return 'file.ipc';
  return 'file.other';
}

function parseProject(xml) {
  const devMatch = xml.match(/<Device\b([^>]*)>\s*([\w-]+)\s*<\/Device>/i);
  const devAttrs = devMatch?.[1] || '';
  const device = {
    id: devMatch?.[2] || '',
    name: devAttrs.match(/\bname="([^"]+)"/i)?.[1] || '',
    pn: devAttrs.match(/\bpn="([^"]+)"/i)?.[1] || '',
  };
  const files = [];
  for (const m of xml.matchAll(/<File\b([^>]*)\/>/gi)) {
    const attrs = m[1];
    const filePath = attrs.match(/\bpath="([^"]+)"/i)?.[1];
    if (!filePath) continue;
    const type = attrs.match(/\btype="([^"]+)"/i)?.[1] || fileTypeFor(filePath);
    const enable = attrs.match(/\benable="([^"]+)"/i)?.[1] !== '0';
    files.push({ path: filePath, type, enable });
  }
  return { device, files };
}

function normalizeRelPath(relPath) {
  const clean = String(relPath || '').replaceAll('\\', '/').trim();
  if (!clean || path.isAbsolute(clean) || clean.split('/').includes('..') || /["<>]/.test(clean)) {
    throw Error('工程内文件路径无效：' + relPath);
  }
  return clean;
}

function toggleProjectFile(xml, relPath, enable) {
  const clean = normalizeRelPath(relPath);
  let found = false;
  const next = xml.replace(/<File\b([^>]*)\/>/gi, (full, attrs) => {
    const p = attrs.match(/\bpath="([^"]+)"/i)?.[1];
    if (p !== clean) return full;
    found = true;
    const val = enable ? '1' : '0';
    if (/\benable="[^"]*"/i.test(attrs)) {
      return '<File' + attrs.replace(/\benable="[^"]*"/i, `enable="${val}"`) + '/>';
    }
    return `<File${attrs} enable="${val}"/>`;
  });
  if (!found) throw Error('工程中未找到文件：' + clean);
  return next;
}

function addProjectFile(xml, relPath, type) {
  const clean = normalizeRelPath(relPath);
  const parsed = parseProject(xml);
  if (parsed.files.some(f => f.path === clean)) {
    return toggleProjectFile(xml, clean, true);
  }
  const resolvedType = type || fileTypeFor(clean);
  const eol = xml.includes('\r\n') ? '\r\n' : '\n';
  const entry = `        <File path="${clean}" type="${resolvedType}" enable="1"/>`;
  if (/<\/FileList>/i.test(xml)) {
    return xml.replace(/([ \t]*)<\/FileList>/i, `${entry}${eol}$1</FileList>`);
  }
  if (/<FileList\s*\/>/i.test(xml)) {
    return xml.replace(/<FileList\s*\/>/i, `<FileList>${eol}${entry}${eol}    </FileList>`);
  }
  throw Error('无法识别的 .gprj 文件结构（缺少 FileList）。');
}

function removeProjectFile(xml, relPath) {
  const clean = normalizeRelPath(relPath);
  let found = false;
  const next = xml.replace(/^[ \t]*<File\b([^>]*)\/>\r?\n?/gim, (full, attrs) => {
    const p = attrs.match(/\bpath="([^"]+)"/i)?.[1];
    if (p !== clean) return full;
    found = true;
    return '';
  });
  if (!found) throw Error('工程中未找到文件：' + clean);
  return next;
}

function buildTcl({ project, action, savePath, createOpts }) {
  if (action === 'create') {
    const { name, dir, pn, version, files = [] } = createOpts || {};
    if (!name || !/^[A-Za-z_][\w-]{0,62}$/.test(name)) throw Error('工程名只能包含字母、数字、下划线或短横线，且以字母或下划线开头。');
    if (!dir || !path.isAbsolute(dir)) throw Error('请选择本地绝对目录创建工程。');
    if (!pn || !/^[\w./+-]+$/.test(pn)) throw Error('请选择有效的器件料号（Part Number）。');
    const ver = version || 'NA';
    const lines = [
      `create_project -name ${tclArg(name)} -dir ${tclArg(dir)} -pn ${tclArg(pn)} -device_version ${tclArg(ver)}`,
    ];
    for (const f of files) {
      if (f && path.isAbsolute(f)) lines.push(`add_file ${tclArg(f)}`);
    }
    lines.push('run close', 'puts HDL_GOWIN_BUILD_DONE');
    return lines.join('\n') + '\n';
  }
  if (!project || !path.isAbsolute(project) || !/\.gprj$/i.test(project)) {
    throw Error('请选择有效的本地 .gprj 工程文件。');
  }
  if (action === 'saveto') {
    if (!savePath || !path.isAbsolute(savePath) || !/\.tcl$/i.test(savePath)) {
      throw Error('请指定导出 .tcl 文件路径。');
    }
    return [
      `open_project ${tclArg(project)}`,
      `saveto ${tclArg(savePath)}`,
      'puts HDL_GOWIN_BUILD_DONE',
    ].join('\n') + '\n';
  }
  if (!['syn', 'pnr', 'all'].includes(action)) {
    throw Error('不支持的构建动作：' + action);
  }
  return [
    `open_project ${tclArg(project)}`,
    `run ${action}`,
    'puts HDL_GOWIN_BUILD_DONE',
  ].join('\n') + '\n';
}

function programmerArgs({ device, operation = 'sram', fsFile, cable = 'FT2CH', location, scan = false }) {
  if (!(cable in CABLE_INDEX)) throw Error('不支持的下载器类型：' + cable);
  if (location !== undefined && location !== '' && !/^\d+$/.test(String(location))) {
    throw Error('下载器 location 应为非负整数。');
  }
  if (scan) {
    const args = ['--cable-index', String(CABLE_INDEX[cable])];
    if (location !== undefined && location !== '') args.push('--location', String(location));
    args.push('--scan');
    return args;
  }
  if (!device || !/^[\w-]+$/.test(device)) throw Error('请指定有效的 Gowin 器件型号（例如 GW2A-18C）。');
  const op = OPERATIONS.find(o => o.id === operation);
  if (!op) throw Error('不支持的下载操作：' + operation);
  if (op.needsFs) {
    if (!fsFile || !path.isAbsolute(fsFile) || !/\.fs$/i.test(fsFile)) {
      throw Error('请选择有效的本地 .fs 码流文件。');
    }
  }
  const args = [
    '--device', device,
    '--cable-index', String(CABLE_INDEX[cable]),
  ];
  if (location !== undefined && location !== '') args.push('--location', String(location));
  args.push('--operation_index', String(op.index));
  if (op.needsFs) args.push('--fsFile', fsFile);
  return args;
}

function parseReportMetrics(text) {
  const metrics = [];
  const patterns = [
    ['Logic', /\|\s*Logic\s*\|\s*([^|]+)\|/i],
    ['Register', /\|\s*Register\s*\|\s*([^|]+)\|/i],
    ['BSRAM', /\|\s*BSRAM\s*\|\s*([^|]+)\|/i],
    ['DSP', /\|\s*DSP\s*\|\s*([^|]+)\|/i],
    ['I/O', /\|\s*I\/O\s*Port\s*\|\s*([^|]+)\|/i],
  ];
  for (const [label, re] of patterns) {
    const m = text.match(re);
    if (m) metrics.push({ label, value: m[1].trim().replace(/\s+/g, ' ') });
  }
  return metrics;
}

async function inspectProjectBuild(projectPath, explicitRaoPath) {
  const projDir = path.dirname(projectPath);
  const xml = await fs.readFile(projectPath, 'utf8');
  const parsed = parseProject(xml);
  const pnrDir = path.join(projDir, 'impl', 'pnr');
  let fsInfo = null;
  let metrics = [];

  const entries = await fs.readdir(pnrDir, { withFileTypes: true }).catch(() => []);
  const fsFiles = [];
  for (const e of entries) {
    if (e.isFile() && /\.fs$/i.test(e.name)) {
      const full = path.join(pnrDir, e.name);
      const st = await fs.stat(full).catch(() => null);
      if (st) fsFiles.push({ path: full, name: e.name, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  fsFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (fsFiles.length) fsInfo = fsFiles[0];

  const rptEntry = entries.find(e => e.isFile() && /_pnr\.rpt\.txt$|\.rpt\.txt$/i.test(e.name));
  if (rptEntry) {
    const rptText = await fs.readFile(path.join(pnrDir, rptEntry.name), 'utf8').catch(() => '');
    metrics = parseReportMetrics(rptText);
  }

  // Check freshness against enabled .rao and enabled source files
  let newestRao = null;
  let newestSrc = null;
  const raoCandidates = parsed.files
    .filter(f => f.enable && /\.(rao|gao)$/i.test(f.path))
    .map(f => path.resolve(projDir, f.path));
  if (explicitRaoPath && !raoCandidates.includes(explicitRaoPath)) {
    raoCandidates.push(explicitRaoPath);
  }
  for (const f of raoCandidates) {
    const st = await fs.stat(f).catch(() => null);
    if (st && (!newestRao || st.mtimeMs > newestRao.mtimeMs)) {
      newestRao = { path: f, name: path.basename(f), mtimeMs: st.mtimeMs };
    }
  }
  for (const f of parsed.files.filter(x => x.enable)) {
    const full = path.resolve(projDir, f.path);
    const st = await fs.stat(full).catch(() => null);
    if (st && (!newestSrc || st.mtimeMs > newestSrc.mtimeMs)) {
      newestSrc = { path: full, name: f.path, mtimeMs: st.mtimeMs };
    }
  }

  let status = 'missing';
  let reason = '尚未生成 .fs 码流文件，请先运行「全流程构建」。';
  if (fsInfo) {
    if (newestRao && newestRao.mtimeMs > fsInfo.mtimeMs + 500) {
      status = 'stale_rao';
      reason = `探针 ${newestRao.name} 的修改时间晚于 ${fsInfo.name}，请重新构建并下载 .fs。`;
    } else if (newestSrc && newestSrc.mtimeMs > fsInfo.mtimeMs + 500) {
      status = 'stale_src';
      reason = `源文件 ${newestSrc.name} 的修改时间晚于 ${fsInfo.name}，建议重新构建。`;
    } else {
      status = 'fresh';
      reason = `${fsInfo.name} 已是最新，可下载到板卡 SRAM 后执行 GAO 采集。`;
    }
  }

  const raoInProject = explicitRaoPath
    ? parsed.files.some(f => f.enable && path.resolve(projDir, f.path) === path.resolve(explicitRaoPath))
    : parsed.files.some(f => f.enable && /\.(rao|gao)$/i.test(f.path));

  return {
    project: projectPath,
    device: parsed.device,
    files: parsed.files,
    fs: fsInfo,
    metrics,
    status,
    reason,
    raoInProject,
  };
}

module.exports = {
  CABLE_INDEX,
  OPERATIONS,
  fileTypeFor,
  parseProject,
  toggleProjectFile,
  addProjectFile,
  removeProjectFile,
  buildTcl,
  programmerArgs,
  parseReportMetrics,
  inspectProjectBuild,
};
