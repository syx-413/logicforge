'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { blockedRanges } = require('../completion');
const { hintAt, registerHints } = require('../hints');
const hint = (s, i = s.length) => hintAt(s, i, blockedRanges(s));

test('shortcut hint only appears on a matching prefix, at the end of the line', () => {
  assert.deepEqual(hint(' localparam x = $cl'), { offset: 19 });
  assert.deepEqual(hint('alw   \nwire a;', 3), { offset: 6 });
  assert.deepEqual(hint('$'), { offset: 1 });
  for (const [s, i] of [['a'], ['abc'], ['// $cl'], ['x.alw'], ['"alw'], ['$clog2(434)', 3]]) {
    assert.equal(hint(s, i), undefined, s);
  }
});

test('VS Code UI renders, hides and relabels shortcuts; button uses native completion', async () => {
  const handlers = {};
  const config = new Map();
  const status = {visible: false, show() { this.visible = true; }, hide() { this.visible = false; }};
  const event = name => fn => { handlers[name] = fn; return {}; };
  let options = [];
  let text = '$cl';
  const doc = {uri: {}, languageId: 'verilog', offsetAt: x => x, positionAt: x => x};
  const edit = {document: doc, selection: {isEmpty: true, active: 3},
                selections: [{}], setDecorations(_, list) { options = list; }};
  const vscode = {
    window: {
      activeTextEditor: edit,
      createTextEditorDecorationType: () => ({}),
      createStatusBarItem: () => status,
      onDidChangeActiveTextEditor: event('editor'),
      onDidChangeTextEditorSelection: event('selection'),
    },
    workspace: {
      onDidChangeConfiguration: event('config'),
      onDidChangeTextDocument: event('doc'),
      getConfiguration: () => ({get(k, fallback) { return config.get(k) ?? fallback; }}),
    },
    StatusBarAlignment: {Right: 1},
    DecorationRangeBehavior: {ClosedClosed: 1},
    ThemeColor: class {},
    Range: class { constructor(start,end) { Object.assign(this,{start,end}); } },
    languages: {match: () => 10},
  };
  const ctx = {subscriptions: []};
  registerHints(vscode,ctx,['verilog'], () => ({text}), index => blockedRanges(index.text));
  assert.equal(status.visible, true);
  assert.equal(status.command, 'editor.action.triggerSuggest');
  assert.deepEqual([options[0].range.start,options[0].range.end],[3,3]);
  assert.equal(options[0].renderOptions.after.contentText, 'Ctrl+Space 补全');
  config.set('shortcutHints.suggestKeyLabel','Alt+Space');
  handlers.config({affectsConfiguration: () => true});
  await new Promise(r => setTimeout(r,110));
  assert.equal(options[0].renderOptions.after.contentText,'Alt+Space 补全');
  text='// $cl';
  edit.selection.active=text.length;
  handlers.doc({document:doc});
  await new Promise(r => setTimeout(r,110));
  assert.equal(status.visible,false);
  assert.deepEqual(options, []);
  text='alw';
  edit.selection.active=3;
  config.set('shortcutHints.enabled',false);
  handlers.selection();
  await new Promise(r => setTimeout(r,110));
  assert.equal(status.visible,false);
});
