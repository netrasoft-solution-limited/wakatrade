import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export type Site = {whatsappNumber: string;whatsappUrl: string;defaultCommissionPercent: number;};

// Fetched once per page load and shared: every header uses it.
let pending: Promise<Site | null> | null = null;
const load = () => pending ??= api<Site>('/site').catch(() => {
  pending = null; // try again next time
  return null;
});

/** Public site settings from the API (the WakaTrade WhatsApp number). Null until loaded or if unavailable. */
export function useSite(): Site | null {
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    let live = true;
    void load().then((s) => live && setSite(s));
    return () => {live = false;};
  }, []);
  return site;
}
