import { ServiceUnavailableException } from '@nestjs/common';
import type { PaymentMethod } from '@prisma/client';

export type InitializeInput = {
  reference: string;
  amountKobo: bigint;
  email: string;
  method: PaymentMethod;
  callbackUrl: string;
  metadata: Record<string, string>;
};

export type VerifyResult = {
  status: 'success' | 'failed' | 'pending';
  amountKobo: bigint;
  currency: string;
  paidAt?: Date;
};

export type RefundInput = {
  /** The original payment's transaction reference. */
  reference: string;
  amountKobo: bigint;
  customerNote: string;
  merchantNote: string;
};

export type RefundResult = {
  providerRef: string;
  status: 'pending' | 'succeeded' | 'failed';
  amountKobo: bigint;
};

export type WebhookEvent = {
  /** Unique per event, used to process each webhook once. */
  eventId: string;
  type:
    | 'charge.success'
    | 'charge.failed'
    | 'refund.update'
    | 'transfer.update'
    | 'other';
  /** Transaction reference (for refund events, the refunded payment's; for transfers, the payout's). */
  reference: string | null;
};

/**
 * A provider call failed. `rejected` means the provider answered and refused,
 * so nothing was created and retrying is safe. Otherwise (timeout, network,
 * 5xx) the outcome is unknown: the request may have taken effect.
 */
export class ProviderError extends ServiceUnavailableException {
  constructor(
    message: string,
    readonly rejected: boolean,
  ) {
    super(message);
  }
}

/** A payment provider (PRD §11.2). Paystack in production; a sandbox locally. */
export interface PaymentProvider {
  readonly name: string;
  initialize(input: InitializeInput): Promise<{ authorizationUrl: string }>;
  /** Server-to-server check; the only thing trusted to mark an order paid. */
  verify(reference: string): Promise<VerifyResult>;
  verifySignature(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): boolean;
  parseWebhook(body: unknown): WebhookEvent;
  /** Refunds part or all of a successful payment. */
  refund(input: RefundInput): Promise<RefundResult>;
  /** Server-to-server status check; the only thing trusted to mark a refund done. */
  fetchRefund(providerRef: string): Promise<RefundResult>;
  /** Nigerian banks that can receive payouts. */
  listBanks(): Promise<Bank[]>;
  /**
   * The account holder's name for an account number at a bank (Paystack
   * "resolve account"), so merchants confirm they typed the right account.
   * Throws ProviderError (rejected) when no such account exists.
   */
  resolveAccount(
    accountNumber: string,
    bankCode: string,
  ): Promise<{ accountName: string }>;
  /** Registers a bank account to send transfers to (Paystack "transfer recipient"). */
  createRecipient(input: {
    name: string;
    accountNumber: string;
    bankCode: string;
  }): Promise<{ recipientCode: string }>;
  /** Sends money from the WakaTrade balance to a recipient. */
  transfer(input: TransferInput): Promise<TransferResult>;
  /** Server-to-server status check; the only thing trusted to mark a payout paid. */
  verifyTransfer(reference: string): Promise<TransferResult>;
}

export type Bank = { code: string; name: string };

export type TransferInput = {
  /** Our unique reference (the payout ref, lower case). */
  reference: string;
  amountKobo: bigint;
  recipientCode: string;
  reason: string;
};

/**
 * Paystack transfer states, simplified. `otp` means the Paystack account still
 * requires an OTP for transfers, which must be switched off for API payouts.
 */
export type TransferStatus =
  'success' | 'pending' | 'failed' | 'reversed' | 'otp';

export type TransferResult = {
  status: TransferStatus;
  transferCode: string | null;
  reason?: string;
};

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

/** Paystack `channels` for each checkout payment method. */
export const CHANNELS: Record<PaymentMethod, string[]> = {
  CARD: ['card'],
  TRANSFER: ['bank_transfer'],
  USSD: ['ussd'],
};
