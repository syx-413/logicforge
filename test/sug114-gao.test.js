'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buildRao, triggerValues, estimateBsram } = require('../gao-rtl');
const { parseRao, prepare } = require('../rao-editor');
const { gaoArgs, readCapture } = require('../gowin-gao');
const { parseDevices } = require('../gowin-tools');
const { groupBusSignals, formatBits, exportTable } = require('../wave');

const [part] = parseDevices('gw2a18c-011,GW2A-LV18PG256C8/I7,GW2A,GW2A-18C,GW2A-18,C,PBGA256,LV,C8/I7\r\n');

test('SUG114 Ch.3: all 7 trigger values, segments, Dynamic, implementation, counter and init options roundtrip', () => {
  for (const edge of triggerValues) {
    const xml = buildRao({ moduleName: 'top', clock: 'clk', signals: ['sig_a', 'sig_b'], depth: 1024, edge, position: 10 });
    const parsed = parseRao(xml);
    assert.equal(parsed.edge, edge);
  }
  const advanced = {
    moduleName: 'dsp_top',
    clock: 'sys_clk',
    signals: ['valid', 'data[1]', 'data[0]'],
    depth: 1024,
    position: 120,
    edge: '1',
    sampleEdge: 'F',
    segments: 4,
    expressionType: 'Dynamic',
    implementation: 1,
    captureInit: true,
    forceFalling: true,
    counterEnable: true,
    counterWidth: 4,
    counter: 12,
    continuous: true,
    matchFunc: 1,
  };
  const xml = buildRao(advanced);
  assert.match(xml, /trig_type="1"/);
  assert.match(xml, /window_num="4" capture_amount="256"/);
  assert.match(xml, /implementation="1"/);
  assert.match(xml, /capture_init_data_enabled="true"/);
  assert.match(xml, /force_trigger_by_falling_edge="true"/);
  assert.match(xml, /<Expressions type="Dynamic">/);
  assert.match(xml, /counter_enable="1" counter_width="4" counter="12" countinuous="1" func="1" value0="1"/);
  assert.deepEqual(parseRao(xml), advanced);
  assert.equal(prepare({ ...advanced, trigger: 'valid' }), xml);

  // REG implementation constraint: depth * (signals + 1) <= 512
  assert.ok(buildRao({ moduleName: 'm', clock: 'c', signals: ['a', 'b'], depth: 128, implementation: 2 }).includes('implementation="2"'));
  assert.throws(() => buildRao({ moduleName: 'm', clock: 'c', signals: ['a', 'b'], depth: 256, implementation: 2 }), /REG/);

  // Position must fit inside single segment capture_amount (1024 / 4 = 256)
  assert.throws(() => buildRao({ ...advanced, position: 256 }), /单段采样窗口/);
  assert.equal(estimateBsram(1024, 16), 1);
  assert.equal(estimateBsram(4096, 16), 4);
});

test('SUG114 Ch.5: gao_sh extended CLI flags and auto_run/prn capture verification', async t => {
  const file = '/work/top.rao';
  const args1 = gaoArgs(file, part, '/out', 'FT2CH', 25, {
    location: '273',
    forceTriggerTimeout: 5.5,
    overwrite: true,
    formats: ['gwd', 'prn'],
  });
  assert.deepEqual(args1, [
    '-gao', file, '-cable', 'FT2CH', '-location', '273',
    '-device', 'GW2A-18', '-device_version', 'C',
    '-force_trigger_timeout', '5.5', '-stop_timeout', '25',
    '-out', '/out/capture.gwd', '/out/capture.prn',
    '-report', '/out/gao.json', '-overwrite',
  ]);

  const args2 = gaoArgs(file, part, '/out', 'GWU2X', 60, { autoRun: 4, formats: ['gwd', 'csv'] });
  assert.ok(args2.includes('-auto_run') && args2[args2.indexOf('-auto_run') + 1] === '4');

  // Mutual exclusion & bounds
  assert.throws(() => gaoArgs(file, part, '/out', 'FT2CH', 30, { forceTriggerTimeout: 5, autoRun: 2 }), /互斥/);
  assert.throws(() => gaoArgs(file, part, '/out', 'FT2CH', 10, { forceTriggerTimeout: 15 }), /不超过总超时/);
  assert.throws(() => gaoArgs(file, part, '/out', 'FT2CH', 10, { location: 'abc' }), /location/);
  assert.throws(() => gaoArgs(file, part, '/out', 'FT2CH', 10, { formats: [] }), /导出格式/);

  // auto_run + prn report verification
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hdl-gao-auto-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'gao.json'), JSON.stringify({ results: [{ status: 'Success', error_code: 0 }] }));
  for (const n of [1, 2]) {
    for (const ext of ['gwd', 'prn']) {
      await fs.writeFile(path.join(dir, `capture_core0_autonum${n}.${ext}`), 'ok');
    }
  }
  const found = await readCapture(dir, ['gwd', 'prn']);
  assert.equal(found.length, 4);

  // stop_timeout with 0 exported files produces a clear Chinese diagnosis
  const dir2 = await fs.mkdtemp(path.join(os.tmpdir(), 'hdl-gao-timeout-'));
  t.after(() => fs.rm(dir2, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir2, 'gao.json'), JSON.stringify({
    events: [{ type: 'stop_timeout', message: 'stop timeout (30 s) reached.' }],
    results: [{ status: 'Success', error_code: '0', message: 'Capture stopped because the stop timeout was reached.' }],
  }));
  await assert.rejects(readCapture(dir2), /等待触发超时/);
});

test('SUG114 Ch.4 & Ch.6: bus grouping, signed/ASCII formats and CSV/PRN export', () => {
  assert.equal(formatBits('11111111', 'hex'), '0xFF');
  assert.equal(formatBits('11111111', 'udec'), '255');
  assert.equal(formatBits('11111111', 'sdec'), '-1');
  assert.equal(formatBits('01001000', 'ascii'), 'H');
  assert.equal(formatBits('00001010', 'ascii'), ' ');
  assert.equal(formatBits('00001010', 'oct'), '12');

  const winData = {
    size: 2,
    trigger: 0,
    signals: [
      { name: 'en', bits: '01' },
      { name: 'd[0]', bits: '10' },
      { name: 'd[1]', bits: '01' },
      { name: 'd[2]', bits: '11' },
    ],
  };
  const grouped = groupBusSignals(winData.signals);
  assert.deepEqual(grouped.map(g => g.name), ['en', 'd[2:0]']);
  assert.equal(exportTable(winData, 'csv', 'udec'), 'sample,en,d[2:0]\n0,0,5\n1,1,6\n');
  assert.equal(exportTable(winData, 'prn', 'sdec'), 'sample\ten\td[2:0]\n0\t0\t-3\n1\t1\t-2\n');
});
