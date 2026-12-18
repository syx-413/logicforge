'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildRao, depths} = require('../gao-rtl');
const base = {moduleName:'top',clock:'clk',signals:['rst','count[0]','count[2]'],depth:256};

test('GAO Standard 单段全深度，首探针上升沿触发',()=>{
  const text = buildRao(base);
  assert.equal(buildRao(base),text);
  assert.match(text, /<GAO_ID>[01]{16}<\/GAO_ID>/);
  assert.match(text, /<Trigger index="0"><SignalList><Signal>rst<\/Signal>/);
  assert.match(text, /<Signal>count\[2\]<\/Signal>/);
  assert.match(text, /<MatchUnit index="0" enabled="1" .*value0="R".*trigger="0"/);
  assert.equal(text.match(/<Trigger index=/g).length,16);
  assert.equal(text.match(/<MatchUnit index=/g).length,16);
  assert.equal(depths.length,15);
  for (let d=4;d<=65536;d*=2)
    assert.ok(buildRao({...base, depth:d}).includes('storage_depth="'+d+'" window_num="1" capture_amount="'+d+'"'));
});
test('GAO 拒绝非法探针、XML 注入和不支持的深度',()=>{
  for (const bad of [{clock:'clk"'},{moduleName:'top/a'},{signals:[]},{signals:['clk']},
    {signals:['a','a']},{signals:['a[1:0]']},{signals:['<tag>']},{depth:3},{depth:131072},{depth:'256'}])
    assert.throws(()=>buildRao({...base,...bad}));
});
test('falling and both edges, pretrigger and range validation',()=>{
  for(const edge of ['F','B']) {
    const text=buildRao({...base,edge,position:128});
    assert.ok(text.includes('trigger_pos="128"'));
    assert.ok(text.includes('value0="'+edge+'"'));
  }
  for(const bad of [{edge:'<'},{position:256},{position:-1},{position:0.5}])
    assert.throws(()=>buildRao({...base,...bad}));
});
