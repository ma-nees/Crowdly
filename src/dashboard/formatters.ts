export function stripAnsi(text: string): string {
  let result = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\x1b' && text[i + 1] === '[') {
      const end = text.indexOf('m', i + 2);
      if (end !== -1) {
        i = end + 1;
        continue;
      }
    }
    result += text[i] ?? '';
    i += 1;
  }
  return result;
}

export function truncateAnsi(text: string, maxLength: number): string {
  if (maxLength <= 0) {
    return '';
  }
  if (stripAnsi(text).length <= maxLength) {
    return text;
  }

  const limit = maxLength <= 3 ? maxLength : maxLength - 3;
  let visible = 0;
  let result = '';
  let hasAnsi = false;
  let i = 0;

  while (i < text.length && visible < limit) {
    if (text[i] === '\x1b' && text[i + 1] === '[') {
      const end = text.indexOf('m', i + 2);
      if (end !== -1) {
        result += text.slice(i, end + 1);
        hasAnsi = true;
        i = end + 1;
        continue;
      }
    }
    result += text[i] ?? '';
    visible += 1;
    i += 1;
  }

  const suffix = maxLength <= 3 ? '' : '...';
  return hasAnsi ? `${result}${suffix}\x1b[0m` : `${result}${suffix}`;
}

export function truncateText(text: string, maxLength: number): string {
  if (maxLength <= 0) {
    return '';
  }
  if (text.length <= maxLength) {
    return text;
  }
  if (maxLength <= 3) {
    return text.slice(0, maxLength);
  }
  return `${text.slice(0, maxLength - 3)}...`;
}

export function safeNumber(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function formatDuration(ms: number): string {
  const safeMs = Math.max(0, safeNumber(ms));
  const totalSeconds = Math.floor(safeMs / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatNumber(value: number): string {
  return Math.round(safeNumber(value)).toLocaleString('en-US');
}

export function formatRps(rps: number): string {
  return safeNumber(rps).toFixed(1);
}

export function formatLatency(ms: number): string {
  return `${Math.round(safeNumber(ms))}ms`;
}

const SPARKLINE_BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'] as const;

export function formatSparkline(values: readonly number[], maxPoints = 20): string {
  if (values.length === 0) {
    return '';
  }
  const slice = values.slice(-Math.max(1, maxPoints));
  let maxVal = 0;
  for (const v of slice) {
    if (Number.isFinite(v) && v > maxVal) maxVal = v;
  }
  if (maxVal <= 0) {
    return SPARKLINE_BLOCKS[0].repeat(slice.length);
  }
  return slice
    .map((v) => {
      const ratio = Math.min(1, Math.max(0, safeNumber(v) / maxVal));
      const idx = Math.min(
        SPARKLINE_BLOCKS.length - 1,
        Math.floor(ratio * (SPARKLINE_BLOCKS.length - 1)),
      );
      return SPARKLINE_BLOCKS[idx] ?? SPARKLINE_BLOCKS[0];
    })
    .join('');
}

export function formatPercent(part: number, total: number): string {
  const safeTotal = safeNumber(total);
  if (safeTotal <= 0) {
    return '0%';
  }
  const pct = (safeNumber(part) / safeTotal) * 100;
  return `${pct.toFixed(1)}%`;
}

export function formatProgressBar(progress: number, width = 30): string {
  const clamped = Math.min(1, Math.max(0, safeNumber(progress)));
  const safeWidth = Math.max(10, width);
  const filled = Math.round(clamped * safeWidth);
  const empty = safeWidth - filled;
  const pct = Math.round(clamped * 100);
  return `[${'='.repeat(filled)}${'-'.repeat(empty)}] ${pct}%`;
}

export interface StatusBuckets {
  s2xx: number;
  s3xx: number;
  s4xx: number;
  s5xx: number;
}

export function computeStatusBuckets(statusDistribution: Record<number, number>): StatusBuckets {
  const buckets: StatusBuckets = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 };
  for (const [codeStr, count] of Object.entries(statusDistribution)) {
    const code = Number(codeStr);
    if (code >= 200 && code < 300) {
      buckets.s2xx += count;
    } else if (code >= 300 && code < 400) {
      buckets.s3xx += count;
    } else if (code >= 400 && code < 500) {
      buckets.s4xx += count;
    } else if (code >= 500 && code < 600) {
      buckets.s5xx += count;
    }
  }
  return buckets;
}
