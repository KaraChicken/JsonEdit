import {
  inspectJsonSafety,
  isForbiddenObjectKey,
  safeAssignProp,
  scanJsonForScriptPayloads,
  ScriptFinding,
  SECURITY_LIMITS,
  stripDangerousKeys,
} from './jsonSecurity';

export type JsonTokenType =
  | 'key'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'brace'
  | 'punctuation'
  | 'whitespace'
  | 'invalid';

export interface JsonToken {
  type: JsonTokenType;
  value: string;
}

export type IndentOption = '2' | '4' | 'tab';

export type JsonPathSegment = string | number;
export type JsonPath = JsonPathSegment[];

export interface JsonErrorInfo {
  message: string;
  line: number;
  column: number;
}

export interface JsonStats {
  lines: number;
  bytes: number;
  keys: number;
  values: number;
  maxDepth: number;
}

export interface JsonParseResult {
  valid: boolean;
  value?: unknown;
  error?: JsonErrorInfo;
  stats: JsonStats;
  removedPrototypeKeys: string[];
  scriptFindings: ScriptFinding[];
}

function scanJsonNumberEnd(text: string, start: number): number {
  const len = text.length;
  let i = start;
  if (text[i] === '-') i++;
  if (i >= len) return start;

  if (text[i] === '0') {
    i++;
  } else if (text[i] >= '1' && text[i] <= '9') {
    i++;
    while (i < len && text[i] >= '0' && text[i] <= '9') i++;
  } else {
    return start;
  }

  if (i < len && text[i] === '.') {
    const dotPos = i;
    i++;
    if (i < len && text[i] >= '0' && text[i] <= '9') {
      while (i < len && text[i] >= '0' && text[i] <= '9') i++;
    } else {
      i = dotPos;
    }
  }

  if (i < len && (text[i] === 'e' || text[i] === 'E')) {
    const expPos = i;
    i++;
    if (i < len && (text[i] === '+' || text[i] === '-')) i++;
    if (i < len && text[i] >= '0' && text[i] <= '9') {
      while (i < len && text[i] >= '0' && text[i] <= '9') i++;
    } else {
      i = expPos;
    }
  }

  return i;
}

/**
 * Tokenize JSON text into per-line token arrays for accurate key/value syntax highlighting.
 * Uses linear character scanning with zero regex backtracking or slice allocations.
 */
