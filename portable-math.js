'use strict';

function generateMath({kind, name, width}) {
  if (!['MUL', 'COUNTER'].includes(kind)) throw Error('未知算术模块');
  if (typeof name !== 'string' || !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name)) throw Error('模块名无效');
  if (!Number.isInteger(width) || width < 1 || width > 64) throw Error('位宽应为 1 到 64 的整数');

  const mul = kind === 'MUL';
  const out = mul ? 'product' : 'count';
  const bits = mul ? 2 * width : width;
  const ports = ['clk', 'rst', 'en', ...(mul ? ['a', 'b'] : []), out];
  const rtl = `// ${mul ? 'Unsigned registered multiply, full precision' : 'Wrapping unsigned up-counter'}.
// Active-high synchronous reset takes priority over enable.
module ${name} (
    input wire clk,
    input wire rst,
    input wire en,
${mul ? `    input wire [${width - 1}:0] a,
    input wire [${width - 1}:0] b,
` : ''}    output reg [${bits - 1}:0] ${out}
);
    always @(posedge clk) begin
        if (rst)
            ${out} <= ${bits}'d0;
        else if (en)
            ${out} <= ${mul ? 'a * b' : "count + 1'b1"};
    end
endmodule
`;
  const template = `${name} u_${name} (
${ports.map(p => '    .' + p + '(' + p + ')').join(',\n')}
);
`;
  return {rtl, template};
}

module.exports = {generateMath};
