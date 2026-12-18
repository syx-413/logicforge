'use strict';
const vscode = require('vscode');
const { collect, atOffset } = require('./lookup');
const { blockedRanges, contextAt, suggestions } = require('./completion');
const { registerHints } = require('./hints');
const { registerTree } = require('./rtl-tree');
const { registerConstraints } = require('./constraints-editor');
const { registerGowin } = require('./gowin-ip');

function documentation(name, entry) {
  const markdown = new vscode.MarkdownString();
  markdown.isTrusted = false;
  markdown.appendMarkdown('**HDL 中文 · `' + name + '`**\n\n');
  markdown.appendMarkdown(entry.description);
  if (entry.example) markdown.appendCodeblock(entry.example, 'systemverilog');
  return markdown;
}

function activate(context) {
  const cache = new WeakMap();
  const selector = [
    'verilog', 'systemverilog',
    { pattern: '**/*.{v,vh,sv,svh,V,VH,SV,SVH}' },
  ];
  function applicable(doc, token) {
    return !token.isCancellationRequested && !/^(v|vlang)$/i.test(doc.languageId);
  }
  function entryFor(doc) {
    let indexed = cache.get(doc);
    if (!indexed || indexed.version !== doc.version) {
      indexed = { version: doc.version, text: doc.getText() };
      cache.set(doc, indexed);
    }
    return indexed;
  }
  const readBlocked = index => (index.blocked ??= blockedRanges(index.text));
  context.subscriptions.push(vscode.languages.registerHoverProvider(selector, {
    provideHover(doc, position, token) {
      if (!applicable(doc, token)) return;
      const index = entryFor(doc);
      index.tokens ??= collect(index.text);
      const hit = atOffset(index.tokens, doc.offsetAt(position));
      if (!hit) return;
      const range = new vscode.Range(doc.positionAt(hit.start), doc.positionAt(hit.end));
      return new vscode.Hover(documentation(hit.name, hit.entry), range);
    },
  }));
  context.subscriptions.push(vscode.languages.registerCompletionItemProvider(selector, {
    provideCompletionItems(doc, position, token) {
      if (!applicable(doc, token) ||
          !vscode.workspace.getConfiguration('hdlHoverZh', doc.uri).get('completion.enabled', true)) return;
      const index = entryFor(doc);
      const where = contextAt(index.text, doc.offsetAt(position), readBlocked(index));
      if (!where) return;
      const a = doc.positionAt(where.start), b = doc.positionAt(where.end);
      return suggestions(where.prefix).map(({ name, entry, template, system }) => {
        const kind = template ? vscode.CompletionItemKind.Snippet
          : system ? vscode.CompletionItemKind.Function : vscode.CompletionItemKind.Keyword;
        const item = new vscode.CompletionItem(name, kind);
        item.range = { inserting: new vscode.Range(a, position), replacing: new vscode.Range(a, b) };
        item.filterText = name;
        item.detail = template ? 'HDL 中文 · ' + template.detail : 'HDL 中文';
        if (template) {
          item.insertText = new vscode.SnippetString(template.insertText);
          item.documentation = '插入后按 Tab 跳到下一个占位。';
        }
        else item.documentation = documentation(name, entry);
        return item;
      });
    },
  }, '$'));
  registerHints(vscode, context, selector, entryFor, readBlocked);
  registerTree(vscode, context);
  registerConstraints(vscode, context);
  registerGowin(vscode, context);
}
module.exports = { activate };
