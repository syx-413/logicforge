'use strict';
const glossary = require('./glossary.json');

const snippets = {
  sv_module: {
    detail: '模块骨架',
    insertText: 'module ${1:module_name} (\n  input wire ${2:clk}\n);\n  $0\nendmodule',
  },
  sv_ff: {
    detail: '上升沿时序块',
    insertText: 'always_ff @(posedge ${1:clk}) begin\n  $0\nend',
  },
  sv_comb: {
    detail: '组合逻辑块',
    insertText: 'always_comb begin\n  $0\nend',
  },
  v_comb: {
    detail: 'Verilog 组合逻辑块',
    insertText: 'always @(*) begin\n  $0\nend',
  },
};

// Comments, strings, and escaped identifiers are excluded from suggestions.
const exclusionPattern = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\\[^\s]+/g;
function blockedRanges(text) {
  const ranges = [];
  for (const m of text.matchAll(exclusionPattern)) {
    const s = m[0];
    const open = s.startsWith('//')
      || (s.startsWith('/*') && !s.endsWith('*/'))
      || (s.startsWith('"') && !/^"(?:\\[\s\S]|[^"\\])*"$/.test(s))
      || s.startsWith('\\');
    ranges.push({ start: m.index, end: m.index + s.length, includeEnd: open });
  }
  return ranges;
}
function contextAt(text, offset, blocked) {
  if (blocked.some(r => r.start <= offset && (offset < r.end || (r.includeEnd && offset === r.end)))) return;
  const left = text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset);
  const prefix = left.match(/[A-Za-z0-9_$]*$/)[0];
  if (prefix && !/^(\$[A-Za-z_][A-Za-z0-9_$]*|\$|[A-Za-z_][A-Za-z0-9_$]*)$/.test(prefix)) return;
  const start = offset - prefix.length;
  if (/[.'\x60\\]$|::$/.test(left.slice(0, left.length - prefix.length))) return;
  const suffix = text.slice(offset).match(/^[A-Za-z0-9_$]*/)[0];
  return { start, offset, end: offset + suffix.length, prefix };
}
function suggestions(prefix) {
  const list = Object.keys(glossary)
    .filter(name => name.startsWith(prefix))
    .map(name => ({ name, entry: glossary[name], system: name.startsWith('$') }));
  if (prefix.length > 0) {
    for (const [name, template] of Object.entries(snippets)) {
      if (name.startsWith(prefix)) list.push({ name, template });
    }
  }
  return list;
}
module.exports = { blockedRanges, contextAt, suggestions };

