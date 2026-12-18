'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  parseProject,
  toggleProjectFile,
  addProjectFile,
  removeProjectFile,
  buildTcl,
  programmerArgs,
  parseReportMetrics,
  inspectProjectBuild,
} = require('../gowin-build-model');
const { script } = require('../gowin-ip-model');

const sampleGprj = `<?xml version="1" encoding="UTF-8"?>
<Project>
    <Template>FPGA</Template>
    <Version>5</Version>
    <Device name="GW2A-18C" pn="GW2A-LV18PG256C8/I7">gw2a18c-011</Device>
    <FileList>
        <File path="rtl/top.v" type="file.verilog" enable="1"/>
        <File path="top.rao" type="file.gao" enable="1"/>
    </FileList>
</Project>
`;

test('parse, toggle, add and remove .gprj files safely', () => {
  const parsed = parseProject(sampleGprj);
  assert.equal(parsed.device.name, 'GW2A-18C');
  assert.equal(parsed.device.id, 'gw2a18c-011');
  assert.equal(parsed.files.length, 2);

  const disabled = toggleProjectFile(sampleGprj, 'top.rao', false);
  assert.equal(parseProject(disabled).files[1].enable, false);

  const added = addProjectFile(disabled, 'debug/pins.cst');
  const p2 = parseProject(added);
  assert.equal(p2.files.length, 3);
  assert.equal(p2.files[2].type, 'file.cst');

  // Re-adding disabled file re-enables it without duplicating
  const reenabled = addProjectFile(added, 'top.rao');
  assert.equal(parseProject(reenabled).files.length, 3);
  assert.equal(parseProject(reenabled).files[1].enable, true);

  const removed = removeProjectFile(reenabled, 'debug/pins.cst');
  assert.equal(parseProject(removed).files.length, 2);

  assert.throws(() => addProjectFile(sampleGprj, '../escape.v'));
});

test('SUG1220 buildTcl and write_ip_tcl generation', () => {
  const all = buildTcl({ project: '/work/demo.gprj', action: 'all' });
  assert.match(all, /open_project "\/work\/demo\.gprj"/);
  assert.match(all, /run all/);
  assert.match(all, /HDL_GOWIN_BUILD_DONE/);

  const saved = buildTcl({ project: '/work/demo.gprj', action: 'saveto', savePath: '/work/out.tcl' });
  assert.match(saved, /saveto "\/work\/out\.tcl"/);

  const created = buildTcl({
    action: 'create',
    createOpts: { name: 'my_demo', dir: '/work', pn: 'GW2A-LV18PG256C8/I7', version: 'C', files: ['/work/top.v'] },
  });
  assert.match(created, /create_project -name "my_demo" -dir "\/work" -pn "GW2A-LV18PG256C8\/I7" -device_version "C"/);
  assert.match(created, /add_file "\/work\/top\.v"/);

  const ipTcl = script({
    project: '/work/demo.gprj',
    ipc: '/work/src/sp.ipc',
    moduleName: 'Gowin_SP',
    mode: 'write_tcl',
    tclOut: '/work/src/Gowin_SP_repro.tcl',
  });
  assert.match(ipTcl, /write_ip_tcl \$selected_ip "\/work\/src\/Gowin_SP_repro\.tcl"/);
});

test('programmer_cli argument validation and report metrics parsing', () => {
  assert.deepEqual(
    programmerArgs({ device: 'GW2A-18C', operation: 'sram', fsFile: '/work/impl/pnr/demo.fs', cable: 'FT2CH', location: '273' }),
    ['--device', 'GW2A-18C', '--cable-index', '1', '--location', '273', '--operation_index', '2', '--fsFile', '/work/impl/pnr/demo.fs']
  );
  assert.deepEqual(programmerArgs({ cable: 'GWU2X', scan: true }), ['--cable-index', '0', '--scan']);
  assert.deepEqual(programmerArgs({ device: 'GW2A-18C', operation: 'read_id', cable: 'FT2CH' }), ['--device', 'GW2A-18C', '--cable-index', '1', '--operation_index', '0']);
  assert.throws(() => programmerArgs({ device: 'GW2A-18C', operation: 'sram', fsFile: 'relative.fs', cable: 'FT2CH' }));
  assert.throws(() => programmerArgs({ device: 'GW2A-18C', operation: 'sram', fsFile: '/a.fs', cable: 'BAD' }));

  const metrics = parseReportMetrics('| Logic | 120 / 20736 | 1% |\n| BSRAM | 2 / 46 | 4% |');
  assert.deepEqual(metrics, [{ label: 'Logic', value: '120 / 20736' }, { label: 'BSRAM', value: '2 / 46' }]);
});

test('inspectProjectBuild detects missing, fresh and stale_rao bitstream states', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hdl-build-inspect-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'rtl'), { recursive: true });
  await fs.mkdir(path.join(dir, 'impl', 'pnr'), { recursive: true });
  const proj = path.join(dir, 'demo.gprj');
  const rao = path.join(dir, 'top.rao');
  await fs.writeFile(proj, sampleGprj);
  await fs.writeFile(path.join(dir, 'rtl', 'top.v'), 'module top; endmodule');
  await fs.writeFile(rao, '<GAO_CONFIG/>');

  let info = await inspectProjectBuild(proj, rao);
  assert.equal(info.status, 'missing');
  assert.equal(info.raoInProject, true);

  const fsPath = path.join(dir, 'impl', 'pnr', 'demo.fs');
  await fs.writeFile(fsPath, '// bitstream');
  const future = new Date(Date.now() + 5000);
  await fs.utimes(fsPath, future, future);
  info = await inspectProjectBuild(proj, rao);
  assert.equal(info.status, 'fresh');

  const newer = new Date(Date.now() + 10000);
  await fs.utimes(rao, newer, newer);
  info = await inspectProjectBuild(proj, rao);
  assert.equal(info.status, 'stale_rao');
});
