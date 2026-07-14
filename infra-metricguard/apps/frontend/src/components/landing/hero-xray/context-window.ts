export interface ContextWindowLine {
  lineNumber: number;
  text: string;
}

export interface ContextWindow {
  lines: ContextWindowLine[];
  hasLeadingEllipsis: boolean;
  hasTrailingEllipsis: boolean;
}

export function getContextWindow(
  code: string,
  highlightLine: number,
  radius = 2,
): ContextWindow {
  const lines = code.split('\n');
  if (
    !Number.isInteger(highlightLine) ||
    highlightLine < 1 ||
    highlightLine > lines.length
  ) {
    throw new RangeError('highlightLine must be an integer within the code line range');
  }
  if (!Number.isInteger(radius) || radius < 0) {
    throw new RangeError('radius must be a non-negative integer');
  }

  const firstLine = Math.max(1, highlightLine - radius);
  const lastLine = Math.min(lines.length, highlightLine + radius);

  return {
    lines: lines.slice(firstLine - 1, lastLine).map((text, index) => ({
      lineNumber: firstLine + index,
      text,
    })),
    hasLeadingEllipsis: firstLine > 1,
    hasTrailingEllipsis: lastLine < lines.length,
  };
}
