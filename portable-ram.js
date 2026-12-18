'use strict';

// Single-port and true dual-port writes hold the corresponding output register.
function generateRam({kind, name, width, depth}) {
  if (!['SP', 'SDP', 'DP'].includes(kind)) throw Error('不支持的 RAM 类型');
  if (typeof name !== 'string' || !/^[A-Za-z_]\w*$/.test(name)) throw Error('模块名无效');
  if (!Number.isInteger(width) || width < 1 || width > 4096 ||
      !Number.isInteger(depth) || depth < 2 || depth > 2**24 ||
      (depth & (depth - 1))) throw Error('位宽须为 1 到 4096，深度须为 2 到 2²⁴ 之间的 2 的幂');
  const data = '[' + (width - 1) + ':0] ';
  const addr = '[' + (Math.log2(depth) - 1) + ':0] ';
  const ports = [], blocks = [], signals = [];
  function port(direction, range, id) {
    signals.push(id);
    ports.push('    ' + direction + ' ' + range + id);
  }
  function addChannel(suffix, write, read) {
    const clk = 'clk'+suffix, en = 'en'+suffix, we = 'we'+suffix;
    const a = 'addr'+suffix, d = 'din'+suffix, q = 'dout'+suffix;
    port('input wire', '', clk);
    port('input wire', '', en);
    if (write && read) port('input wire', '', we);
    port('input wire', addr, a);
    if (write) port('input wire', data, d);
    if (read) port('output reg', data, q);
    const store = 'mem['+a+'] <= '+d+';';
    const load = q+' <= mem['+a+'];';
    const body = write && read ? 'if ('+we+') '+store+'\n            else '+load : write ? store : load;
    blocks.push('    always @(posedge '+clk+') begin\n        if ('+en+') begin\n            '+body+'\n        end\n    end');
  }
  if (kind === 'SP') addChannel('', true, true);
  else {
    addChannel('_a', true, kind === 'DP');
    addChannel('_b', kind === 'DP', true);
  }
  const rtl = [
    '// Synchronous read. Output holds when disabled or writing. No initialization.',
    ...(kind === 'SP' ? [] : ['// Avoid simultaneous access to the same address when either port writes.']),
    'module '+name+' (', ports.join(',\n'), ');',
    '    reg '+data+'mem [0:'+(depth-1)+'];', '',
    blocks.join('\n\n'), 'endmodule', ''
  ].join('\n');
  const template = [name+' u_'+name+' (',signals.map(s=>'    .'+s+'('+s+')').join(',\n'),');',''].join('\n');
  return {rtl, template};
}
module.exports = {generateRam};
