import { expandWord } from '../catalogue/synonyms';
import { orderStatusText, supportStatus } from './wording';

// Lagos is UTC+1 all year.
const lagos = (iso: string) => new Date(`${iso}+01:00`);

describe('support hours (Mon–Sat 8am–8pm Lagos)', () => {
  it('is open during working hours', () => {
    expect(supportStatus(lagos('2026-11-09T10:00:00')).duringHours).toBe(true); // Monday
    expect(supportStatus(lagos('2026-11-14T19:59:00')).duringHours).toBe(true); // Saturday
  });

  it('says when a person will reply outside them', () => {
    expect(supportStatus(lagos('2026-11-09T06:30:00'))).toEqual({
      duringHours: false,
      nextOpenText: 'today from 8am',
    });
    expect(supportStatus(lagos('2026-11-09T21:00:00'))).toEqual({
      duringHours: false,
      nextOpenText: 'tomorrow from 8am',
    });
    // Saturday night and Sunday wait for Monday.
    expect(supportStatus(lagos('2026-11-14T20:30:00')).nextOpenText).toBe(
      'on Monday from 8am',
    );
    expect(supportStatus(lagos('2026-11-08T12:00:00')).nextOpenText).toBe(
      'tomorrow from 8am',
    );
  });
});

describe('order status wording', () => {
  const base = { holdUntil: new Date(Date.now() + 3600_000), subOrders: [] };
  const sub = (fulfilmentStatus: string, extra = {}) => ({
    store: { name: 'Iya Basira' },
    method: 'DELIVERY',
    fulfilmentStatus,
    deliveryStatus: 'NOT_STARTED',
    etaText: '1–2 days',
    dispatch: null,
    ...extra,
  });

  it('describes unpaid and expired orders without claiming payment', () => {
    expect(
      orderStatusText({ ...base, paymentStatus: 'AWAITING_PAYMENT' }),
    ).toMatch(/^waiting for payment \(pay by /);
    expect(
      orderStatusText({
        ...base,
        holdUntil: new Date(0),
        paymentStatus: 'AWAITING_PAYMENT',
      }),
    ).toBe('not paid in time, so it was not sent to the seller');
  });

  it('gives each store’s progress', () => {
    expect(
      orderStatusText({
        ...base,
        paymentStatus: 'PAID',
        subOrders: [
          sub('DISPATCHED', {
            dispatch: { courier: 'GIG', trackingRef: 'GIG123' },
          }),
          sub('PENDING_ACCEPTANCE', { store: { name: 'GadgetHub' } }),
        ],
      }),
    ).toBe(
      'paid. Iya Basira: on its way with GIG (tracking GIG123), usually 1–2 days; GadgetHub: waiting for the seller to accept',
    );
  });
});

describe('search synonyms', () => {
  it('expands local words, keeping the original first', () => {
    expect(expandWord('earpiece')[0]).toBe('earpiece');
    expect(expandWord('earpiece')).toContain('earbuds');
    expect(expandWord('Minerals')).toContain('soda');
    expect(expandWord('chargers')).toContain('cable'); // plural falls back to the singular
    expect(expandWord('laptop')).toEqual(['laptop']);
    expect(expandWord('drink').length).toBeLessThanOrEqual(8);
  });
});
