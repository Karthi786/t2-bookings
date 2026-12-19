'use client';

import React from 'react';

export function BrandLogo({
  size = 'sm',
  showWordmark = false,
  dark = false,
}: {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  dark?: boolean;
}) {
  const dim =
    size === 'xs'
      ? 'h-7 w-7'
      : size === 'sm'
        ? 'h-9 w-9'
        : size === 'md'
          ? 'h-12 w-12'
          : 'h-20 w-20';

  return (
    <span className="inline-flex items-center gap-2.5 shrink-0">
      <span
        className={`${dim} rounded-md bg-white overflow-hidden inline-flex items-center justify-center border border-neutral-200/80 shrink-0`}
      >
        <img
          src="/t2-logo.png"
          alt="T2 Adventures"
          className="h-full w-full object-contain p-0.5"
        />
      </span>
      {showWordmark ? (
        <span
          className={`font-bold tracking-tight whitespace-nowrap ${
            size === 'lg' ? 'text-2xl' : 'text-lg'
          } ${dark ? 'text-white' : 'text-neutral-900'}`}
        >
          T2 Adventures
        </span>
      ) : null}
    </span>
  );
}
