import { NotFoundException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { randomToken } from '../common/crypto';
import type { RedisService } from '../redis/redis.service';
import {
  ProviderError,
  type Bank,
  type InitializeInput,
  type PaymentProvider,
  type RefundInput,
  type RefundResult,
  type TransferInput,
  type TransferResult,
  type TransferStatus,
  type VerifyResult,
  type WebhookEvent,
} from './provider';

export type SandboxTxn = {
  amountKobo: string;
  status: 'pending' | 'success' | 'failed';
  callbackUrl: string;
  orderRef: string;
  id: string;
};

export type SandboxRefund = {
  reference: string;
  amountKobo: string;
  status: 'pending' | 'processed' | 'failed';
};

const key = (reference: string) => `sandbox:txn:${reference}`;
const refundKey = (id: string) => `sandbox:refund:${id}`;
const refundedKey = (reference: string) => `sandbox:refunded:${reference}`;
const transferKey = (reference: string) => `sandbox:transfer:${reference}`;

export type SandboxTransfer = {
  amountKobo: string;
  recipientCode: string;
  status: TransferStatus;
  transferCode: string;
};

/**
 * Local stand-in for Paystack (development and tests only). It keeps its own
 * transaction records, hosts a payment page, and signs webhooks the same way,
 * so the rest of the system can't tell the difference.
 */
const SANDBOX_BANKS: Bank[] = [
  { code: '044', name: 'Access Bank' },
  { code: '011', name: 'First Bank of Nigeria' },
  { code: '070', name: 'Fidelity Bank' },
  { code: '058', name: 'Guaranty Trust Bank' },
  { code: '50211', name: 'Kuda Bank' },
  { code: '50515', name: 'Moniepoint MFB' },
  { code: '999992', name: 'OPay Digital Services Limited (OPay)' },
  { code: '999991', name: 'PalmPay' },
  { code: '232', name: 'Sterling Bank' },
  { code: '033', name: 'United Bank For Africa' },
  { code: '035', name: 'Wema Bank' },
  { code: '057', name: 'Zenith Bank' },
];

export class SandboxProvider implements PaymentProvider {
  readonly name = 'sandbox';

  constructor(
    private readonly redis: RedisService,
    private readonly secret: string,
    private readonly publicApiUrl: string,
  ) {}

  async initialize(input: InitializeInput) {
    const txn: SandboxTxn = {
      amountKobo: input.amountKobo.toString(),
      status: 'pending',
      callbackUrl: input.callbackUrl,
      orderRef: input.metadata.orderRef ?? '',
      id: randomToken(8),
    };
    await this.redis.client.set(
      key(input.reference),
      JSON.stringify(txn),
      'EX',
      86_400,
    );
    return {
      authorizationUrl: `${this.publicApiUrl}/api/v1/dev/payments/sandbox/${encodeURIComponent(input.reference)}`,
    };
  }

  async load(reference: string): Promise<SandboxTxn> {
    const raw = await this.redis.client.get(key(reference));
    if (!raw) throw new NotFoundException('Unknown sandbox transaction');
    return JSON.parse(raw) as SandboxTxn;
  }

  async save(reference: string, txn: SandboxTxn) {
    await this.redis.client.set(key(reference), JSON.stringify(txn), 'KEEPTTL');
  }

  async verify(reference: string): Promise<VerifyResult> {
    const txn = await this.load(reference);
    return {
      status: txn.status,
      amountKobo: BigInt(txn.amountKobo),
      currency: 'NGN',
      paidAt: txn.status === 'success' ? new Date() : undefined,
    };
  }

  /** Like Paystack: only successful payments, never more than what's left. */
  async refund(input: RefundInput): Promise<RefundResult> {
    const raw = await this.redis.client.get(key(input.reference));
    const txn = raw ? (JSON.parse(raw) as SandboxTxn) : null;
    if (!txn || txn.status !== 'success')
      throw new ProviderError('Transaction not found or not successful', true);
    const already = BigInt(
      (await this.redis.client.get(refundedKey(input.reference))) ?? '0',
    );
    if (already + input.amountKobo > BigInt(txn.amountKobo))
      throw new ProviderError('Refund amount exceeds transaction amount', true);
    await this.redis.client.set(
      refundedKey(input.reference),
      (already + input.amountKobo).toString(),
      'EX',
      86_400,
    );
    const id = `SBR-${randomToken(8)}`;
    const refund: SandboxRefund = {
      reference: input.reference,
      amountKobo: input.amountKobo.toString(),
      status: 'pending',
    };
    await this.redis.client.set(
      refundKey(id),
      JSON.stringify(refund),
      'EX',
      86_400,
    );
    return this.refundResult(id, refund);
  }

  async loadRefund(id: string): Promise<SandboxRefund> {
    const raw = await this.redis.client.get(refundKey(id));
    if (!raw) throw new ProviderError('Refund not found', true);
    return JSON.parse(raw) as SandboxRefund;
  }

  async saveRefund(id: string, refund: SandboxRefund) {
    await this.redis.client.set(
      refundKey(id),
      JSON.stringify(refund),
      'KEEPTTL',
    );
  }

  async fetchRefund(providerRef: string): Promise<RefundResult> {
    return this.refundResult(providerRef, await this.loadRefund(providerRef));
  }

  /** A few real Nigerian banks with their CBN/NIP codes, for testing payout accounts. */
  listBanks(): Promise<Bank[]> {
    return Promise.resolve(SANDBOX_BANKS);
  }

  /** Any 10 digits resolve to a test name, except 0000000000 (not found). */
  resolveAccount(accountNumber: string, bankCode: string) {
    if (
      !/^\d{10}$/.test(accountNumber) ||
      accountNumber === '0000000000' ||
      !SANDBOX_BANKS.some((b) => b.code === bankCode)
    )
      return Promise.reject(
        new ProviderError('Could not resolve account name', true),
      );
    return Promise.resolve({
      accountName: `SANDBOX ACCOUNT ${accountNumber.slice(-4)}`,
    });
  }

  /** Recipients are just the account, encoded; 0000000000 can't receive. */
  createRecipient(input: {
    name: string;
    accountNumber: string;
    bankCode: string;
  }) {
    if (input.accountNumber === '0000000000')
      return Promise.reject(new ProviderError('Invalid account', true));
    return Promise.resolve({
      recipientCode: `RCP_sandbox_${input.bankCode}_${input.accountNumber}`,
    });
  }

  /**
   * Transfers start pending, like Paystack's; complete them with
   * POST /dev/payments/sandbox/transfers/:reference. Amounts ending in 13 kobo
   * fail at once (to test refusals); references are unique, as with Paystack.
   */
  async transfer(input: TransferInput): Promise<TransferResult> {
    if (!/^RCP_/.test(input.recipientCode))
      throw new ProviderError('Unknown recipient', true);
    if (input.amountKobo % 100n === 13n)
      throw new ProviderError('Insufficient balance', true);
    const t: SandboxTransfer = {
      amountKobo: input.amountKobo.toString(),
      recipientCode: input.recipientCode,
      status: 'pending',
      transferCode: `TRF_${randomToken(8)}`,
    };
    const created = await this.redis.client.set(
      transferKey(input.reference),
      JSON.stringify(t),
      'EX',
      7 * 86_400,
      'NX',
    );
    if (!created) throw new ProviderError('Duplicate transfer reference', true);
    return { status: t.status, transferCode: t.transferCode };
  }

  async loadTransfer(reference: string): Promise<SandboxTransfer> {
    const raw = await this.redis.client.get(transferKey(reference));
    if (!raw) throw new ProviderError('Transfer not found', true);
    return JSON.parse(raw) as SandboxTransfer;
  }

  async saveTransfer(reference: string, t: SandboxTransfer) {
    await this.redis.client.set(
      transferKey(reference),
      JSON.stringify(t),
      'KEEPTTL',
    );
  }

  async verifyTransfer(reference: string): Promise<TransferResult> {
    const t = await this.loadTransfer(reference);
    return { status: t.status, transferCode: t.transferCode };
  }

  /** A signed transfer webhook shaped like Paystack's. */
  signedTransferWebhook(reference: string, t: SandboxTransfer) {
    const body = JSON.stringify({
      event: `transfer.${t.status}`,
      data: {
        reference,
        transfer_code: t.transferCode,
        amount: Number(t.amountKobo),
        status: t.status,
      },
    });
    return { body, signature: this.sign(body) };
  }

  private refundResult(id: string, r: SandboxRefund): RefundResult {
    return {
      providerRef: id,
      status:
        r.status === 'processed'
          ? 'succeeded'
          : r.status === 'failed'
            ? 'failed'
            : 'pending',
      amountKobo: BigInt(r.amountKobo),
    };
  }

  /** A signed refund webhook shaped like Paystack's. */
  signedRefundWebhook(id: string, r: SandboxRefund) {
    const body = JSON.stringify({
      event: `refund.${r.status}`,
      data: {
        status: r.status,
        transaction_reference: r.reference,
        refund_reference: id,
        amount: Number(r.amountKobo),
        currency: 'NGN',
      },
    });
    return { body, signature: this.sign(body) };
  }

  /** Builds a signed webhook exactly as the provider would send it. */
  signedWebhook(reference: string, txn: SandboxTxn) {
    const body = JSON.stringify({
      event: txn.status === 'success' ? 'charge.success' : 'charge.failed',
      data: {
        id: txn.id,
        reference,
        amount: Number(txn.amountKobo),
        currency: 'NGN',
        status: txn.status,
      },
    });
    return { body, signature: this.sign(body) };
  }

  sign(body: string | Buffer) {
    return createHmac('sha512', this.secret).update(body).digest('hex');
  }

  verifySignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ) {
    const sig = headers['x-sandbox-signature'];
    if (typeof sig !== 'string' || !/^[a-f0-9]{128}$/.test(sig)) return false;
    return timingSafeEqual(Buffer.from(sig), Buffer.from(this.sign(rawBody)));
  }

  parseWebhook(body: unknown): WebhookEvent {
    const b = body as {
      event?: string;
      data?: {
        id?: string;
        reference?: string;
        transaction_reference?: string;
        refund_reference?: string;
      };
    };
    if (b.event?.startsWith('transfer.'))
      return {
        eventId: `${b.event}:${b.data?.reference ?? 'none'}`,
        type: 'transfer.update',
        reference: b.data?.reference ?? null,
      };
    if (b.event?.startsWith('refund.'))
      return {
        eventId: `${b.event}:${b.data?.refund_reference ?? 'none'}`,
        type: 'refund.update',
        reference: b.data?.transaction_reference ?? null,
      };
    const type =
      b.event === 'charge.success'
        ? 'charge.success'
        : b.event === 'charge.failed'
          ? 'charge.failed'
          : 'other';
    return {
      eventId: `${b.event ?? 'unknown'}:${b.data?.id ?? 'none'}`,
      type,
      reference: b.data?.reference ?? null,
    };
  }
}
