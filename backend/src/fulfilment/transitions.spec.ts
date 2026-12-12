import {
  availableActions,
  checkTransition,
  customerRevealed,
  type SubOrderState,
} from './transitions';

const delivery = (
  fulfilmentStatus: SubOrderState['fulfilmentStatus'],
  deliveryStatus: SubOrderState['deliveryStatus'] = 'NOT_STARTED',
): SubOrderState => ({ fulfilmentStatus, deliveryStatus, method: 'DELIVERY' });
const pickup = (
  fulfilmentStatus: SubOrderState['fulfilmentStatus'],
): SubOrderState => ({
  fulfilmentStatus,
  deliveryStatus: 'NOT_STARTED',
  method: 'PICKUP',
});

describe('merchant transition table', () => {
  it('walks a delivery order from acceptance to delivered', () => {
    expect(availableActions(delivery('PENDING_ACCEPTANCE'), true)).toEqual([
      'accept',
      'reject',
    ]);
    expect(availableActions(delivery('ACCEPTED'), true)).toEqual([
      'prepare',
      'dispatch',
    ]);
    expect(availableActions(delivery('PREPARING'), true)).toEqual(['dispatch']);
    expect(
      availableActions(delivery('DISPATCHED', 'IN_TRANSIT'), true),
    ).toEqual(['deliver', 'failed_attempt']);
    expect(
      availableActions(delivery('DISPATCHED', 'FAILED_ATTEMPT'), true),
    ).toEqual(['deliver', 'retry_delivery']);
    expect(
      availableActions(delivery('DISPATCHED', 'OUT_FOR_DELIVERY'), true),
    ).toEqual(['deliver', 'failed_attempt']);
    expect(availableActions(delivery('DELIVERED', 'DELIVERED'), true)).toEqual(
      [],
    );
  });

  it('walks a pickup order through ready to collected', () => {
    expect(availableActions(pickup('ACCEPTED'), true)).toEqual([
      'prepare',
      'ready',
    ]);
    expect(availableActions(pickup('READY_FOR_PICKUP'), true)).toEqual([
      'deliver',
    ]);
  });

  it('offers no decision once the acceptance window has closed', () => {
    expect(availableActions(delivery('PENDING_ACCEPTANCE'), false)).toEqual([]);
  });

  it('refuses steps that belong to the other fulfilment method', () => {
    expect(checkTransition('ready', delivery('ACCEPTED'))).toEqual({
      ok: false,
      already: false,
      code: 'WRONG_METHOD',
    });
    expect(checkTransition('dispatch', pickup('ACCEPTED'))).toMatchObject({
      code: 'WRONG_METHOD',
    });
  });

  it('refuses skipping or going backwards', () => {
    for (const [action, state] of [
      ['deliver', delivery('ACCEPTED')],
      ['accept', delivery('REJECTED')],
      ['reject', delivery('ACCEPTED')],
      ['prepare', delivery('DISPATCHED', 'IN_TRANSIT')],
      ['retry_delivery', delivery('DISPATCHED', 'IN_TRANSIT')],
      ['accept', delivery('CANCELLED')],
    ] as const)
      expect(checkTransition(action, state)).toMatchObject({
        code: 'INVALID_TRANSITION',
      });
  });

  it('treats repeating the last action as a no-op, not an error', () => {
    expect(checkTransition('accept', delivery('ACCEPTED'))).toEqual({
      ok: false,
      already: true,
    });
    expect(
      checkTransition('dispatch', delivery('DISPATCHED', 'IN_TRANSIT')),
    ).toEqual({ ok: false, already: true });
    expect(
      checkTransition(
        'failed_attempt',
        delivery('DISPATCHED', 'FAILED_ATTEMPT'),
      ),
    ).toEqual({ ok: false, already: true });
  });

  it('reveals customer contact details only while fulfilling', () => {
    expect(customerRevealed('PENDING_ACCEPTANCE')).toBe(false);
    expect(customerRevealed('ACCEPTED')).toBe(true);
    expect(customerRevealed('DISPATCHED')).toBe(true);
    expect(customerRevealed('REJECTED')).toBe(false);
    expect(customerRevealed('CANCELLED')).toBe(false);
  });
});
