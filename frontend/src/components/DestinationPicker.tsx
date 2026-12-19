'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Check, X } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { DESTINATIONS } from '@/lib/types';

const FALLBACK_DESTINATIONS = DESTINATIONS.filter((d) => d !== 'Other');

export function useDestinations() {
  const [destinations, setDestinations] = useState<string[]>(FALLBACK_DESTINATIONS);

  useEffect(() => {
    let mounted = true;
    apiRequest<{ destinations: string[] }>('/api/packages/destinations')
      .then((res) => {
        if (mounted && Array.isArray(res.destinations) && res.destinations.length > 0) {
          setDestinations(res.destinations);
        }
      })
      .catch(() => {
        // Keep fallback list on network error
      });
    return () => {
      mounted = false;
    };
  }, []);

  const addLocalDestination = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setDestinations((prev) => {
      if (prev.some((d) => d.toLowerCase() === trimmed.toLowerCase())) return prev;
      return [...prev, trimmed].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
    });
  };

  return { destinations, addLocalDestination };
}

export function DestinationPicker({
  value,
  onChange,
  required = false,
}: {
  value: string;
  onChange: (destination: string) => void;
  required?: boolean;
}) {
  const { destinations, addLocalDestination } = useDestinations();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  // Ensure the currently selected value is always represented in the select options
  const options =
    value && !destinations.some((d) => d.toLowerCase() === value.toLowerCase())
      ? [value, ...destinations]
      : destinations;

  const commitNew = () => {
    const cleaned = draft.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    const existingMatch = options.find((d) => d.toLowerCase() === cleaned.toLowerCase());
    const finalVal = existingMatch ?? cleaned;
    addLocalDestination(finalVal);
    onChange(finalVal);
    setDraft('');
    setAdding(false);
  };

  if (adding) {
    return (
      <div className="flex items-center gap-2">
        <input
          type="text"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitNew();
            } else if (e.key === 'Escape') {
              setAdding(false);
              setDraft('');
            }
          }}
          placeholder="Type new destination name"
          maxLength={120}
          className="t2-input flex-1"
        />
        <button
          type="button"
          onClick={commitNew}
          disabled={!draft.trim()}
          className="t2-btn-primary py-1.5 px-3 text-sm shrink-0"
          title="Save destination"
        >
          <Check className="h-4 w-4" />
          Add
        </button>
        <button
          type="button"
          onClick={() => {
            setAdding(false);
            setDraft('');
          }}
          className="t2-btn-ghost p-2 shrink-0"
          aria-label="Cancel adding destination"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <select
        value={value}
        required={required}
        onChange={(e) => {
          if (e.target.value === '__add_new__') {
            setAdding(true);
            return;
          }
          onChange(e.target.value);
        }}
        className="t2-input flex-1"
      >
        <option value="">Select destination</option>
        {options.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
        <option value="__add_new__">+ Add new destination...</option>
      </select>
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="t2-btn-secondary py-1.5 px-2.5 text-sm shrink-0"
        title="Create a new destination"
      >
        <Plus className="h-3.5 w-3.5" />
        New
      </button>
    </div>
  );
}
