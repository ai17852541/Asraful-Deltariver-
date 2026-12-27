import type { FootprintCandle } from '../types/trading.ts';

export interface CustomIndicatorDefinition {
  id: string;
  name: string;
  expression: string;
  placement: 'OVERLAY' | 'SUBCHART';
  color: string;
  enabled: boolean;
  alertEnabled: boolean;
  alertCondition: 'GT' | 'LT' | 'CROSS_ABOVE' | 'CROSS_BELOW';
  alertThreshold: number;
  createdAtMs: number;
}

export interface CustomIndicatorEvalResult {
  ok: boolean;
  values: Array<number | null>;
  latestValue: number | null;
  minValue: number | null;
  maxValue: number | null;
  error: string | null;
}

type Token =
  | { type: 'NUM'; value: number }
  | { type: 'IDENT'; value: string }
  | { type: 'OP'; value: string }
  | { type: 'LPAREN' }
  | { type: 'RPAREN' }
  | { type: 'COMMA' }
  | { type: 'EOF' };

type ExprNode =
  | { kind: 'num'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '-'; operand: ExprNode }
  | { kind: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { kind: 'call'; name: string; args: ExprNode[] };

const MAX_EXPR_LENGTH = 240;
const ALLOWED_VARS = new Set([
  'open',
  'high',
  'low',
  'close',
  'volume',
  'buyvolume',
  'sellvolume',
  'delta',
  'cvd',
  'hl2',
  'hlc3',
  'ohlc4',
]);

const ALLOWED_FUNCTION_ARITY: Record<string, number> = {
  sma: 2,
  ema: 2,
  rsi: 2,
  stdev: 2,
  highest: 2,
  lowest: 2,
  abs: 1,
  min: 2,
  max: 2,
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA' });
      i += 1;
      continue;
    }
    if ('+-*/%^<>='.includes(ch)) {
      const two = input.slice(i, i + 2);
      if (two === '>=' || two === '<=' || two === '==') {
        tokens.push({ type: 'OP', value: two });
        i += 2;
      } else {
        tokens.push({ type: 'OP', value: ch });
        i += 1;
      }
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      while (end < input.length && /[0-9.]/.test(input[end])) end += 1;
      const num = Number(input.slice(i, end));
      if (!Number.isFinite(num)) throw new Error(`Invalid number literal: ${input.slice(i, end)}`);
      tokens.push({ type: 'NUM', value: num });
      i = end;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i;
      while (end < input.length && /[A-Za-z0-9_]/.test(input[end])) end += 1;
      tokens.push({ type: 'IDENT', value: input.slice(i, end).toLowerCase() });
      i = end;
      continue;
    }
    throw new Error(`Unexpected character "${ch}" at index ${i}`);
  }
  tokens.push({ type: 'EOF' });
  return tokens;
}

