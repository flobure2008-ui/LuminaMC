import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

type Props = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> & {
  value: string;
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => void;
};

export function CustomSelect({ children, value, onChange, disabled, id, className = '', style, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const options = React.Children.toArray(children).flatMap((child) => {
    if (!React.isValidElement<{ value?: string; disabled?: boolean; children?: React.ReactNode }>(child) || child.type !== 'option') return [];
    return [{ value: String(child.props.value ?? ''), label: child.props.children, disabled: child.props.disabled }];
  });
  const selected = options.findIndex((option) => option.value === value);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange({ target: { value: option.value } } as React.ChangeEvent<HTMLSelectElement>);
    setOpen(false);
    trigger.current?.focus();
  };
  const move = (direction: number) => {
    if (!options.length) return;
    let next = active;
    for (let count = 0; count < options.length; count++) {
      next = (next + direction + options.length) % options.length;
      if (!options[next].disabled) { setActive(next); document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' }); break; }
    }
  };
  return <div ref={root} className="custom-select" style={style}>
    <button ref={trigger} id={id} type="button" className={`custom-select-trigger ${className}`} disabled={disabled} role="combobox" aria-expanded={open} aria-controls={listId} aria-activedescendant={open ? `${listId}-${active}` : undefined} aria-label={rest['aria-label']} aria-labelledby={rest['aria-labelledby']} aria-haspopup="listbox"
      onClick={() => { setActive(Math.max(0, selected)); setOpen(!open); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { setOpen(false); return; }
        if (event.key === 'Tab') { setOpen(false); return; }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (!open) { setOpen(true); setActive(Math.max(0, selected)); } else move(event.key === 'ArrowDown' ? 1 : -1); }
        if (open && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); choose(active); }
        if (open && event.key === 'Home') { event.preventDefault(); setActive(0); }
        if (open && event.key === 'End') { event.preventDefault(); setActive(options.length - 1); }
      }}>
      <span>{options[selected]?.label ?? value}</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div id={listId} role="listbox" className="custom-select-list">
      {options.map((option, index) => <div key={`${option.value}-${index}`} id={`${listId}-${index}`} role="option" aria-selected={option.value === value} aria-disabled={option.disabled || undefined} className={`custom-select-option ${index === active ? 'active' : ''}`} onMouseMove={() => setActive(index)} onClick={() => choose(index)}>{option.label}{option.value === value && <Check size={14} aria-hidden="true" />}</div>)}
    </div>}
  </div>;
}
