// /src/components/help/HelpMarkdown.tsx
// Renderizador Markdown seguro em React puro (sem dangerouslySetInnerHTML).
// Suporta títulos, listas ordenadas/não ordenadas, **negrito** e `código inline`.
'use client';

import React from 'react';

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${tokenIdx++}`} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${tokenIdx++}`}
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11.5px] text-foreground border border-border/60"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function HelpMarkdown({ content }: { content: string }) {
  const lines = (content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Títulos (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      blocks.push(
        <h4
          key={`h-${i}`}
          className={
            level === 1
              ? 'font-headline text-[14px] font-semibold text-foreground mt-3 first:mt-0 mb-1'
              : 'font-headline text-[13px] font-semibold text-foreground mt-2.5 first:mt-0 mb-1'
          }
        >
          {renderInline(headingText, `hi-${i}`)}
        </h4>
      );
      i += 1;
      continue;
    }

    // Lista não ordenada (- , * , • )
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: React.ReactNode[] = [];
      const startIdx = i;
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^[-*•]\s+/, '');
        items.push(
          <li key={`ul-${i}`} className="leading-relaxed">
            {renderInline(itemText, `uli-${i}`)}
          </li>
        );
        i += 1;
      }
      blocks.push(
        <ul key={`ulb-${startIdx}`} className="list-disc pl-4 space-y-1 my-1.5">
          {items}
        </ul>
      );
      continue;
    }

    // Lista ordenada (1. , 2. )
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: React.ReactNode[] = [];
      const startIdx = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^\d+\.\s+/, '');
        items.push(
          <li key={`ol-${i}`} className="leading-relaxed">
            {renderInline(itemText, `oli-${i}`)}
          </li>
        );
        i += 1;
      }
      blocks.push(
        <ol key={`olb-${startIdx}`} className="list-decimal pl-4 space-y-1 my-1.5 tabular-nums">
          {items}
        </ol>
      );
      continue;
    }

    // Parágrafo contínuo
    const paragraphLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paragraphLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${startIdx}`} className="leading-relaxed my-1.5 first:mt-0 last:mb-0">
        {renderInline(paragraphLines.join(' '), `pi-${startIdx}`)}
      </p>
    );
  }

  return <div className="text-[13px] text-foreground/90 break-words">{blocks}</div>;
}
