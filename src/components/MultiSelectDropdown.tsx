import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface MultiSelectOption {
  value: string;
  label: string;
}

interface MultiSelectDropdownProps {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  className?: string;
  panelClassName?: string;
}

/**
 * Multi-select replacement for <select>. Native popups are drawn by GTK on
 * Linux and ignore Tailwind classes, so they rendered light against the dark
 * UI. The panel stays open while toggling options so several can be picked.
 */
export const MultiSelectDropdown: React.FC<MultiSelectDropdownProps> = ({
  options,
  selected,
  onChange,
  placeholder = 'Select tags…',
  className = '',
  panelClassName = '',
}) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = (value: string) => {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  };

  const summary =
    selected.length === 0
      ? placeholder
      : selected.length === 1
        ? options.find((o) => o.value === selected[0])?.label ?? selected[0]
        : `${selected.length} tags`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center justify-between gap-2 text-left ${className}`}
      >
        <span className={`truncate ${selected.length === 0 ? 'text-neutral-500' : 'text-neutral-200'}`}>
          {summary}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className={`absolute left-0 z-50 mt-1 max-h-60 min-w-48 overflow-y-auto bg-[#18181e] border border-[#343444] rounded-lg shadow-2xl py-1 ${panelClassName}`}
        >
          {options.length === 0 && (
            <div className="px-3 py-1.5 text-xs text-neutral-500">No tags yet</div>
          )}
          {options.map((option) => {
            const isSelected = selected.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => toggle(option.value)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-[#23232c] ${
                  isSelected ? 'text-white bg-blue-600/15' : 'text-neutral-300'
                }`}
              >
                <span className="truncate">{option.label}</span>
                {isSelected && <Check className="w-3 h-3 shrink-0 text-blue-400" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};