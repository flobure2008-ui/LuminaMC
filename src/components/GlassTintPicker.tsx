import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { tr } from '../i18n';

const PRESETS = ['#0f1420', '#141923', '#102019', '#17304a', '#302455', '#512d42'];

function hexToHsv(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  let h = 0;
  if (delta) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
  }
  return [(h * 60 + 360) % 360, max ? delta / max : 0, max];
}
function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((n) => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}

export function GlassTintPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const safeValue = /^#[0-9a-f]{6}$/i.test(value) ? value : '#0f1420';
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(safeValue.toUpperCase());
  const [hue, setHue] = useState(() => hexToHsv(safeValue)[0]);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [derivedHue, saturation, brightness] = hexToHsv(safeValue);
  useEffect(() => { setHex(safeValue.toUpperCase()); const [h, s, v] = hexToHsv(safeValue); if (s > 0 && v > 0) setHue(h); }, [safeValue]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('click', outside);
    return () => document.removeEventListener('click', outside);
  }, [open]);
  const activeHue = saturation > 0 && brightness > 0 ? derivedHue : hue;
  const setSv = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const v = 1 - Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    onChange(hsvToHex(activeHue, s, v));
  };
  return <div className="glass-tint-picker" ref={root} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    <span className="glass-tint-label" id="glass-tint-label">{tr('Teinte du verre')}</span>
    <button ref={trigger} type="button" className="glass-tint-trigger" aria-labelledby="glass-tint-label glass-tint-value" aria-expanded={open} aria-controls="glass-tint-panel" onClick={() => setOpen(!open)}><span className="glass-tint-swatch" style={{ backgroundColor: safeValue }} /><span id="glass-tint-value">{safeValue.toUpperCase()}</span><ChevronDown size={16} aria-hidden="true" /></button>
    {open && <div className="glass-tint-panel" id="glass-tint-panel">
      <div className="glass-tint-picker-grid">
        <div className="glass-tint-sv" aria-hidden="true" style={{ backgroundColor: `hsl(${activeHue} 100% 50%)` }} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setSv(e); }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setSv(e); }}><span style={{ left: `${saturation * 100}%`, top: `${(1 - brightness) * 100}%` }} /></div>
        <div className="glass-tint-inputs">
          <label>{tr('Teinte')}<input type="range" min="0" max="359" value={Math.round(activeHue) % 360} onChange={(e) => { const h = Number(e.target.value); setHue(h); onChange(hsvToHex(h, saturation, brightness)); }} /></label>
          <label>{tr('Saturation')}<input type="range" min="0" max="100" value={Math.round(saturation * 100)} onChange={(e) => onChange(hsvToHex(activeHue, Number(e.target.value) / 100, brightness))} /></label>
          <label>{tr('Luminosité')}<input type="range" min="0" max="100" value={Math.round(brightness * 100)} onChange={(e) => onChange(hsvToHex(activeHue, saturation, Number(e.target.value) / 100))} /></label>
        </div>
      </div>
      <label className="glass-tint-hex">{tr('Code couleur')}<input type="text" spellCheck={false} value={hex} maxLength={7} aria-invalid={!/^#[0-9a-f]{6}$/i.test(hex)} onChange={(e) => { const next = e.target.value; setHex(next); if (/^#[0-9a-f]{6}$/i.test(next)) onChange(next.toLowerCase()); }} onBlur={() => setHex(safeValue.toUpperCase())} /></label>
      <span className="glass-tint-presets-label">{tr('Couleurs prédéfinies')}</span><div className="glass-tint-presets">{PRESETS.map((color) => <button key={color} type="button" aria-label={`${tr('Teinte du verre')} ${color.toUpperCase()}`} aria-pressed={safeValue.toLowerCase() === color} style={{ backgroundColor: color }} onClick={() => onChange(color)}>{safeValue.toLowerCase() === color && <Check size={14} aria-hidden="true" />}</button>)}</div>
    </div>}
  </div>;
}
