'use strict';

function generateFifo({name, width, depth}) {
  if (typeof name !== 'string' || !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name))
    throw Error('FIFO 模块名无效');
  if (!Number.isInteger(width) || width < 1 || width > 65536)
    throw Error('FIFO 位宽应为 1 至 65536 的整数');
  if (!Number.isInteger(depth) || depth < 16 || depth > 16384 || (depth & (depth - 1)))
    throw Error('FIFO 深度应为 16 至 16384 的二次幂');
  const addr = Math.log2(depth);
  const rtl = `// Single-clock FIFO, ${depth} words x ${width} bits. Synchronous active-high reset.
// Requests use pre-edge flags. Writes when full and reads when empty are ignored.
// dout updates on a successful read, holds otherwise, and is undefined until first read.
module ${name} (
    input wire clk,
    input wire rst,
    input wire wr_en,
    input wire rd_en,
    input wire [${width-1}:0] din,
    output reg [${width-1}:0] dout,
    output wire full,
    output wire empty,
    output reg [${addr}:0] count
);
    reg [${width-1}:0] mem [0:${depth-1}];
    reg [${addr-1}:0] wr_ptr, rd_ptr;
    assign full = count[${addr}];
    assign empty = (count == 0);
    wire push = wr_en && !full && !rst;
    wire pop = rd_en && !empty && !rst;

    always @(posedge clk) begin
        if (push) mem[wr_ptr] <= din;
        if (pop) dout <= mem[rd_ptr];
    end

    always @(posedge clk) begin
        if (rst) begin
            wr_ptr <= 0;
            rd_ptr <= 0;
            count <= 0;
        end else begin
            if (push) wr_ptr <= wr_ptr + 1'b1;
            if (pop) rd_ptr <= rd_ptr + 1'b1;
            if (push && !pop) count <= count + 1'b1;
            if (pop && !push) count <= count - 1'b1;
        end
    end
endmodule
`;
  const template = `${name} u_${name} (
    .clk(clk), .rst(rst),
    .wr_en(wr_en), .rd_en(rd_en),
    .din(din), .dout(dout),
    .full(full), .empty(empty), .count(count)
);
`;
  return {rtl, template};
}

module.exports = {generateFifo};