class SafeExprParser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: 'EOF' };
  }

  private next(): Token {
    const t = this.peek();
    this.pos += 1;
    return t;
  }

  parse(): ExprNode {
    const node = this.parseComparison();
    if (this.peek().type !== 'EOF') {
      throw new Error('Unexpected trailing tokens in expression');
    }
    return node;
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (
      this.peek().type === 'OP' &&
      ['>', '<', '>=', '<=', '=='].includes((this.peek() as { type: 'OP'; value: string }).value)
    ) {
      const op = (this.next() as { type: 'OP'; value: string }).value;
      const right = this.parseAdditive();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (
      this.peek().type === 'OP' &&
      ['+', '-'].includes((this.peek() as { type: 'OP'; value: string }).value)
    ) {
      const op = (this.next() as { type: 'OP'; value: string }).value;
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parsePower();
    while (
      this.peek().type === 'OP' &&
      ['*', '/', '%'].includes((this.peek() as { type: 'OP'; value: string }).value)
    ) {
      const op = (this.next() as { type: 'OP'; value: string }).value;
      const right = this.parsePower();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parsePower(): ExprNode {
    const base = this.parseUnary();
    if (this.peek().type === 'OP' && (this.peek() as { type: 'OP'; value: string }).value === '^') {
      this.next();
      const exp = this.parsePower();
      return { kind: 'binary', op: '^', left: base, right: exp };
    }
    return base;
  }

  private parseUnary(): ExprNode {
    if (this.peek().type === 'OP' && (this.peek() as { type: 'OP'; value: string }).value === '-') {
      this.next();
      return { kind: 'unary', op: '-', operand: this.parseUnary() };
    }
    if (this.peek().type === 'OP' && (this.peek() as { type: 'OP'; value: string }).value === '+') {
      this.next();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (tok.type === 'NUM') {
      this.next();
      return { kind: 'num', value: tok.value };
    }
    if (tok.type === 'LPAREN') {
      this.next();
      const inner = this.parseComparison();
      if (this.next().type !== 'RPAREN') {
        throw new Error('Missing closing parenthesis ")"');
      }
      return inner;
    }
    if (tok.type === 'IDENT') {
      this.next();
      if (this.peek().type === 'LPAREN') {
        this.next();
        const args: ExprNode[] = [];
        if (this.peek().type !== 'RPAREN') {
          args.push(this.parseComparison());
          while (this.peek().type === 'COMMA') {
            this.next();
            args.push(this.parseComparison());
          }
        }
        if (this.next().type !== 'RPAREN') {
          throw new Error(`Missing closing parenthesis for function ${tok.value}()`);
        }
        const expectedArity = ALLOWED_FUNCTION_ARITY[tok.value];
        if (expectedArity === undefined) {
          throw new Error(
            `Unsupported function "${tok.value}". Supported: sma, ema, rsi, stdev, highest, lowest, abs, min, max`
          );
        }
        if (args.length !== expectedArity) {
          throw new Error(`${tok.value}() requires exactly ${expectedArity} argument(s)`);
        }
        return { kind: 'call', name: tok.value, args };
      }
      if (!ALLOWED_VARS.has(tok.value)) {
        throw new Error(
          `Unknown identifier "${tok.value}". Allowed: close, open, high, low, volume, buyVolume, sellVolume, delta, cvd, hl2, hlc3, ohlc4`
        );
      }
      return { kind: 'var', name: tok.value };
    }
    throw new Error('Expected number, variable, function call, or "("');
  }
}

function getVarSeries(candles: FootprintCandle[], name: string): number[] {
  return candles.map((c) => {
    switch (name) {
      case 'open':
        return c.open;
      case 'high':
        return c.high;
      case 'low':
        return c.low;
      case 'close':
        return c.close;
      case 'volume':
        return c.volume;
      case 'buyvolume':
        return c.buyVolume;
      case 'sellvolume':
        return c.sellVolume;
      case 'delta':
        return c.delta;
      case 'cvd':
        return c.cvd;
      case 'hl2':
        return (c.high + c.low) / 2;
      case 'hlc3':
        return (c.high + c.low + c.close) / 3;
      case 'ohlc4':
        return (c.open + c.high + c.low + c.close) / 4;
      default:
        return 0;
    }
  });
}

function calcSma(series: Array<number | null>, period: number): Array<number | null> {
  const n = Math.max(1, Math.min(200, Math.round(period)));
  return series.map((_, idx) => {
    if (idx < n - 1) return null;
    let sum = 0;
    for (let j = idx - n + 1; j <= idx; j += 1) {
      const v = series[j];
      if (v === null || !Number.isFinite(v)) return null;
      sum += v;
    }
    return sum / n;
  });
}

function calcEma(series: Array<number | null>, period: number): Array<number | null> {
  const n = Math.max(1, Math.min(200, Math.round(period)));
  const k = 2 / (n + 1);
  const out: Array<number | null> = new Array(series.length).fill(null);
  let prev: number | null = null;
  for (let i = 0; i < series.length; i += 1) {
    const v = series[i];
    if (v === null || !Number.isFinite(v)) continue;
    prev = prev === null ? v : v * k + prev * (1 - k);
    if (i >= n - 1) out[i] = prev;
  }
  return out;
}

function calcRsi(series: Array<number | null>, period: number): Array<number | null> {
  const n = Math.max(2, Math.min(100, Math.round(period)));
  const out: Array<number | null> = new Array(series.length).fill(null);
  for (let i = n; i < series.length; i += 1) {
    let gain = 0;
    let loss = 0;
    let valid = true;
    for (let j = i - n + 1; j <= i; j += 1) {
      const cur = series[j];
      const prev = series[j - 1];
      if (cur === null || prev === null) {
        valid = false;
        break;
      }
      const d = cur - prev;
      if (d >= 0) gain += d;
      else loss += -d;
    }
    if (!valid) continue;
    if (loss === 0) out[i] = 100;
    else {
      const rs = gain / loss;
      out[i] = 100 - 100 / (1 + rs);
    }
  }
  return out;
}

function calcStdev(series: Array<number | null>, period: number): Array<number | null> {
  const n = Math.max(2, Math.min(200, Math.round(period)));
  const sma = calcSma(series, n);
  return series.map((_, idx) => {
    const mean = sma[idx];
    if (mean === null || idx < n - 1) return null;
    let sq = 0;
    for (let j = idx - n + 1; j <= idx; j += 1) {
      const v = series[j];
      if (v === null) return null;
      sq += (v - mean) * (v - mean);
    }
    return Math.sqrt(sq / n);
  });
}

function calcRollingExtreme(
  series: Array<number | null>,
  period: number,
  kind: 'highest' | 'lowest'
): Array<number | null> {
  const n = Math.max(1, Math.min(200, Math.round(period)));
  return series.map((_, idx) => {
    if (idx < n - 1) return null;
    let best: number | null = null;
    for (let j = idx - n + 1; j <= idx; j += 1) {
      const v = series[j];
      if (v === null || !Number.isFinite(v)) return null;
      best = best === null ? v : kind === 'highest' ? Math.max(best, v) : Math.min(best, v);
    }
    return best;
  });
}

function evalNode(node: ExprNode, candles: FootprintCandle[]): Array<number | null> {
  const len = candles.length;
  switch (node.kind) {
    case 'num':
      return new Array<number>(len).fill(node.value);
    case 'var':
      return getVarSeries(candles, node.name);
    case 'unary': {
      const inner = evalNode(node.operand, candles);
      return inner.map((v) => (v === null ? null : -v));
    }
    case 'binary': {
      const l = evalNode(node.left, candles);
      const r = evalNode(node.right, candles);
      return l.map((lv, i) => {
        const rv = r[i];
        if (lv === null || rv === null) return null;
        let out: number;
        switch (node.op) {
          case '+': out = lv + rv; break;
          case '-': out = lv - rv; break;
          case '*': out = lv * rv; break;
          case '/': out = rv === 0 ? NaN : lv / rv; break;
          case '%': out = rv === 0 ? NaN : lv % rv; break;
          case '^': out = Math.pow(lv, rv); break;
          case '>': out = lv > rv ? 1 : 0; break;
          case '<': out = lv < rv ? 1 : 0; break;
          case '>=': out = lv >= rv ? 1 : 0; break;
          case '<=': out = lv <= rv ? 1 : 0; break;
          case '==': out = Math.abs(lv - rv) < 1e-9 ? 1 : 0; break;
          default: return null;
        }
        return Number.isFinite(out) ? out : null;
      });
    }
    case 'call': {
      const fn = node.name;
      if (fn === 'sma' || fn === 'ema' || fn === 'rsi' || fn === 'stdev' || fn === 'highest' || fn === 'lowest') {
        if (node.args.length !== 2) throw new Error(`${fn}(series, period) requires exactly 2 arguments`);
        const series = evalNode(node.args[0], candles);
        if (node.args[1].kind !== 'num') throw new Error(`${fn}() period must be a constant number`);
        const p = node.args[1].value;
        if (fn === 'sma') return calcSma(series, p);
        if (fn === 'ema') return calcEma(series, p);
        if (fn === 'rsi') return calcRsi(series, p);
        if (fn === 'stdev') return calcStdev(series, p);
        return calcRollingExtreme(series, p, fn);
      }
      if (fn === 'abs') {
        if (node.args.length !== 1) throw new Error('abs(x) requires 1 argument');
        return evalNode(node.args[0], candles).map((v) => (v === null ? null : Math.abs(v)));
      }
      if (fn === 'max' || fn === 'min') {
        if (node.args.length !== 2) throw new Error(`${fn}(a, b) requires 2 arguments`);
        const a = evalNode(node.args[0], candles);
        const b = evalNode(node.args[1], candles);
        return a.map((av, i) => {
          const bv = b[i];
          if (av === null || bv === null) return null;
          return fn === 'max' ? Math.max(av, bv) : Math.min(av, bv);
        });
      }
      throw new Error(`Unsupported function "${fn}". Supported: sma, ema, rsi, stdev, highest, lowest, abs, min, max`);
    }
  }
}

export function validateCustomExpression(expression: string): { valid: boolean; error: string | null } {
  const trimmed = expression.trim();
  if (!trimmed) return { valid: false, error: 'Expression cannot be empty.' };
  if (trimmed.length > MAX_EXPR_LENGTH) {
    return { valid: false, error: `Expression exceeds maximum length (${MAX_EXPR_LENGTH}).` };
  }
  try {
    const parser = new SafeExprParser(tokenize(trimmed));
    parser.parse();
    return { valid: true, error: null };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Safely parses and evaluates a custom indicator formula over real FootprintCandle data.
 * Zero eval() or Function() usage — strictly recursive-descent AST evaluation.
 */
export function evaluateCustomIndicator(
  expression: string,
  candles: FootprintCandle[]
): CustomIndicatorEvalResult {
  const trimmed = expression.trim();
  if (!trimmed || trimmed.length > MAX_EXPR_LENGTH) {
    return {
      ok: false,
      values: [],
      latestValue: null,
      minValue: null,
      maxValue: null,
      error: `Expression must be between 1 and ${MAX_EXPR_LENGTH} characters.`,
    };
  }
  try {
    const ast = new SafeExprParser(tokenize(trimmed)).parse();
    const rawValues = evalNode(ast, candles);
    const values = rawValues.map((v) => (v === null ? null : Number(v.toFixed(4))));
    let latestValue: number | null = null;
    let minValue: number | null = null;
    let maxValue: number | null = null;
    for (const v of values) {
      if (v === null) continue;
      latestValue = v;
      minValue = minValue === null ? v : Math.min(minValue, v);
      maxValue = maxValue === null ? v : Math.max(maxValue, v);
    }
    return { ok: true, values, latestValue, minValue, maxValue, error: null };
  } catch (err) {
    return {
      ok: false,
      values: [],
      latestValue: null,
      minValue: null,
      maxValue: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export const DEFAULT_CUSTOM_INDICATORS: CustomIndicatorDefinition[] = [
  {
    id: 'CUST-EMA-20',
    name: 'EMA(20) Trend',
    expression: 'ema(close, 20)',
    placement: 'OVERLAY',
    color: '#38bdf8',
    enabled: false,
    alertEnabled: false,
    alertCondition: 'CROSS_BELOW',
    alertThreshold: 0,
    createdAtMs: 0,
  },
  {
    id: 'CUST-DELTA-RATIO',
    name: 'Delta Pressure %',
    expression: '(delta / max(volume, 1)) * 100',
    placement: 'SUBCHART',
    color: '#f59e0b',
    enabled: false,
    alertEnabled: false,
    alertCondition: 'LT',
    alertThreshold: -25,
    createdAtMs: 0,
  },
  {
    id: 'CUST-RSI-14',
    name: 'RSI(14) Formula',
    expression: 'rsi(close, 14)',
    placement: 'SUBCHART',
    color: '#a855f7',
    enabled: false,
    alertEnabled: false,
    alertCondition: 'GT',
    alertThreshold: 70,
    createdAtMs: 0,
  },
];
