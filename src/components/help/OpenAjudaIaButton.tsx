// /src/components/help/OpenAjudaIaButton.tsx
'use client';

import React from 'react';
import { Mic, Sparkles } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { openAjudaIa, type OpenAjudaIaOptions } from '@/lib/ajudaIaEvents';

interface OpenAjudaIaButtonProps extends Omit<ButtonProps, 'onClick'> {
  options?: OpenAjudaIaOptions;
  icon?: 'sparkles' | 'mic' | 'none';
  children: React.ReactNode;
}

export function OpenAjudaIaButton({
  options,
  icon = 'sparkles',
  children,
  ...buttonProps
}: OpenAjudaIaButtonProps) {
  return (
    <Button
      type="button"
      {...buttonProps}
      onClick={() => openAjudaIa(options)}
    >
      {icon === 'sparkles' && <Sparkles className="h-4 w-4" />}
      {icon === 'mic' && <Mic className="h-4 w-4" />}
      {children}
    </Button>
  );
}
