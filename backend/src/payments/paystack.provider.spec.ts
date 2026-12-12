import { ServiceUnavailableException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { PaystackProvider } from './paystack.provider';
import { ProviderError } from './provider';

const KEY = 'sk_test_unit_0123456789abcdef';

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: Call[] = [];
  const fn: typeof fetch = (input, init = {}) => {
    calls.push({
      url: input instanceof Request ? input.url : input.toString(),
      init,
    });
    const r = responses.shift();
    if (!r) throw new Error('Unexpected extra request');
    return Promise.resolve(
      new Response(JSON.stringify(r.body), {
        status: r.status,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  };
  return { fn, calls };
}

describe('PaystackProvider', () => {
  it('initializes a transaction in kobo with the right channel and auth header', async () => {
    const { fn, calls } = fakeFetch([
      {
        status: 200,
        body: {
          status: true,
          message: 'ok',
          data: {
            authorization_url: 'https://checkout.paystack.com/abc',
            reference: 'WTP-1',
          },
        },
      },
    ]);
    const p = new PaystackProvider(KEY, 'https://api.paystack.co', fn);
    const res = await p.initialize({
      reference: 'WTP-1',
      amountKobo: 8_720_000n,
      email: '2348035550142@customers.wakatrade.ng',
      method: 'TRANSFER',
      callbackUrl: 'http://localhost:5173/orders/WT-261108-ABC123',
      metadata: { orderRef: 'WT-261108-ABC123' },
    });

    expect(res.authorizationUrl).toBe('https://checkout.paystack.com/abc');
    expect(calls[0].url).toBe('https://api.paystack.co/transaction/initialize');
    expect(calls[0].init.method).toBe('POST');
    expect(
      (calls[0].init.headers as Record<string, string>).Authorization,
    ).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      email: '2348035550142@customers.wakatrade.ng',
      amount: '8720000',
      currency: 'NGN',
      reference: 'WTP-1',
      callback_url: 'http://localhost:5173/orders/WT-261108-ABC123',
      channels: ['bank_transfer'],
      metadata: { orderRef: 'WT-261108-ABC123' },
    });
  });

  it.each([
    ['success', 'success'],
    ['failed', 'failed'],
    ['abandoned', 'failed'],
    ['reversed', 'failed'],
    ['ongoing', 'pending'],
    ['pending', 'pending'],
  ])('maps Paystack status %s to %s on verify', async (paystack, ours) => {
    const { fn, calls } = fakeFetch([
      {
        status: 200,
        body: {
          status: true,
          message: 'ok',
          data: {
            status: paystack,
            amount: 8_720_000,
            currency: 'NGN',
            paid_at: '2026-11-08T09:00:00.000Z',
          },
        },
      },
    ]);
    const r = await new PaystackProvider(
      KEY,
      'https://api.paystack.co',
      fn,
    ).verify('WTP-1');
    expect(r.status).toBe(ours);
    expect(r.amountKobo).toBe(8_720_000n);
    expect(calls[0].url).toBe(
      'https://api.paystack.co/transaction/verify/WTP-1',
    );
  });

  it('turns provider errors into a 503 without leaking the secret key', async () => {
    const { fn } = fakeFetch([
      { status: 401, body: { status: false, message: 'Invalid key' } },
    ]);
    const err = await new PaystackProvider(KEY, 'https://api.paystack.co', fn)
      .verify('WTP-1')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(
      JSON.stringify((err as ServiceUnavailableException).getResponse()),
    ).not.toContain(KEY);
  });

  it('accepts only webhooks signed with HMAC-SHA512 of the raw body', () => {
    const p = new PaystackProvider(KEY);
    const raw = Buffer.from(
      JSON.stringify({
        event: 'charge.success',
        data: { id: 42, reference: 'WTP-1' },
      }),
    );
    const good = createHmac('sha512', KEY).update(raw).digest('hex');
    expect(p.verifySignature(raw, { 'x-paystack-signature': good })).toBe(true);
    expect(
      p.verifySignature(raw, {
        'x-paystack-signature': createHmac('sha512', 'other')
          .update(raw)
          .digest('hex'),
      }),
    ).toBe(false);
    expect(
      p.verifySignature(Buffer.from(`${raw.toString()} `), {
        'x-paystack-signature': good,
      }),
    ).toBe(false);
    expect(p.verifySignature(raw, {})).toBe(false);
    expect(p.verifySignature(raw, { 'x-paystack-signature': 'abc' })).toBe(
      false,
    );
  });

  it('derives a stable event id from event type and transaction id', () => {
    const p = new PaystackProvider(KEY);
    expect(
      p.parseWebhook({
        event: 'charge.success',
        data: { id: 42, reference: 'WTP-1' },
      }),
    ).toEqual({
      eventId: 'charge.success:42',
      type: 'charge.success',
      reference: 'WTP-1',
    });
    expect(
      p.parseWebhook({ event: 'subscription.create', data: { id: 7 } }).type,
    ).toBe('other');
  });

  it('refunds against the original transaction and maps refund statuses', async () => {
    const { fn, calls } = fakeFetch([
      {
        status: 200,
        body: {
          status: true,
          message: 'Refund has been queued for processing',
          data: { id: 3018284, status: 'pending', amount: 500_000 },
        },
      },
      {
        status: 200,
        body: {
          status: true,
          message: 'ok',
          data: { id: 3018284, status: 'processed', amount: 500_000 },
        },
      },
    ]);
    const p = new PaystackProvider(KEY, 'https://api.paystack.co', fn);
    const sent = await p.refund({
      reference: 'WTP-1',
      amountKobo: 500_000n,
      customerNote: 'Refund for WT-261108-ABC123-B',
      merchantNote: 'merchant_rejected · refund r1',
    });
    expect(sent).toEqual({
      providerRef: '3018284',
      status: 'pending',
      amountKobo: 500_000n,
    });
    expect(calls[0].url).toBe('https://api.paystack.co/refund');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      transaction: 'WTP-1',
      amount: 500_000,
      currency: 'NGN',
      customer_note: 'Refund for WT-261108-ABC123-B',
      merchant_note: 'merchant_rejected · refund r1',
    });
    expect((await p.fetchRefund('3018284')).status).toBe('succeeded');
    expect(calls[1].url).toBe('https://api.paystack.co/refund/3018284');
  });

  it.each([
    [400, true],
    [401, true],
    [404, true],
    [500, false],
    [502, false],
  ])(
    'treats HTTP %i as rejected=%s (a 5xx may still have taken effect)',
    async (status, rejected) => {
      const { fn } = fakeFetch([
        { status, body: { status: false, message: 'nope' } },
      ]);
      const err = await new PaystackProvider(KEY, 'https://api.paystack.co', fn)
        .refund({
          reference: 'WTP-1',
          amountKobo: 1n,
          customerNote: '',
          merchantNote: '',
        })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect((err as ProviderError).rejected).toBe(rejected);
    },
  );

  it('treats a network failure as an unknown outcome', async () => {
    const fn: typeof fetch = () => Promise.reject(new Error('socket hang up'));
    const err = await new PaystackProvider(KEY, 'https://api.paystack.co', fn)
      .refund({
        reference: 'WTP-1',
        amountKobo: 1n,
        customerNote: '',
        merchantNote: '',
      })
      .catch((e: unknown) => e);
    expect((err as ProviderError).rejected).toBe(false);
  });

  it('reads refund webhooks as a prompt to re-check the payment’s refunds', () => {
    const p = new PaystackProvider(KEY);
    expect(
      p.parseWebhook({
        event: 'refund.processed',
        data: {
          status: 'processed',
          transaction_reference: 'WTP-1',
          refund_reference: 'RF-9',
          amount: 500_000,
        },
      }),
    ).toEqual({
      eventId: 'refund.processed:RF-9',
      type: 'refund.update',
      reference: 'WTP-1',
    });
  });

  describe('transfers (payouts)', () => {
    const ok = (data: unknown) => ({
      status: 200,
      body: { status: true, message: 'ok', data },
    });

    it('creates a NUBAN recipient and sends from the balance in kobo with our reference', async () => {
      const { fn, calls } = fakeFetch([
        ok({ recipient_code: 'RCP_abc' }),
        ok({ status: 'pending', transfer_code: 'TRF_xyz' }),
      ]);
      const p = new PaystackProvider(KEY, 'https://api.paystack.co', fn);
      expect(
        await p.createRecipient({
          name: 'ADA OBI',
          accountNumber: '0123456789',
          bankCode: '058',
        }),
      ).toEqual({ recipientCode: 'RCP_abc' });
      expect(calls[0].url).toBe('https://api.paystack.co/transferrecipient');
      expect(JSON.parse(calls[0].init.body as string)).toEqual({
        type: 'nuban',
        name: 'ADA OBI',
        account_number: '0123456789',
        bank_code: '058',
        currency: 'NGN',
      });
      const r = await p.transfer({
        reference: 'po-261214-k7q2m9ab',
        amountKobo: 1_012_000n,
        recipientCode: 'RCP_abc',
        reason: 'WakaTrade payout PO-261214-K7Q2M9AB',
      });
      expect(r).toEqual({
        status: 'pending',
        transferCode: 'TRF_xyz',
        reason: undefined,
      });
      expect(calls[1].url).toBe('https://api.paystack.co/transfer');
      expect(JSON.parse(calls[1].init.body as string)).toEqual({
        source: 'balance',
        amount: 1_012_000,
        recipient: 'RCP_abc',
        reason: 'WakaTrade payout PO-261214-K7Q2M9AB',
        reference: 'po-261214-k7q2m9ab',
        currency: 'NGN',
      });
    });

    it.each([
      ['success', 'success'],
      ['pending', 'pending'],
      ['processing', 'pending'],
      ['received', 'pending'],
      ['otp', 'otp'],
      ['failed', 'failed'],
      ['abandoned', 'failed'],
      ['reversed', 'reversed'],
    ])('reads Paystack status %s as %s', async (paystack, ours) => {
      const { fn, calls } = fakeFetch([
        ok({ status: paystack, transfer_code: 'TRF_1' }),
      ]);
      const p = new PaystackProvider(KEY, 'https://api.paystack.co', fn);
      expect((await p.verifyTransfer('po-261214-k7q2m9ab')).status).toBe(ours);
      expect(calls[0].url).toBe(
        'https://api.paystack.co/transfer/verify/po-261214-k7q2m9ab',
      );
    });

    it('treats a refused transfer as refused (safe to retry) and turns transfer webhooks into prompts', async () => {
      const { fn } = fakeFetch([
        {
          status: 400,
          body: { status: false, message: 'Insufficient balance' },
        },
      ]);
      const p = new PaystackProvider(KEY, 'https://api.paystack.co', fn);
      await expect(
        p.transfer({
          reference: 'po-261214-k7q2m9ab',
          amountKobo: 1n,
          recipientCode: 'RCP_abc',
          reason: 'x',
        }),
      ).rejects.toMatchObject({ rejected: true });
      expect(
        p.parseWebhook({
          event: 'transfer.success',
          data: { reference: 'po-261214-k7q2m9ab', id: 9 },
        }),
      ).toEqual({
        eventId: 'transfer.success:po-261214-k7q2m9ab',
        type: 'transfer.update',
        reference: 'po-261214-k7q2m9ab',
      });
    });
  });
});