export function tokenizeJsonLines(text: string): JsonToken[][] {
  if (text.length > SECURITY_LIMITS.MAX_FILE_BYTES) {
    return [[{ type: 'invalid', value: '內容超過安全顯示上限，已停止高亮掃描。' }]];
  }

  const rawTokens: JsonToken[] = [];
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i];

    // Newline preserved as its own marker to split lines accurately
    if (ch === '\n') {
      rawTokens.push({ type: 'whitespace', value: '\n' });
      i++;
      continue;
    }

    if (ch === '\r') {
      i++;
      continue;
    }

    // Horizontal whitespace
    if (ch === ' ' || ch === '\t') {
      const start = i;
      while (i < len && (text[i] === ' ' || text[i] === '\t')) {
        i++;
      }
      rawTokens.push({ type: 'whitespace', value: text.slice(start, i) });
      continue;
    }

    // String (either key or string value)
    if (ch === '"') {
      const start = i;
      i++;
      let closed = false;
      while (i < len) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i++;
          closed = true;
          break;
        }
        if (text[i] === '\n' || text[i] === '\r') {
          break;
        }
        i++;
      }

      const strVal = text.slice(start, i);

      // Look ahead past whitespace/newlines to see if ':' follows
      let lookahead = i;
      while (
        lookahead < len &&
        (text[lookahead] === ' ' ||
          text[lookahead] === '\t' ||
          text[lookahead] === '\n' ||
          text[lookahead] === '\r')
      ) {
        lookahead++;
      }

      const isKey = closed && text[lookahead] === ':';
      rawTokens.push({
        type: closed ? (isKey ? 'key' : 'string') : 'invalid',
        value: strVal,
      });
      continue;
    }

    // Numbers (linear O(n) character scan)
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const numEnd = scanJsonNumberEnd(text, i);
      if (numEnd > i) {
        rawTokens.push({ type: 'number', value: text.slice(i, numEnd) });
        i = numEnd;
        continue;
      }
    }

    // Braces & Brackets
    if (ch === '{' || ch === '}' || ch === '[' || ch === ']') {
      rawTokens.push({ type: 'brace', value: ch });
      i++;
      continue;
    }

    // Punctuation
    if (ch === ':' || ch === ',') {
      rawTokens.push({ type: 'punctuation', value: ch });
      i++;
      continue;
    }

    // Keywords: true, false, null
    if (text.startsWith('true', i) && !isAlphaNum(text[i + 4])) {
      rawTokens.push({ type: 'boolean', value: 'true' });
      i += 4;
      continue;
    }
    if (text.startsWith('false', i) && !isAlphaNum(text[i + 5])) {
      rawTokens.push({ type: 'boolean', value: 'false' });
      i += 5;
      continue;
    }
    if (text.startsWith('null', i) && !isAlphaNum(text[i + 4])) {
      rawTokens.push({ type: 'null', value: 'null' });
      i += 4;
      continue;
    }

    // Any unrecognized character sequence
    const start = i;
    while (i < len && !' \t\r\n"{}[]:,'.includes(text[i])) {
      i++;
    }
    if (i === start) {
      i++;
    }
    rawTokens.push({ type: 'invalid', value: text.slice(start, i) });
  }

  // Group raw tokens into lines
  const lines: JsonToken[][] = [[]];
  for (const token of rawTokens) {
    if (token.type === 'whitespace' && token.value === '\n') {
      lines.push([]);
    } else {
      lines[lines.length - 1].push(token);
    }
  }

  return lines;
}

function isAlphaNum(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[a-zA-Z0-9_$]/.test(ch);
}

function computePositionFromOffset(text: string, offset: number): { line: number; column: number } {
  const safeOffset = Math.max(0, Math.min(offset, text.length));
  const slice = text.slice(0, safeOffset);
  const lines = slice.split('\n');
  return {
    line: lines.length,
    column: lines[lines.length - 1].length + 1,
  };
}

/**
 * Iterative stats collector (no recursion, safe against stack overflow).
 */
function collectStats(root: unknown): { keys: number; values: number; maxDepth: number } {
  let keys = 0;
  let values = 0;
  let maxDepth = 0;
  const stack: Array<{ val: unknown; depth: number }> = [{ val: root, depth: 0 }];

  while (stack.length > 0) {
    const { val, depth } = stack.pop()!;
    values++;
    if (depth > maxDepth) maxDepth = depth;

    if (Array.isArray(val)) {
      for (let i = val.length - 1; i >= 0; i--) {
        stack.push({ val: val[i], depth: depth + 1 });
      }
    } else if (val !== null && typeof val === 'object') {
      const entries = Object.entries(val as Record<string, unknown>);
      keys += entries.length;
      for (let i = entries.length - 1; i >= 0; i--) {
        stack.push({ val: entries[i][1], depth: depth + 1 });
      }
    }
  }

  return { keys, values, maxDepth };
}

