'use strict';
const { contextAt, suggestions } = require('./completion');

function hintAt(text, offset, blocked) {
  const range = contextAt(text, offset, blocked);
  if (!range || (range.prefix.length < 2 && range.prefix !== '$')) return;
  if (!suggestions(range.prefix).length) return;
  const remainder = text.slice(offset).match(/^[^\r\n]*/)[0];
  if (/\S/.test(remainder)) return;
  return { offset: offset + remainder.length };
}

function registerHints(vscode, context, selector, entryFor, readBlocked) {
  const window = vscode.window;
  const marker = window.createTextEditorDecorationType({
    rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    after: { color: new vscode.ThemeColor('editorCodeLens.foreground'), margin: '0 0 0 1.3em' },
  });
  const status = window.createStatusBarItem(vscode.StatusBarAlignment.Right, 30);
  status.name = 'HDL 中文快捷键';
  status.command = 'editor.action.triggerSuggest';
  let shownEditor;
  let pending;

  function clear() {
    if (shownEditor) shownEditor.setDecorations(marker, []);
    shownEditor = undefined;
    status.hide();
  }
  function render() {
    const editor = window.activeTextEditor;
    if (shownEditor && shownEditor !== editor) clear();
    if (!editor || editor.selections.length !== 1 || !editor.selection.isEmpty ||
        !vscode.languages.match(selector, editor.document) || /^(v|vlang)$/i.test(editor.document.languageId)) {
      clear();
      return;
    }
    const doc = editor.document;
    const opts = vscode.workspace.getConfiguration('hdlHoverZh', doc.uri);
    if (!opts.get('shortcutHints.enabled', true) || !opts.get('completion.enabled', true)) {
      clear();
      return;
    }
    const index = entryFor(doc);
    const hint = hintAt(index.text, doc.offsetAt(editor.selection.active), readBlocked(index));
    if (!hint) { clear(); return; }
    const at = doc.positionAt(hint.offset);
    const key = opts.get('shortcutHints.suggestKeyLabel', 'Ctrl+Space').trim() || 'Ctrl+Space';
    const more = '补全列表打开后：↑↓ 选择，Esc 关闭。插入代码模板后：Tab 跳到下一个占位。';
    editor.setDecorations(marker, [{
      range: new vscode.Range(at, at),
      renderOptions: { after: { contentText: key + ' 补全' } },
      hoverMessage: more,
    }]);
    shownEditor = editor;
    status.text = '$(lightbulb) ' + key + ' 补全';
    status.tooltip = '点击打开补全。' + more;
    status.show();
  }
  function schedule() {
    clearTimeout(pending);
    pending = setTimeout(render, 70);
  }
  context.subscriptions.push(
    marker, status,
    window.onDidChangeActiveTextEditor(schedule),
    window.onDidChangeTextEditorSelection(schedule),
    vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document === window.activeTextEditor?.document) schedule();
    }),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('hdlHoverZh')) schedule();
    }),
    { dispose() { clearTimeout(pending); } },
  );
  render();
}
module.exports = { hintAt, registerHints };
