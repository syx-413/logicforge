'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { collect, atOffset } = require('../lookup');
const glossary = require('../glossary.json');
const Module = require('node:module');

test('content includes the requested terms and examples', () => {
  for (const name of ['$clog2', 'always', 'localparam']) {
    assert.ok(glossary[name].description);
    assert.ok(glossary[name].example);
  }
  assert.match(glossary.$clog2.description, /434.*9 位/);
});

test('finds full token and range including dollar sign', () => {
  const text = 'module test;\n  localparam DIV_W = $clog2(434);\nendmodule';
  const list = collect(text);
  const i = text.indexOf('$clog2');
  assert.equal(atOffset(list, i).name, '$clog2');
  assert.equal(atOffset(list, i + 5).name, '$clog2');
  assert.equal(atOffset(list, i + 6), undefined);
  assert.equal(atOffset(list, text.indexOf('localparam')).name, 'localparam');
});

test('ignores comments, strings, macro names and partial identifiers', () => {
  const text = [
    '// always $clog2', '/* localparam', 'always */',
    'wire always_count; wire \\module ;', 'initial $display("always \\" $clog2");',
    '`always', 'always @(posedge clk) begin end'
  ].join('\n');
  assert.deepEqual(collect(text).map(x => x.name),
    ['wire', 'wire', 'initial', '$display', 'always', 'posedge', 'begin', 'end']);
});

test('VS Code entry point registers the hover, returns markdown, respects edits and cancellation', () => {
  let impl;
  const subscriptions = [];
  const disposable = {};
  const mock = {
    languages: { registerHoverProvider(sel, provider) {
      assert.ok(sel.includes('systemverilog'));
      assert.ok(sel.includes('verilog'));
      impl = provider;
      return disposable;
    }, registerCompletionItemProvider() { return disposable; }},
    MarkdownString: class {
      value = '';
      appendMarkdown(s) { this.value += s; }
      appendCodeblock(s, lang) { this.value += '\n' + lang + '\n' + s; }
    },
    Range: class { constructor(start, end) { Object.assign(this, {start, end}); } },
    Hover: class { constructor(contents, range) { Object.assign(this, {contents, range}); } }
  };
  const original = Module._load;
  Module._load = function(id, ...args) {
    return id === 'vscode' ? mock : id === './hints' ? { registerHints() {} } : id === './rtl-tree' ? { registerTree() {} } : id === './constraints-editor' ? { registerConstraints() {} } : id === './gowin-ip' ? { registerGowin() {} } : original.call(this, id, ...args);
  };
  delete require.cache[require.resolve('../extension')];
  try { require('../extension').activate({subscriptions}); }
  finally { Module._load = original; }
  assert.deepEqual(subscriptions, [disposable, disposable]);
  let text = '$clog2(434)';
  const doc = { version: 1, languageId: 'systemverilog', getText: () => text,
                offsetAt: x => x, positionAt: x => x };
  const token = { isCancellationRequested: false };
  const hit = impl.provideHover(doc, 0, token);
  assert.match(hit.contents.value, /HDL 中文.*clog2/);
  assert.equal(hit.contents.isTrusted, false);
  assert.equal(hit.range.start, 0);
  assert.equal(hit.range.end, 6);
  doc.version++;
  text = 'always begin end';
  assert.match(impl.provideHover(doc, 0, token).contents.value, /always/);
  assert.equal(impl.provideHover(doc, 0, {isCancellationRequested: true}), undefined);
  doc.languageId = 'v';
  assert.equal(impl.provideHover(doc, 0, token), undefined);
});
