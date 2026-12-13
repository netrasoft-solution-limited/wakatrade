import { useCallback, useState } from 'react';
import { nigerianStates } from '../data/catalogue';

const KEY = 'wt:state';

/** The shopper's state, remembered on this device (product pages, checkout). */
export function useShopperState(): [string, (s: string) => void] {
  const [state, setStateRaw] = useState(() => {
    try {
      const v = localStorage.getItem(KEY) ?? '';
      return nigerianStates.includes(v) ? v : '';
    } catch {
      return '';
    }
  });
  const setState = useCallback((s: string) => {
    setStateRaw(s);
    try {
      if (s) localStorage.setItem(KEY, s);
    } catch {
      // private mode: just don't remember
    }
  }, []);
  return [state, setState];
}

/** A wa.me link that opens WhatsApp with a message to share (no recipient chosen). */
export const whatsappShare = (text: string, url: string) =>
`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