export function parseJsonWithLocation(text: string): JsonParseResult {
  const linesCount = text === '' ? 0 : text.split('\n').length;
  const bytes = new TextEncoder().encode(text).length;

  if (!text.trim()) {
    return {
      valid: false,
      error: {
        message: '內容為空，請輸入、貼上或上傳 JSON 文件。',
        line: 1,
        column: 1,
      },
      stats: { lines: linesCount, bytes, keys: 0, values: 0, maxDepth: 0 },
      removedPrototypeKeys: [],
      scriptFindings: [],
    };
  }

  // Pre-flight structural & buffer overflow check BEFORE JSON.parse()
  const safety = inspectJsonSafety(text);
  if (!safety.ok) {
    return {
      valid: false,
      error: {
        message: safety.reason,
        line: safety.line,
        column: safety.column,
      },
      stats: { lines: linesCount, bytes, keys: 0, values: 0, maxDepth: 0 },
      removedPrototypeKeys: [],
      scriptFindings: [],
    };
  }

  try {
    const rawValue = JSON.parse(text);
    const { cleaned, removedKeys } = stripDangerousKeys(rawValue);
    const scriptFindings = scanJsonForScriptPayloads(cleaned);
    const treeStats = collectStats(cleaned);
    return {
      valid: true,
      value: cleaned,
      stats: {
        lines: linesCount,
        bytes,
        keys: treeStats.keys,
        values: treeStats.values,
        maxDepth: treeStats.maxDepth,
      },
      removedPrototypeKeys: removedKeys,
      scriptFindings,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '無效的 JSON 格式';
    let line = 1;
    let column = 1;

    // Match "line X column Y" (modern V8/Firefox/Safari)
    const lineColMatch = rawMsg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    // Match "at position N" (older V8)
    const posMatch = rawMsg.match(/position\s+(\d+)/i);

    if (lineColMatch) {
      line = Math.max(1, parseInt(lineColMatch[1], 10));
      column = Math.max(1, parseInt(lineColMatch[2], 10));
    } else if (posMatch) {
      const offset = parseInt(posMatch[1], 10);
      const pos = computePositionFromOffset(text, offset);
      line = pos.line;
      column = pos.column;
    } else {
      const splitLines = text.split('\n');
      line = splitLines.length;
      column = (splitLines[splitLines.length - 1]?.length ?? 0) + 1;
    }

    return {
      valid: false,
      error: {
        message: translateJsonErrorMessage(rawMsg),
        line,
        column,
      },
      stats: { lines: linesCount, bytes, keys: 0, values: 0, maxDepth: 0 },
      removedPrototypeKeys: [],
      scriptFindings: [],
    };
  }
}

function translateJsonErrorMessage(msg: string): string {
  if (/Unexpected end of JSON input|Unterminated/i.test(msg)) {
    return 'JSON 結構未正確閉合（可能缺少引號、大括號 } 或中括號 ]）。';
  }
  if (/Expected property name|Expected double-quoted property name/i.test(msg)) {
    return '物件屬性名稱（Key）必須使用雙引號包裹，或存在多餘的逗號。';
  }
  if (/Expected ',' or '}'/i.test(msg)) {
    return '物件屬性之間缺少逗號「,」，或缺少結束大括號「}」。';
  }
  if (/Expected ',' or ']'/i.test(msg)) {
    return '陣列元素之間缺少逗號「,」，或缺少結束中括號「]」。';
  }
  if (/Unexpected token/i.test(msg)) {
    return `語法錯誤：出現非預期的字元（${msg}）`;
  }
  return msg;
}

export function getIndentString(indent: IndentOption): string | number {
  if (indent === 'tab') return '\t';
  return indent === '4' ? 4 : 2;
}

export function formatJsonText(text: string, indent: IndentOption): string {
  const safety = inspectJsonSafety(text);
  if (!safety.ok) {
    throw new Error(safety.reason);
  }
  const { cleaned } = stripDangerousKeys(JSON.parse(text));
  return JSON.stringify(cleaned, null, getIndentString(indent));
}

export function minifyJsonText(text: string): string {
  const safety = inspectJsonSafety(text);
  if (!safety.ok) {
    throw new Error(safety.reason);
  }
  const { cleaned } = stripDangerousKeys(JSON.parse(text));
  return JSON.stringify(cleaned);
}

export function sortJsonValue(value: unknown, depth = 0): unknown {
  if (depth > SECURITY_LIMITS.MAX_NESTING_DEPTH) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sortJsonValue(item, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
      if (!isForbiddenObjectKey(key)) {
        safeAssignProp(sorted, key, sortJsonValue(record[key], depth + 1));
      }
    }
    return sorted;
  }
  return value;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatJsonPath(path: JsonPath): string {
  if (path.length === 0) return '$';
  return path.reduce<string>((acc, seg) => {
    if (typeof seg === 'number') {
      return `${acc}[${seg}]`;
    }
    if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(seg)) {
      return `${acc}.${seg}`;
    }
    return `${acc}["${seg.replace(/"/g, '\\"')}"]`;
  }, '$');
}

