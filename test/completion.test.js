'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blockedRanges, contextAt, suggestions } = require('../completion');
const Module = require('node:module');

const names = prefix => suggestions(prefix).map(x => x.name);
const at = (text, offset = text.length) => contextAt(text, offset, blockedRanges(text));
test('filters keyword and system function prefixes', () => {
  assert.deepEqual(names('$cl'), ['$clog2']);
  assert.ok(names('$').includes('$display'));
  assert.deepEqual(names('alw'), ['always', 'always_comb', 'always_ff', 'always_latch']);
  assert.equal(names('data').length, 0);
});
test('tracks the complete range, including the dollar sign and existing suffix', () => {
  assert.deepEqual(at('  $clog2(434)', 5), {start: 2, offset: 5, end: 8, prefix: '$cl'});
  assert.deepEqual(at('x\n$'), {start: 2, offset: 3, end: 3, prefix: '$'});
});
test('avoids completions inside comments and strings or on qualified names', () => {
  for (const s of ['// $cl', '/* $cl', '"$cl', 'u_tx.alw', 'p::alw', '`alw', "8'h", '\\alw']) assert.equal(at(s), undefined, s);
  assert.equal(at('/* comment */ $cl').prefix, '$cl');
  assert.equal(at('"foo // not a comment" $cl').prefix, '$cl');
  assert.equal(at('/* x */').prefix, '');
});
test('provides explicit snippets rather than expanding plain keywords', () => {
  assert.equal(suggestions('sv_c')[0].template.detail, '组合逻辑块');
  assert.match(suggestions('sv_c')[0].template.insertText, /^always_comb/);
  assert.equal(suggestions('always_comb')[0].template, undefined);
  assert.match(suggestions('v_comb')[0].template.insertText, /^always @\(\*\)/);
});
test('VS Code provider uses the $ trigger, inserts without duplicating $, and honors settings', () => {
  let completion;
  let enabled = true;
  const fake = {
    workspace: { getConfiguration: () => ({ get: () => enabled }) },
    languages: {
      registerHoverProvider() {},
      registerCompletionItemProvider(selector, provider, trigger) {
        assert.equal(trigger, '$');
        assert.ok(selector.includes('verilog'));
        completion = provider;
      }
    },
    MarkdownString: class { appendMarkdown() {} appendCodeblock() {} },
    CompletionItem: class { constructor(label, kind) { Object.assign(this, {label,kind}); } },
    CompletionItemKind: { Keyword: 1, Function: 2, Snippet: 3 },
    Range: class { constructor(start,end) { Object.assign(this, {start,end}); } },
    SnippetString: class { constructor(value) { this.value = value; } },
  };
  const original = Module._load;
  Module._load = function(id, ...args) {
    return id === 'vscode' ? fake : id === './hints' ? { registerHints() {} } : id === './rtl-tree' ? { registerTree() {} } : id === './constraints-editor' ? { registerConstraints() {} } : id === './gowin-ip' ? { registerGowin() {} } : original.call(this, id, ...args);
  };
  delete require.cache[require.resolve('../extension')];
  try { require('../extension').activate({subscriptions: []}); }
  finally { Module._load = original; }
  let text = '$clog2';
  const doc = { version: 1, languageId: 'verilog', getText: () => text,
                offsetAt: x => x, positionAt: x => x };
  const token = { isCancellationRequested: false };
  const [item] = completion.provideCompletionItems(doc,3,token);
  assert.equal(item.label,'$clog2');
  assert.equal(item.range.inserting.start,0);
  assert.equal(item.range.inserting.end,3);
  assert.equal(item.range.replacing.end,6);
  assert.equal(item.kind,2);
  const inserted = text.slice(0,item.range.replacing.start) + item.label + text.slice(item.range.replacing.end);
  assert.equal(inserted,'$clog2');
  text='sv_ff';
  doc.version++;
  const [snip]=completion.provideCompletionItems(doc,5,token);
  assert.equal(snip.kind,3);
  assert.match(snip.insertText.value,/posedge/);
  enabled=false;
  assert.equal(completion.provideCompletionItems(doc,5,token),undefined);
});
