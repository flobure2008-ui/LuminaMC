import React from 'react';
import flags from '../flags.json';
import type { Language } from '../languages';

// Local 40px PNGs from flagcdn.com. Each flag represents one region using the language.
export function LanguageFlag({ code }: { code: Language }) {
  const region = flags.regions[code] as keyof typeof flags.icons;
  return <img alt="" width={20} height={15} style={{ objectFit: 'contain', flexShrink: 0, verticalAlign: 'middle' }} src={flags.icons[region]} />;
}
