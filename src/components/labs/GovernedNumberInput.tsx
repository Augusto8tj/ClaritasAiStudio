// /src/components/labs/GovernedNumberInput.tsx
// Campo numérico governado: mantém rascunho local durante digitação e só confirma
// (criando ou reutilizando versão de governança) ao sair do campo (onBlur) ou pressionar Enter.
'use client';

import React, { useEffect, useRef, useState } from 'react';

export interface GovernedNumberInputProps {
  value: number;
  onCommit: (nextValue: number) => void;
  parse: (raw: string) => number;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  ariaLabel?: string;
}

export function GovernedNumberInput({
  value,
  onCommit,
  parse,
  min,
  max,
  step,
  className,
  ariaLabel,
}: GovernedNumberInputProps) {
  const [draft, setDraft] = useState<string>(String(value));
  const lastCommittedRef = useRef<number>(value);

  useEffect(() => {
    setDraft(String(value));
    lastCommittedRef.current = value;
  }, [value]);

  const commitDraft = () => {
    const parsed = parse(draft);
    const normalized = Number.isFinite(parsed) ? parsed : value;
    setDraft(String(normalized));
    if (normalized !== lastCommittedRef.current && normalized !== value) {
      lastCommittedRef.current = normalized;
      onCommit(normalized);
    }
  };

  return (
    <input
      type="number"
      aria-label={ariaLabel}
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commitDraft}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(String(value));
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
}
