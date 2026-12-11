export const EXPLORER_CONFIG = {
  API_BASE: 'https://api.github.com',
  API_VERSION: '2022-11-28',
  REPOS_PER_FETCH: 100,
  PAGE_SIZE_DEFAULT: 12,
  MAX_HIGHLIGHT_LINES: 2500,
} as const;

export const LANGUAGE_COLORS: Record<string, string> = {
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Python: '#3572A5',
  HTML: '#e34c26',
  CSS: '#563d7c',
  SCSS: '#c6538c',
  Java: '#b07219',
  'C#': '#178600',
  'C++': '#f34b7d',
  C: '#555555',
  Go: '#00ADD8',
  Rust: '#dea584',
  PHP: '#4F5D95',
  Ruby: '#701516',
  Swift: '#F05138',
  Kotlin: '#A97BFF',
  Dart: '#00B4AB',
  Shell: '#89e051',
  Vue: '#41b883',
  Svelte: '#ff3e00',
  SQL: '#e38c00',
  Jupyter: '#DA5B0B',
  Other: '#64748b',
};

export function getLanguageColor(lang?: string | null): string {
  if (!lang) return LANGUAGE_COLORS.Other;
  return LANGUAGE_COLORS[lang] || LANGUAGE_COLORS.Other;
}

export function formatExplorerBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatExplorerNumber(num: number | null | undefined): string {
  const n = Number(num);
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('id-ID').format(n);
}

export function timeAgo(dateInput?: string | Date | null): string {
  if (!dateInput) return '-';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '-';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'baru saja';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} menit lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} hari lalu`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} bulan lalu`;
  const years = Math.floor(months / 12);
  return `${years} tahun lalu`;
}

export function formatExplorerDate(dateInput?: string | Date | null): string {
  if (!dateInput) return '-';
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function decodeBase64Utf8(base64Str: string): string {
  if (!base64Str) return '';
  const cleaned = base64Str.replace(/\s/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export async function copyToClipboard(text?: string | null): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function getFileExtension(filename = ''): string {
  const parts = filename.toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() || '' : '';
}

export function isImageFile(filename = ''): boolean {
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp'].includes(
    getFileExtension(filename)
  );
}

export function isMarkdownFile(filename = ''): boolean {
  return ['md', 'markdown', 'mdx'].includes(getFileExtension(filename));
}

export function maskTokenPreview(token: string): string {
  if (!token) return '••••••••';
  if (token.length <= 8) return '••••••••';
  return `${token.slice(0, 4)}••••••••••••${token.slice(-4)}`;
}

/* ==========================================================================
   Safe React Tokenizers (No innerHTML / dangerouslySetInnerHTML)
   ========================================================================== */

export type SyntaxTokenKind = 'plain' | 'kw' | 'str' | 'num' | 'com' | 'tag';

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  text: string;
}

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while',
  'switch', 'case', 'break', 'continue', 'import', 'export', 'from', 'default',
  'class', 'extends', 'new', 'try', 'catch', 'finally', 'throw', 'async', 'await',
  'true', 'false', 'null', 'undefined', 'def', 'elif', 'pass', 'lambda', 'with',
  'as', 'in', 'not', 'and', 'or', 'public', 'private', 'static', 'void', 'int',
  'string', 'boolean', 'interface', 'type', 'enum', 'struct', 'impl', 'fn', 'pub',
  'fun', 'val', 'package', 'override', 'suspend', 'object', 'sealed', 'data',
]);

const SLASH_COMMENT_EXTS = new Set([
  'js', 'ts', 'jsx', 'tsx', 'java', 'kt', 'kts', 'c', 'cpp', 'cs', 'go', 'rs', 'css', 'scss', 'php', 'swift',
]);

const HASH_COMMENT_EXTS = new Set(['py', 'sh', 'bash', 'yml', 'yaml', 'rb', 'toml']);
const TAG_EXTS = new Set(['html', 'htm', 'xml', 'svg', 'vue']);