export function updateValueAtPath(root: unknown, path: JsonPath, newValue: unknown): unknown {
  if (path.length === 0) return newValue;
  const [head, ...rest] = path;
  if (Array.isArray(root) && typeof head === 'number') {
    const copy = [...root];
    copy[head] = updateValueAtPath(copy[head], rest, newValue);
    return copy;
  }
  if (root !== null && typeof root === 'object' && typeof head === 'string' && !isForbiddenObjectKey(head)) {
    const obj = root as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (!isForbiddenObjectKey(k)) {
        safeAssignProp(copy, k, k === head ? updateValueAtPath(v, rest, newValue) : v);
      }
    }
    return copy;
  }
  return root;
}

export function renameKeyAtPath(root: unknown, path: JsonPath, newKey: string): unknown {
  if (path.length === 0 || isForbiddenObjectKey(newKey)) return root;
  const [head, ...rest] = path;
  if (rest.length === 0) {
    if (root !== null && typeof root === 'object' && !Array.isArray(root) && typeof head === 'string') {
      const obj = root as Record<string, unknown>;
      if (head === newKey || Object.prototype.hasOwnProperty.call(obj, newKey)) {
        return root;
      }
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === head) {
          safeAssignProp(next, newKey, v);
        } else if (!isForbiddenObjectKey(k)) {
          safeAssignProp(next, k, v);
        }
      }
      return next;
    }
    return root;
  }

  if (Array.isArray(root) && typeof head === 'number') {
    const copy = [...root];
    copy[head] = renameKeyAtPath(copy[head], rest, newKey);
    return copy;
  }
  if (root !== null && typeof root === 'object' && typeof head === 'string' && !isForbiddenObjectKey(head)) {
    const obj = root as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (!isForbiddenObjectKey(k)) {
        safeAssignProp(copy, k, k === head ? renameKeyAtPath(v, rest, newKey) : v);
      }
    }
    return copy;
  }
  return root;
}

export function deleteAtPath(root: unknown, path: JsonPath): unknown {
  if (path.length === 0) return root;
  const [head, ...rest] = path;
  if (rest.length === 0) {
    if (Array.isArray(root) && typeof head === 'number') {
      return root.filter((_, idx) => idx !== head);
    }
    if (root !== null && typeof root === 'object' && typeof head === 'string') {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(root as Record<string, unknown>)) {
        if (k !== head && !isForbiddenObjectKey(k)) {
          safeAssignProp(copy, k, v);
        }
      }
      return copy;
    }
    return root;
  }

  if (Array.isArray(root) && typeof head === 'number') {
    const copy = [...root];
    copy[head] = deleteAtPath(copy[head], rest);
    return copy;
  }
  if (root !== null && typeof root === 'object' && typeof head === 'string' && !isForbiddenObjectKey(head)) {
    const obj = root as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (!isForbiddenObjectKey(k)) {
        safeAssignProp(copy, k, k === head ? deleteAtPath(v, rest) : v);
      }
    }
    return copy;
  }
  return root;
}

