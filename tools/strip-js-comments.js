'use strict';
/*
 * strip-js-comments.js — remove every JavaScript comment from a
 * source string (ToDo 434, user instruction 2026-12-20: the final
 * build carries no script comments; sources keep theirs).
 *
 * A small tokenizer, not a regex: string literals, template
 * literals (including ${} nesting) and regular-expression literals
 * are copied verbatim, so a "//" or "/*" inside them survives.
 * Regex-vs-divide is decided from the previous significant token,
 * the usual heuristic. A removed comment is replaced by a space,
 * or by a newline when the comment itself contained one, so token
 * separation and automatic-semicolon-insertion behaviour are
 * preserved. Whitespace is otherwise untouched (no minification:
 * user decision 2026-12-20).
 */
function stripJsComments(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  // Previous significant token class for regex detection:
  // 'value' (identifier, number, string, template, regex, ) ] })
  // means a following '/' divides; anything else allows a regex.
  let prev = 'op';
  const REGEX_AFTER_KEYWORD = new Set([
    'return', 'typeof', 'case', 'delete', 'void', 'in', 'of',
    'instanceof', 'new', 'throw', 'else', 'do', 'yield', 'await',
    'const', 'let', 'var', 'function', 'if', 'while', 'for',
    'switch', 'catch', 'with', 'extends', 'default', 'export',
    'import', 'static', 'get', 'set', 'async', 'class',
  ]);
  function isIdStart(c) { return /[A-Za-z_$]/.test(c) || c.charCodeAt(0) >= 128; }
  function isIdChar(c) { return /[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) >= 128; }

  while (i < n) {
    const c = src[i];
    const c2 = i + 1 < n ? src[i + 1] : '';
    if (c === '/' && c2 === '/') {
      let j = i + 2;
      while (j < n && src[j] !== '\n') j++;
      out.push(' ');
      i = j; // the newline itself is copied by the main loop
      continue;
    }
    if (c === '/' && c2 === '*') {
      let j = i + 2;
      let nl = false;
      while (j < n && !(src[j] === '*' && src[j + 1] === '/')) {
        if (src[j] === '\n') nl = true;
        j++;
      }
      out.push(nl ? '\n' : ' ');
      i = Math.min(n, j + 2);
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c) {
        if (src[j] === '\\') j++;
        j++;
      }
      out.push(src.slice(i, Math.min(n, j + 1)));
      i = j + 1;
      prev = 'value';
      continue;
    }
    if (c === '`') {
      // Template literal: copy verbatim, tracking ${} nesting so a
      // backtick or comment inside an interpolation is handled by
      // recursively stripping the interpolation expression.
      let j = i + 1;
      let chunk = '`';
      while (j < n) {
        const t = src[j];
        if (t === '\\') { chunk += src.slice(j, j + 2); j += 2; continue; }
        if (t === '`') { chunk += '`'; j++; break; }
        if (t === '$' && src[j + 1] === '{') {
          // Find the matching close brace, respecting strings,
          // templates and comments inside the expression.
          let depth = 1;
          let k = j + 2;
          while (k < n && depth > 0) {
            const e = src[k];
            if (e === '"' || e === "'" || e === '`') {
              const q = e; k++;
              while (k < n && src[k] !== q) { if (src[k] === '\\') k++; k++; }
              k++;
            } else if (e === '/' && src[k + 1] === '/') {
              while (k < n && src[k] !== '\n') k++;
            } else if (e === '/' && src[k + 1] === '*') {
              k += 2;
              while (k < n && !(src[k] === '*' && src[k + 1] === '/')) k++;
              k += 2;
            } else {
              if (e === '{') depth++;
              else if (e === '}') depth--;
              k++;
            }
          }
          chunk += '${' + stripJsComments(src.slice(j + 2, k - 1)) + '}';
          j = k;
          continue;
        }
        chunk += t;
        j++;
      }
      out.push(chunk);
      i = j;
      prev = 'value';
      continue;
    }
    if (c === '/' && prev !== 'value') {
      // Regular-expression literal.
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        const t = src[j];
        if (t === '\\') { j += 2; continue; }
        if (t === '\n') break; // unterminated: not a regex after all
        if (t === '[') inClass = true;
        else if (t === ']') inClass = false;
        else if (t === '/' && !inClass) { j++; break; }
        j++;
      }
      while (j < n && isIdChar(src[j])) j++; // flags
      out.push(src.slice(i, j));
      i = j;
      prev = 'value';
      continue;
    }
    if (isIdStart(c)) {
      let j = i + 1;
      while (j < n && isIdChar(src[j])) j++;
      const word = src.slice(i, j);
      out.push(word);
      i = j;
      prev = REGEX_AFTER_KEYWORD.has(word) ? 'op' : 'value';
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(c2))) {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z_.]/.test(src[j])) {
        // Stop before a member-access dot that is not part of the
        // number (e.g. "1 .toString()" keeps its space anyway;
        // "1..toString()" is a number then a dot).
        if (src[j] === '.' && src[j + 1] === '.') break;
        j++;
      }
      out.push(src.slice(i, j));
      i = j;
      prev = 'value';
      continue;
    }
    out.push(c);
    i++;
    if (c === ')' || c === ']' || c === '}') prev = 'value';
    else if (!/\s/.test(c)) prev = 'op';
  }
  return out.join('');
}

module.exports = { stripJsComments };
