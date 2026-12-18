'use strict';
const {createHash} = require('node:crypto');
const {validName} = require('./ip-wizard');
const depths = Object.freeze(Array.from({length:15},(_,i)=>2**(i+2)));
const triggerValues = Object.freeze(['R','F','B','1','0','X','N']);

function estimateBsram(depth, signalCount) {
  const bits = Math.max(1, Number(depth) || 0) * Math.max(1, Number(signalCount) || 0);
  return Math.max(1, Math.ceil(bits / 18432));
}

function buildRao({
  moduleName,
  clock,
  signals,
  depth,
  edge = 'R',
  position = 0,
  sampleEdge = 'R',
  segments = 1,
  expressionType = 'Static',
  implementation = 0,
  captureInit = false,
  forceFalling = false,
  counterEnable = false,
  counterWidth = 2,
  counter = 2,
  continuous = false,
  matchFunc = 0,
}) {
  if (!validName(moduleName) || !validName(clock)) throw Error('请使用简单模块名和单比特采样时钟名。');
  if (!depths.includes(depth)) throw Error('采样深度应为 4 至 65536 之间的 2 的整数次幂。');
  if (!triggerValues.includes(edge)) throw Error('触发条件无效，仅支持 R/F/B/1/0/X/N。');
  if (!['R','F'].includes(sampleEdge)) throw Error('采样时钟边沿无效。');
  if (!Number.isInteger(segments) || segments < 1 || (segments & (segments - 1)) !== 0 || segments > Math.max(1, depth / 4))
    throw Error('分段数必须是 2 的幂，且不超过采样深度的 1/4。');
  const captureAmount = Math.floor(depth / segments);
  if (!Number.isInteger(position) || position < 0 || position >= captureAmount)
    throw Error('触发位置必须在单段采样窗口内（0 至 ' + (captureAmount - 1) + '）。');
  if (!['Static','Dynamic'].includes(expressionType)) throw Error('触发表达式类型仅支持 Static 或 Dynamic。');
  if (![0, 1, 2].includes(implementation)) throw Error('存储实现仅支持 BSRAM(0)、SSRAM(1) 或 REG(2)。');
  if (![0, 1].includes(matchFunc)) throw Error('匹配函数仅支持 ==(0) 或 !=(1)。');
  if (!Array.isArray(signals) || !signals.length ||
    Array.from(signals).some(s=>typeof s!=='string' || !validName(s.split('[')[0]) || !/^[a-zA-Z_]\w*(?:\[(?:0|[1-9]\d*)\])?$/.test(s)))
    throw Error('请指定探针名称，例如 valid 或 data[0]。');
  if (signals.includes(clock) || signals.length!==new Set(signals).size) throw Error('请移除重复探针和采样时钟。');
  if (implementation === 2 && depth * (signals.length + 1) > 512)
    throw Error('REG 存储模式要求 采样深度 × (探针位数 + 1) ≤ 512（SUG114 §3.1.2）。');
  if (counterEnable) {
    if (!Number.isInteger(counterWidth) || counterWidth < 1 || counterWidth > 16)
      throw Error('计数器位宽应为 1 至 16。');
    const maxCount = 2 ** counterWidth;
    if (!Number.isInteger(counter) || counter < 1 || counter > maxCount)
      throw Error('触发计数值应为 1 至 ' + maxCount + '。');
  }

  const cEnable = counterEnable ? 1 : 0;
  const cWidth = counterEnable ? counterWidth : 2;
  const cVal = counterEnable ? counter : 2;
  const cCont = counterEnable && continuous ? 1 : 0;
  const trigType = sampleEdge === 'F' ? 1 : 0;

  const id = createHash('sha256').update(JSON.stringify([moduleName,clock,signals,depth])).digest().readUInt16BE().toString(2).padStart(16,'0');
  const slots = Array.from({length:16},(_,i)=>i);
  const triggers = slots.map(i=>i ? '            <Trigger index="'+i+'"/>' :
    '            <Trigger index="0"><SignalList><Signal>'+signals[0]+'</Signal></SignalList></Trigger>');
  const matches = slots.map(i=>`            <MatchUnit index="${i}" enabled="${i?0:1}" match_type="${i?0:1}" counter_enable="${i?0:cEnable}" counter_width="${i?2:cWidth}" counter="${i?2:cVal}" countinuous="${i?0:cCont}" func="${i?0:matchFunc}" value0="${i?'':edge}" value1="${i?'':'0'}"${i?'':' trigger="0"'}/>`);

  const extraAttrs =
    (implementation !== 0 ? ` implementation="${implementation}"` : '') +
    (captureInit ? ' capture_init_data_enabled="true"' : '');

  return `<?xml version="1.0" encoding="UTF-8"?>
<GAO_CONFIG>
    <Version>3.0</Version>
    <Mode>Standard</Mode>
    <AoCore index="0" sample_clock="${clock}" trig_type="${trigType}" storage_depth="${depth}" window_num="${segments}" capture_amount="${captureAmount}"${extraAttrs} trigger_pos="${position}" module_name="${moduleName}" force_trigger_by_falling_edge="${forceFalling ? 'true' : 'false'}">
        <SignalList>
${signals.map(s=>'            <Signal>'+s+'</Signal>').join('\n')}
        </SignalList>
        <Triggers>
${triggers.join('\n')}
        </Triggers>
        <MatchUnits>
${matches.join('\n')}
        </MatchUnits>
        <Expressions type="${expressionType}"><Expression>M0</Expression></Expressions>
    </AoCore>
    <GAO_ID>${id}</GAO_ID>
</GAO_CONFIG>
`;
}

module.exports = {buildRao, depths, triggerValues, estimateBsram};