function tokenizeSegment(segment: string, ext: string): SyntaxToken[] {
  if (!segment) return [];
  const tokens: SyntaxToken[] = [];
  const isTagLang = TAG_EXTS.has(ext);

  const regex = isTagLang
    ? /("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`[^`]*`|<\/?[a-zA-Z0-9-]+|\b\d+(?:\.\d+)?\b)/g
    : /("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`[^`]*`|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_][a-zA-Z0-9_]*\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(segment)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: segment.slice(lastIndex, match.index) });
    }
    const val = match[0];
    if (val.startsWith('"') || val.startsWith("'") || val.startsWith('`')) {
      tokens.push({ kind: 'str', text: val });
    } else if (isTagLang && val.startsWith('<')) {
      const prefix = val.startsWith('</') ? '</' : '<';
      tokens.push({ kind: 'plain', text: prefix });
      tokens.push({ kind: 'tag', text: val.slice(prefix.length) });
    } else if (/^\d/.test(val)) {
      tokens.push({ kind: 'num', text: val });
    } else if (!isTagLang && KEYWORDS.has(val)) {
      tokens.push({ kind: 'kw', text: val });
    } else {
      tokens.push({ kind: 'plain', text: val });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < segment.length) {
    tokens.push({ kind: 'plain', text: segment.slice(lastIndex) });
  }
  return tokens;
}

export function tokenizeCodeLine(rawLine: string, ext: string): SyntaxToken[] {
  if (!rawLine) return [{ kind: 'plain', text: ' ' }];

  if (SLASH_COMMENT_EXTS.has(ext)) {
    const slashIdx = rawLine.indexOf('//');
    if (slashIdx !== -1 && !rawLine.slice(0, slashIdx).includes('http:')) {
      const head = rawLine.slice(0, slashIdx);
      const tail = rawLine.slice(slashIdx);
      return [
        ...tokenizeSegment(head, ext),
        { kind: 'com', text: tail },
      ];
    }
  }

  if (HASH_COMMENT_EXTS.has(ext)) {
    const hashIdx = rawLine.indexOf('#');
    if (hashIdx !== -1) {
      const head = rawLine.slice(0, hashIdx);
      const tail = rawLine.slice(hashIdx);
      return [
        ...tokenizeSegment(head, ext),
        { kind: 'com', text: tail },
      ];
    }
  }

  const res = tokenizeSegment(rawLine, ext);
  return res.length > 0 ? res : [{ kind: 'plain', text: ' ' }];
}

export type MarkdownInlinePart =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'link'; text: string; href: string };

export type MarkdownBlock =
  | { type: 'h1' | 'h2' | 'h3' | 'p'; parts: MarkdownInlinePart[] }
  | { type: 'ul'; items: MarkdownInlinePart[][] }
  | { type: 'code'; content: string };

export function parseInlineMarkdown(text: string): MarkdownInlinePart[] {
  const parts: MarkdownInlinePart[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push({ type: 'code', text: token.slice(1, -1) });
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push({ type: 'bold', text: token.slice(2, -2) });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push({ type: 'italic', text: token.slice(1, -1) });
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (linkMatch) {
        parts.push({ type: 'link', text: linkMatch[1], href: linkMatch[2] });
      } else {
        parts.push({ type: 'text', text: token });
      }
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return parts.length > 0 ? parts : [{ type: 'text', text }];
}

export function parseMarkdownBlocks(mdText: string): MarkdownBlock[] {
  if (!mdText) return [];
  const lines = mdText.split('\n');
  const blocks: MarkdownBlock[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];
  let listItems: MarkdownInlinePart[][] = [];

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: 'ul', items: listItems });
      listItems = [];
    }
  };

  for (const rawLine of lines) {
    if (rawLine.trim().startsWith('```')) {
      flushList();
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLines = [];
      } else {
        inCodeBlock = false;
        blocks.push({ type: 'code', content: codeLines.join('\n') });
        codeLines = [];
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(rawLine);
      continue;
    }

    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    if (line.startsWith('### ')) {
      flushList();
      blocks.push({ type: 'h3', parts: parseInlineMarkdown(line.slice(4)) });
    } else if (line.startsWith('## ')) {
      flushList();
      blocks.push({ type: 'h2', parts: parseInlineMarkdown(line.slice(3)) });
    } else if (line.startsWith('# ')) {
      flushList();
      blocks.push({ type: 'h1', parts: parseInlineMarkdown(line.slice(2)) });
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(parseInlineMarkdown(line.slice(2)));
    } else {
      flushList();
      blocks.push({ type: 'p', parts: parseInlineMarkdown(line) });
    }
  }

  flushList();
  if (inCodeBlock && codeLines.length > 0) {
    blocks.push({ type: 'code', content: codeLines.join('\n') });
  }
  return blocks;
}
