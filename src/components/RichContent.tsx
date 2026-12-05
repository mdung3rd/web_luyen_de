import React from 'react';
import katex from 'katex';

type RichContentProps = {
  text: string;
  className?: string;
};

function renderMath(expression: string, displayMode: boolean): React.ReactNode {
  try {
    const html = katex.renderToString(expression, {
      throwOnError: false,
      displayMode,
      strict: 'ignore',
    });

    if (displayMode) {
      return (
        <div
          className="my-2.5 overflow-x-auto"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }

    return (
      <span
        className="inline-block align-baseline"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  } catch {
    return expression;
  }
}

function findInlineMathEnd(text: string, start: number): number {
  if (text[start] !== '$' || text[start + 1] === '$') return -1;

  const first = text[start + 1];
  if (!first || /\s/.test(first)) return -1;

  for (let i = start + 2; i < text.length; i += 1) {
    if (text[i] === '\n') return -1;
    if (text[i] !== '$' || text[i - 1] === '\\') continue;
    if (i > start + 1 && !/\s/.test(text[i - 1])) return i;
  }

  return -1;
}

function renderInline(text: string, keyPrefix = 'inline'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let plain = '';
  let index = 0;
  let key = 0;

  const flush = () => {
    if (plain) {
      nodes.push(plain);
      plain = '';
    }
  };

  while (index < text.length) {
    if (text[index] === '`') {
      const end = text.indexOf('`', index + 1);
      if (end !== -1 && !text.slice(index + 1, end).includes('\n')) {
        flush();
        nodes.push(
          <code
            key={`${keyPrefix}-${key++}`}
            className="rounded border border-[var(--border-subtle)] bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[0.88em]"
          >
            {text.slice(index + 1, end)}
          </code>,
        );
        index = end + 1;
        continue;
      }
    }

    if (text[index] === '$' && text[index + 1] !== '$') {
      const end = findInlineMathEnd(text, index);
      if (end !== -1) {
        flush();
        nodes.push(
          <React.Fragment key={`${keyPrefix}-${key++}`}>
            {renderMath(text.slice(index + 1, end), false)}
          </React.Fragment>,
        );
        index = end + 1;
        continue;
      }
    }

    const marker = text.startsWith('**', index)
      ? '**'
      : text[index] === '*'
        ? '*'
        : null;

    if (marker) {
      const end = text.indexOf(marker, index + marker.length);
      if (end !== -1 && end > index + marker.length) {
        flush();
        const content = renderInline(
          text.slice(index + marker.length, end),
          `${keyPrefix}-${key}`,
        );
        nodes.push(
          marker === '**' ? (
            <strong key={`${keyPrefix}-${key++}`}>{content}</strong>
          ) : (
            <em key={`${keyPrefix}-${key++}`}>{content}</em>
          ),
        );
        index = end + marker.length;
        continue;
      }
    }

    plain += text[index];
    index += 1;
  }

  flush();
  return nodes;
}

export default function RichContent({
  text,
  className,
}: RichContentProps): React.ReactElement {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let paragraph: string[] = [];
  let index = 0;
  let key = 0;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(
        <div key={`paragraph-${key++}`} className="whitespace-pre-wrap">
          {renderInline(paragraph.join('\n'), `paragraph-${key}`)}
        </div>,
      );
      paragraph = [];
    }
  };

  while (index < lines.length) {
    const line = lines[index];
    const fence = line.match(/^\s*```([^\s`]*)\s*$/);

    if (fence) {
      flushParagraph();
      const codeLines: string[] = [];
      index += 1;

      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }

      if (index < lines.length) index += 1;
      blocks.push(
        <pre
          key={`code-${key++}`}
          className="my-2.5 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-muted)] p-3 font-mono text-[13px] leading-relaxed"
        >
          <code className={fence[1] ? `language-${fence[1]}` : undefined}>
            {codeLines.join('\n')}
          </code>
        </pre>,
      );
      continue;
    }

    if (/^\s*\$\$\s*$/.test(line)) {
      flushParagraph();
      const mathLines: string[] = [];
      index += 1;

      while (index < lines.length && !/^\s*\$\$\s*$/.test(lines[index])) {
        mathLines.push(lines[index]);
        index += 1;
      }

      if (index < lines.length) {
        index += 1;
        blocks.push(
          <React.Fragment key={`math-${key++}`}>
            {renderMath(mathLines.join('\n'), true)}
          </React.Fragment>,
        );
        continue;
      }

      paragraph.push(line, ...mathLines);
      continue;
    }

    const singleLineBlockMath = line.match(/^\s*\$\$(.+?)\$\$\s*$/);
    if (singleLineBlockMath) {
      flushParagraph();
      blocks.push(
        <React.Fragment key={`math-${key++}`}>
          {renderMath(singleLineBlockMath[1], true)}
        </React.Fragment>,
      );
      index += 1;
      continue;
    }

    paragraph.push(line);
    index += 1;
  }

  flushParagraph();

  return (
    <div className={className}>
      {blocks.map((block, blockIndex) => (
        <React.Fragment key={`block-${blockIndex}`}>{block}</React.Fragment>
      ))}
    </div>
  );
}
