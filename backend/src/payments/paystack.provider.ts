import { Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  CHANNELS,
  ProviderError,
  type Bank,
  type InitializeInput,
  type RefundInput,
  type RefundResult,
  type PaymentProvider,
  type VerifyResult,
  type WebhookEvent,
  type TransferInput,
  type TransferResult,
  type TransferStatus,
} from './provider';

type PaystackEnvelope<T> = { status: boolean; message: string; data: T };

/**
 * Paystack adapter.
 * - Initialize: POST /transaction/initialize (amount in kobo, NGN).
 * - Verify:     GET  /transaction/verify/:reference.
 * - Refunds:    POST /refund { transaction, amount }, GET /refund/:id.
 * - Webhooks:   `x-paystack-signature` = HMAC-SHA512 of the raw body with the secret key.
 */
export class PaystackProvider implements PaymentProvider {
  readonly name = 'paystack';
  private readonly logger = new Logger(PaystackProvider.name);

  constructor(
    private readonly secretKey: string,
    private readonly baseUrl = 'https://api.paystack.co',
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      this.logger.error(`Paystack request failed: ${String(e)}`);
      // No answer: the request may or may not have taken effect.
      throw new ProviderError(
        'Payment provider is unavailable. Try again shortly.',
        false,
      );
    }
    const body = (await res
      .json()
      .catch(() => null)) as PaystackEnvelope<T> | null;
    if (!res.ok || !body?.status) {
      // Never log the secret key or full payloads.
      this.logger.error(
        `Paystack ${path.split('/').slice(0, 3).join('/')} → ${res.status}: ${body?.message ?? 'no body'}`,
      );
      // A 4xx (or an explicit status:false) is a refusal; a 5xx leaves the outcome unknown.
      throw new ProviderError(
        'Payment provider rejected the request',
        res.status < 500,
      );
    }
    return body.data;
  }

  async initialize(input: InitializeInput) {
    const data = await this.call<{
      authorization_url: string;
      reference: string;
    }>('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: input.email,
        amount: input.amountKobo.toString(),
        currency: 'NGN',
        reference: input.reference,
        callback_url: input.callbackUrl,
        channels: CHANNELS[input.method],
        metadata: input.metadata,
      }),
    });
    return { authorizationUrl: data.authorization_url };
  }

  async verify(reference: string): Promise<VerifyResult> {
    const data = await this.call<{
      status: string;
      amount: number;
      currency: string;
      paid_at?: string | null;
    }>(`/transaction/verify/${encodeURIComponent(reference)}`);
    const status =
      data.status === 'success'
        ? 'success'
        : ['failed', 'reversed', 'abandoned'].includes(data.status)
          ? 'failed'
          : 'pending';
    return {
      status,
      amountKobo: BigInt(data.amount),
      currency: data.currency,
      paidAt: data.paid_at ? new Date(data.paid_at) : undefined,
    };
  }

  async listBanks(): Promise<Bank[]> {
    const banks = await this.call<
      { name: string; code: string; active: boolean; is_deleted?: boolean }[]
    >('/bank?country=nigeria&currency=NGN&perPage=200');
    return banks
      .filter((b) => b.active && !b.is_deleted)
      .map((b) => ({ code: b.code, name: b.name }));
  }

  async resolveAccount(accountNumber: string, bankCode: string) {
    const data = await this.call<{ account_name: string }>(
      `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
    );
    return { accountName: data.account_name };
  }

  async createRecipient(input: {
    name: string;
    accountNumber: string;
    bankCode: string;
  }) {
    const d = await this.call<{ recipient_code: string }>(
      '/transferrecipient',
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'nuban',
          name: input.name,
          account_number: input.accountNumber,
          bank_code: input.bankCode,
          currency: 'NGN',
        }),
      },
    );
    return { recipientCode: d.recipient_code };
  }

  async transfer(input: TransferInput): Promise<TransferResult> {
    const d = await this.call<PaystackTransfer>('/transfer', {
      method: 'POST',
      body: JSON.stringify({
        source: 'balance',
        amount: Number(input.amountKobo),
        recipient: input.recipientCode,
        reason: input.reason,
        reference: input.reference,
        currency: 'NGN',
      }),
    });
    return transferResult(d);
  }

  async verifyTransfer(reference: string): Promise<TransferResult> {
    return transferResult(
      await this.call<PaystackTransfer>(
        `/transfer/verify/${encodeURIComponent(reference)}`,
      ),
    );
  }

  async refund(input: RefundInput): Promise<RefundResult> {
    const data = await this.call<PaystackRefund>('/refund', {
      method: 'POST',
      body: JSON.stringify({
        transaction: input.reference,
        amount: Number(input.amountKobo),
        currency: 'NGN',
        customer_note: input.customerNote,
        merchant_note: input.merchantNote,
      }),
    });
    return refundResult(data);
  }

  async fetchRefund(providerRef: string): Promise<RefundResult> {
    return refundResult(
      await this.call<PaystackRefund>(
        `/refund/${encodeURIComponent(providerRef)}`,
      ),
    );
  }

  verifySignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ) {
    const sig = headers['x-paystack-signature'];
    if (typeof sig !== 'string' || !/^[a-f0-9]{128}$/.test(sig)) return false;
    const expected = createHmac('sha512', this.secretKey)
      .update(rawBody)
      .digest('hex');
    return timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  }

  parseWebhook(body: unknown): WebhookEvent {
    const b = body as {
      event?: string;
      data?: {
        id?: number | string;
        reference?: string;
        transaction_reference?: string;
        refund_reference?: string;
        status?: string;
      };
    };
    if (b.event?.startsWith('transfer.')) {
      // transfer.success / failed / reversed. Only a prompt: the transfer's real
      // state is always fetched from Paystack before anything changes.
      return {
        eventId: `${b.event}:${String(b.data?.reference ?? b.data?.id ?? 'none')}`,
        type: 'transfer.update',
        reference: b.data?.reference ?? null,
      };
    }
    if (b.event?.startsWith('refund.')) {
      // refund.pending / processing / processed / failed. The payload is only a
      // prompt: the refund's real state is always fetched from Paystack.
      return {
        eventId: `${b.event}:${String(b.data?.refund_reference ?? b.data?.id ?? b.data?.transaction_reference ?? 'none')}`,
        type: 'refund.update',
        reference: b.data?.transaction_reference ?? null,
      };
    }
    const type =
      b.event === 'charge.success'
        ? 'charge.success'
        : b.event === 'charge.failed'
          ? 'charge.failed'
          : 'other';
    // Paystack events have no event id; event name + transaction id is unique per transaction state change.
    return {
      eventId: `${b.event ?? 'unknown'}:${String(b.data?.id ?? b.data?.reference ?? 'none')}`,
      type,
      reference: b.data?.reference ?? null,
    };
  }
}

type PaystackRefund = { id: number | string; status: string; amount: number };
type PaystackTransfer = {
  status: string;
  transfer_code?: string;
  reason?: string;
  failures?: unknown;
};

/** Paystack's many transfer states, reduced to what payouts act on. */
export function transferResult(d: PaystackTransfer): TransferResult {
  const s = d.status?.toLowerCase();
  const status: TransferStatus =
    s === 'success'
      ? 'success'
      : s === 'reversed'
        ? 'reversed'
        : s === 'otp'
          ? 'otp'
          : s === 'failed' ||
              s === 'abandoned' ||
              s === 'blocked' ||
              s === 'rejected'
            ? 'failed'
            : 'pending'; // pending, processing, received, queued
  return {
    status,
    transferCode: d.transfer_code ?? null,
    reason: typeof d.reason === 'string' ? d.reason : undefined,
  };
}

function refundResult(d: PaystackRefund): RefundResult {
  return {
    providerRef: String(d.id),
    status:
      d.status === 'processed'
        ? 'succeeded'
        : d.status === 'failed'
          ? 'failed'
          : 'pending', // pending, processing, needs-attention
    amountKobo: BigInt(d.amount),
  };
}