export function addChildAtPath(
  root: unknown,
  path: JsonPath,
  key: string | null,
  value: unknown
): unknown {
  if (key !== null && isForbiddenObjectKey(key)) return root;

  if (path.length === 0) {
    if (Array.isArray(root)) {
      return [...root, value];
    }
    if (root !== null && typeof root === 'object' && key !== null) {
      const obj = root as Record<string, unknown>;
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (!isForbiddenObjectKey(k)) {
          safeAssignProp(copy, k, v);
        }
      }
      safeAssignProp(copy, key, value);
      return copy;
    }
    return root;
  }

  const [head, ...rest] = path;
  if (Array.isArray(root) && typeof head === 'number') {
    const copy = [...root];
    copy[head] = addChildAtPath(copy[head], rest, key, value);
    return copy;
  }
  if (root !== null && typeof root === 'object' && typeof head === 'string' && !isForbiddenObjectKey(head)) {
    const obj = root as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (!isForbiddenObjectKey(k)) {
        safeAssignProp(copy, k, k === head ? addChildAtPath(v, rest, key, value) : v);
      }
    }
    return copy;
  }
  return root;
}

export function parseRawInputValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (trimmed !== '' && !Number.isNaN(Number(trimmed))) {
    return Number(trimmed);
  }
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    try {
      const safety = inspectJsonSafety(trimmed);
      if (!safety.ok) return raw;
      const { cleaned } = stripDangerousKeys(JSON.parse(trimmed));
      return cleaned;
    } catch {
      return raw;
    }
  }
  return raw;
}

export interface JsonPreset {
  id: string;
  label: string;
  filename: string;
  data: unknown;
}

export const JSON_PRESETS: JsonPreset[] = [
  {
    id: 'order',
    label: '電商訂單範例',
    filename: 'order-response.json',
    data: {
      orderId: 'ORD-2026-88412',
      status: 'confirmed',
      currency: 'TWD',
      totalAmount: 4280,
      isPaid: true,
      discountCode: null,
      customer: {
        id: 'usr_9021',
        name: '林柏翰',
        email: 'bohan.lin@example.com',
        tier: 'gold',
        verified: true,
      },
      items: [
        {
          sku: 'KB-MECH-75',
          title: '無線機械式鍵盤 75%',
          quantity: 1,
          unitPrice: 3290,
          options: { switch: '茶軸', layout: '繁體中文注音' },
        },
        {
          sku: 'PAD-DESK-XL',
          title: '羊毛氈大型桌墊',
          quantity: 1,
          unitPrice: 990,
          options: { color: '深岩灰' },
        },
      ],
      shipping: {
        method: 'express',
        estimatedDays: 2,
        trackingAvailable: true,
      },
      tags: ['優先配送', '電子發票'],
    },
  },
  {
    id: 'config',
    label: '系統設定檔',
    filename: 'app-config.json',
    data: {
      serviceName: 'catalog-gateway',
      version: '2.4.0',
      environment: 'production',
      port: 8080,
      enableCache: true,
      maintenanceNote: null,
      rateLimit: {
        windowMs: 60000,
        maxRequests: 1200,
        skipHealthCheck: true,
      },
      corsOrigins: [
        'https://studio.example.com',
        'https://admin.example.com',
      ],
      database: {
        host: 'db-primary.internal',
        poolSize: 24,
        sslMode: 'require',
        readReplicas: ['db-replica-01.internal', 'db-replica-02.internal'],
      },
    },
  },
  {
    id: 'users',
    label: '團隊成員清單',
    filename: 'team-members.json',
    data: [
      {
        id: 101,
        name: '陳怡君',
        role: '產品設計總監',
        active: true,
        projects: 6,
        skills: ['Design System', 'Figma', 'Accessibility'],
      },
      {
        id: 102,
        name: '張家豪',
        role: '資深前端工程師',
        active: true,
        projects: 4,
        skills: ['TypeScript', 'React', 'WebGL'],
      },
      {
        id: 103,
        name: '黃雅婷',
        role: '資料分析師',
        active: false,
        projects: 2,
        skills: ['SQL', 'Python', 'Looker'],
      },
    ],
  },
];
