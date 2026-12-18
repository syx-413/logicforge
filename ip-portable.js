'use strict';
const {model,initData}=require('./ip-core');
const {generateFifo}=require('./portable-fifo');
const {generateRam}=require('./portable-ram');

function create(j){
 const {kind,name,width,depth}=j;
 const base=model(j);
 let rtl,summary=base.summary;
 if(kind==='pll'){
  const [i,f,o]=base.div;
  rtl=`// GW2A-18C only. Input 50 MHz, output ${j.mhz} MHz.
module ${name} (
    input wire clkin,
    output wire clkout,
    output wire lock
);
    rPLL #(
        .DEVICE("GW2A-18C"), .FCLKIN("50"), .CLKFB_SEL("internal"),
        .IDIV_SEL(${i-1}), .FBDIV_SEL(${f-1}), .ODIV_SEL(${o})
    ) u_pll (
        .CLKIN(clkin), .CLKOUT(clkout), .LOCK(lock),
        .RESET(1'b0), .RESET_P(1'b0), .CLKFB(1'b0),
        .FBDSEL(6'd0), .IDSEL(6'd0), .ODSEL(6'd0),
        .PSDA(4'd0), .DUTYDA(4'd0), .FDLY(4'd0)
    );
endmodule
`;
 }else if(kind==='rom'){
  const words=initData(j).trim().split('\n').slice(3);
  const bits=Math.log2(depth);
  rtl=`// Registered ROM. Address zero is the first supplied word.
module ${name} (
    input wire clk,
    input wire en,
    input wire [${bits-1}:0] addr,
    output reg [${width-1}:0] dout
);
    always @(posedge clk) if (en) begin
        case (addr)
${words.map((word,i)=>/^0+$/.test(word)?'':"            "+bits+"'d"+i+": dout <= "+width+"'h"+word+";").filter(Boolean).join('\n')}
            default: dout <= ${width}'d0;
        endcase
    end
endmodule
`;
 }else if(kind==='fifo_sc'){
  rtl=generateFifo(j).rtl;
  summary=summary.split(' · 将空')[0];
 }else rtl=generateRam({...j,kind:kind.toUpperCase()}).rtl;
 const inputs=[],outputs=[];
 for(const [,direction,msb,pin] of rtl.matchAll(/^\s*(input|output) (?:reg|wire) (?:\[(\d+):0\] )?(\w+)/gm))
  (direction==='input'?inputs:outputs).push([pin,msb?Number(msb)+1:1]);
 const template=name+' u_'+name+' (\n'+inputs.concat(outputs).map(([n])=>'    .'+n+'('+n+')').join(',\n')+'\n);';
 return {preview:{inputs,outputs,summary,template},files:{
  [name+'.v']:rtl,[name+'.hdlip.json']:JSON.stringify({...j,backend:'portable'},null,2)+'\n'
 }};
}
module.exports={create};
