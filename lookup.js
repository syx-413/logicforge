'use strict';
const glossary = require('./glossary.json');

// Prefer comments, strings and escaped identifiers before normal token matching.
const tokenPattern = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\\[^\s]+|`[A-Za-z_][A-Za-z0-9_$]*|\$?[A-Za-z_][A-Za-z0-9_$]*/g;
function collect(text) {
  const out = [];
  for (const match of text.matchAll(tokenPattern)) {
    const name = match[0];
    if (Object.hasOwn(glossary, name)) {
      out.push({ name, start: match.index, end: match.index + name.length, entry: glossary[name] });
    }
  }
  return out;
}
function atOffset(tokens, offset) {
  let start = 0;
  let end = tokens.length;
  while (start < end) {
    const mid = (start + end) >>> 1;
    const hit = tokens[mid];
    if (offset < hit.start) end = mid;
    else if (offset >= hit.end) start = mid + 1;
    else return hit;
  }
}
module.exports = { collect, atOffset };
