import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDownIcon, SlidersHorizontalIcon, StarIcon, XIcon } from 'lucide-react';
import { categories, colorOptions, priceRanges, ratingOptions, shippingOptions } from '../../data/portalProducts';
import type { FilterChip, Filters } from '../../hooks/usePortalFilters';

type FilterPanelProps = {
  filters: Filters;
  chips: FilterChip[];
  onToggle: (key: 'categories' | 'prices' | 'colors' | 'shipping', value: string) => void;
  onRating: (rating: number) => void;
  onRange: (field: 'min' | 'max', value: string) => void;
  onClearAll: () => void;
};

export function FilterPanel({ filters, chips, onToggle, onRating, onRange, onClearAll }: FilterPanelProps) {
  return (
    <div className="rounded-2xl border border-line bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
          <SlidersHorizontalIcon className="h-4 w-4" aria-hidden="true" />
          Filters
        </h2>
        <button
          type="button"
          onClick={onClearAll}
          disabled={chips.length === 0}
          className="text-xs font-semibold text-brand underline underline-offset-2 hover:text-brand-dark disabled:cursor-not-allowed disabled:text-muted disabled:no-underline">
          
          Clear All
        </button>
      </div>

      {chips.length > 0 &&
      <ul className="mt-4 flex flex-wrap gap-2" aria-label="Active filters">
          <AnimatePresence initial={false}>
            {chips.map((chip) =>
          <motion.li
            key={chip.id}
            layout
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
            className="flex items-center gap-1.5 rounded-md bg-canvas py-1 pl-2.5 pr-1.5 text-xs text-neutral-600">
            
                {chip.label}
                <button
              type="button"
              onClick={chip.onRemove}
              aria-label={`Remove ${chip.label}`}
              className="rounded p-0.5 text-brand hover:bg-brand-soft">
              
                  <XIcon className="h-3 w-3 stroke-[2.5]" />
                </button>
              </motion.li>
          )}
          </AnimatePresence>
        </ul>
      }

      <FilterSection title="Category">
        {categories.map((c) =>
        <Checkbox key={c} label={c} checked={filters.categories.includes(c)} onChange={() => onToggle('categories', c)} />
        )}
      </FilterSection>

      <FilterSection title="Price">
        {priceRanges.map((r) =>
        <Checkbox key={r.id} label={r.label} checked={filters.prices.includes(r.id)} onChange={() => onToggle('prices', r.id)} />
        )}
        <div className="mt-1 flex items-start gap-2">
          <RangeInput label="min" value={filters.min} onChange={(v) => onRange('min', v)} />
          <span className="pt-1.5 text-muted" aria-hidden="true">–</span>
          <RangeInput label="max" value={filters.max} onChange={(v) => onRange('max', v)} />
        </div>
      </FilterSection>

      <FilterSection title="Color">
        <div className="flex flex-wrap gap-2">
          {colorOptions.map((c) => {
            const active = filters.colors.includes(c.name);
            return (
              <button
                key={c.name}
                type="button"
                aria-pressed={active}
                onClick={() => onToggle('colors', c.name)}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                active ? 'border-brand bg-brand text-white' : 'border-line text-ink hover:border-neutral-300'}`
                }>
                
                <span className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60" style={{ backgroundColor: c.hex }} aria-hidden="true" />
                {c.name}
              </button>);

          })}
        </div>
      </FilterSection>

      <FilterSection title="Rating">
        <div className="flex flex-wrap gap-2">
          {ratingOptions.map((r) => {
            const active = filters.rating === r;
            return (
              <button
                key={r}
                type="button"
                aria-pressed={active}
                aria-label={r === 5 ? '5 stars' : `${r} stars and up`}
                onClick={() => onRating(r)}
                className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                active ? 'border-brand bg-brand text-white' : 'border-line text-ink hover:border-neutral-300'}`
                }>
                
                {r === 5 ? '5' : `>${r}`}
                <StarIcon className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden="true" />
              </button>);

          })}
        </div>
      </FilterSection>

      <FilterSection title="Shipping Options">
        {shippingOptions.map((s) =>
        <Checkbox key={s} label={s} checked={filters.shipping.includes(s)} onChange={() => onToggle('shipping', s)} />
        )}
      </FilterSection>
    </div>);

}

function FilterSection({ title, children }: {title: string;children: React.ReactNode;}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="mt-6">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-[15px] font-semibold text-ink">
        
        {title}
        <ChevronDownIcon
          className={`h-4 w-4 text-muted transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
          aria-hidden="true" />
        
      </button>
      <AnimatePresence initial={false}>
        {open &&
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
          className="overflow-hidden">
          
            <div className="flex flex-col gap-2.5 pt-3">{children}</div>
          </motion.div>
        }
      </AnimatePresence>
    </section>);

}

function Checkbox({ label, checked, onChange }: {label: string;checked: boolean;onChange: () => void;}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-[15px] text-ink">
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 cursor-pointer rounded accent-brand" />
      {label}
    </label>);

}

function RangeInput({ label, value, onChange }: {label: string;value: string;onChange: (v: string) => void;}) {
  return (
    <label className="flex flex-col items-center gap-0.5">
      <input
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="0"
        aria-label={`${label} price`}
        className="h-8 w-20 rounded-md border border-line text-center text-sm text-ink placeholder:text-neutral-300 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
      
      <span className="text-[10px] text-muted">{label}</span>
    </label>);

}