// node tools/curvecheck.mjs [目录或 JavaScript 文件]
// Flags private ease definitions, power/exponential/trig formulas, and lerp
// weights from outside the shared curves. A flag may be geometry or a static
// coefficient. Add a trailing // curve-ok: <reason> on the reported line for
// verified exceptions. Public curves include E.*, R.K.antic/curves, R.kf and camera helpers.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const template = fileURLToPath(new URL('../template/shots.js', import.meta.url));

function* recipeFiles(input) {
  if (fs.statSync(input).isFile()) {
    yield input;
    return;
  }
  for (const entry of fs.readdirSync(input, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(input, entry.name);
    if (entry.isDirectory() && !/^[_.]/.test(entry.name)) yield* recipeFiles(file);
    else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) yield file;
  }
}

const identifier = /^[$\p{ID_Start}][$\p{ID_Continue}]*$/u;
const number = /^(?:\d|\.\d)/;
const easeName = /^(?:ease(?:In|Out|InOut|[A-Z_]).*|smoothstep|smootherstep)$/i;
const publicCurve = /^(?:(?:R\.)?E\.[\w$]+|(?:R\.K\.)?curves\.[\w$]+|(?:R\.K\.)?(?:antic|camPath|beat|drift|cutIn|pchip)|(?:R\.)?kf)\(/;

function tokenize(source) {
  const tokens = [], exemptions = new Set();
  const tokenRE = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[\p{ID_Start}$][\p{ID_Continue}$]*|(?:0[xbo][\da-f_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[+-]?[\d_]+)?)n?|\*\*|=>|===|!==|==|!=|>=|<=|\?\.|\.\.\.|./giyu;
  const regexLiteral = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\r\n\\[])+\/[a-z]*/iy;
  let i = 0, line = 1;
  function consume(value, keep = true) {
    if (keep) tokens.push({value, line});
    line += value.split('\n').length - 1;
    i += value.length;
  }
  function code(inTemplate = false) {
    let braces = 0;
    while (i < source.length) {
      tokenRE.lastIndex = i;
      const value = tokenRE.exec(source)[0];
      if (value === '`') {
        consume(value, false);
        const chunk = /(?:\\[\s\S]|[^$`\\]|\$(?!\{))+/y;
        while (i < source.length) {
          chunk.lastIndex = i;
          const part = chunk.exec(source);
          if (part) consume(part[0], false);
          else if (source[i] === '`') { consume('`', false); break; }
          else { consume('$', false); consume('{'); code(true); }
        }
        continue;
      }
      if (value === '/' && (!tokens.length || /^(?:[=(:,;[!{?]|return|=>|&&|\|\|)$/.test(tokens.at(-1).value))) {
        regexLiteral.lastIndex = i;
        const literal = regexLiteral.exec(source);
        if (literal) { consume(literal[0]); continue; }
      }
      if (value.startsWith('//') && /^\/\/\s*curve-ok:\s*\S/.test(value) && tokens.at(-1)?.line === line) exemptions.add(line);
      consume(value, !/^\s|^\/\/|^\/\*/.test(value));
      if (value === '{') braces++;
      if (value === '}' && braces-- === 0 && inTemplate) return;
    }
  }
  code();
  return {tokens, exemptions};
}

export function inspectCurves(source) {
  const {tokens, exemptions} = tokenize(source);
  const values = tokens.map(({value}) => value);
  const paired = new Map(), stack = [], scope = [], definitions = new Map();
  const findings = new Map();
  const matching = {'(': ')', '[': ']', '{': '}'};
  for (const [i, value] of values.entries()) {
    scope[i] = stack.filter((j) => values[j] === '{');
    if (Object.hasOwn(matching, value)) stack.push(i);
    else if (matching[values[stack.at(-1)]] === value) paired.set(stack.pop(), i);
    if (identifier.test(value) && values[i + 1] === '=' && !['.', '?.'].includes(values[i - 1])) {
      const bindings = definitions.get(value) ?? [];
      bindings.push(i);
      definitions.set(value, bindings);
    }
  }

  function split(start, end, isBoundary) {
    const ranges = [];
    let first = start;
    for (let i = start; i < end; i++) {
      if (isBoundary(i)) { ranges.push([first, i]); first = i + 1; }
      else if (paired.has(i)) i = paired.get(i);
    }
    ranges.push([first, end]);
    return ranges;
  }

  function assignmentEnd(start) {
    for (let i = start; i < values.length; i++) {
      if (/^[;,}\])]$/.test(values[i])) return i;
      if (i > start && tokens[i].line > tokens[i - 1].line &&
          /^(?:const|let|return|if|for|[\w$]+)$/.test(values[i]) &&
          !/^[+\-*/?:=]$/.test(values[i - 1])) return i;
      if (paired.has(i)) i = paired.get(i);
    }
    return values.length;
  }

  function sharedOrConstant(start, end, at, seen = new Set()) {
    while (values[start] === '(' && paired.get(start) === end - 1) { start++; end--; }
    if (start >= end) return false;
    const single = end === start + 1;
    if (single && identifier.test(values[start])) {
      const index = definitions.get(values[start])?.findLast((j) =>
        j < at && scope[j].every((parent) => scope[at].includes(parent)));
      if (index === undefined || seen.has(index)) return false;
      return sharedOrConstant(index + 2, assignmentEnd(index + 2), index, new Set([...seen, index]));
    }
    const expression = values.slice(start, end).join('');
    if (publicCurve.test(expression)) {
      const open = values.indexOf('(', start);
      const close = paired.get(open);
      if (close !== undefined && close < end &&
          /^(?:\.[\w$]+|\[\d+\])*$/.test(values.slice(close + 1, end).join(''))) return true;
    }
    if (expression.startsWith('clamp(') && paired.get(start + 1) === end - 1) {
      return sharedOrConstant(...split(start + 2, end - 1, (i) => values[i] === ',')[0], at, seen);
    }
    const branches = split(start, end, (i) => values[i] === '?' || values[i] === ':');
    if (branches.length === 3) return branches.slice(1).every(([a, b]) => sharedOrConstant(a, b, at, seen));
    const terms = split(start, end, (i) => i > start && ['+', '-', '*', '/'].includes(values[i]));
    if (terms.length > 1) return terms.every(([a, b]) => sharedOrConstant(a, b, at, seen));
    return values.slice(start, end).every((v) => number.test(v) || v === '-' || v === '+');
  }

  function flag(i, rule) {
    const {line} = tokens[i];
    if (!exemptions.has(line)) {
      const rules = findings.get(line) ?? new Set();
      rules.add(rule);
      findings.set(line, rules);
    }
  }

  for (const [i, value] of values.entries()) {
    const next = values[i + 1];
    if (value === '**') flag(i, '幂次公式');
    if (value === '*' && values[i - 1] === next && identifier.test(next ?? '')) flag(i, '进度自乘');
    if (value === 'Math' && next === '.' && /^(pow|exp|sin|cos|tan)$/.test(values[i + 2]) && values[i + 3] === '(') {
      flag(i, `Math.${values[i + 2]} 公式`);
    }
    const privateEase = easeName.test(value) || (value === 'ease' &&
      ['const', 'let', 'function'].includes(values[i - 1]));
    if (privateEase && (next === '(' || next === '=') && values[i - 1] !== '.') flag(i, '私有缓动函数');
    // A smoothstep can put the two copies of p on either side of (3 - 2*p).
    if (value === '*' && next === '(' && paired.has(i + 1)) {
      const end = paired.get(i + 1);
      if (identifier.test(values[i - 1] ?? '') && values[end + 1] === '*' && values[end + 2] === values[i - 1]) {
        flag(i, '进度自乘');
      }
    }
    if (value !== 'lerp' || next !== '(' || !paired.has(i + 1) || values[i - 1] === 'function') continue;
    const args = split(i + 2, paired.get(i + 1), (j) => values[j] === ',');
    if (args.length >= 3 && !sharedOrConstant(...args[2], i)) flag(i, 'lerp 系数来源');
  }
  const lines = source.split(/\r?\n/);
  return [...findings].sort(([a], [b]) => a - b).map(([line, rules]) => ({
    line, rules: [...rules], snippet: lines[line - 1].trim(),
  }));
}

export function scanRecipe(file) {
  return inspectCurves(fs.readFileSync(file, 'utf8'));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  let count = 0, files = 0;
  const input = path.resolve(process.argv[2] ?? template);
  for (const file of recipeFiles(input)) {
    files++;
    const findings = scanRecipe(file);
    const display = path.relative(process.cwd(), file);
    for (const {line, rules, snippet} of findings) {
      console.log(display + ':' + line + ' [' + rules.join('、') + '] ' + snippet);
    }
    count += findings.length;
  }
  if (!files) {
    console.error('curvecheck: 没有找到 JavaScript 文件。');
    process.exitCode = 1;
  } else {
    console.log('curvecheck: ' + count + ' 条，扫描 ' + files + ' 个文件。');
    process.exitCode = Number(count > 0);
  }
}
