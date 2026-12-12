import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Module,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsIn } from 'class-validator';
import type { Request, Response } from 'express';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import type { Env } from '../config/env';
import { RedisService } from '../redis/redis.service';
import { AdminRefundsController } from './admin-refunds.controller';
import { PaymentsService } from './payments.service';
import { RefundSweepService } from './refund-sweep.service';
import { RefundsService } from './refunds.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from './provider';
import { PaystackProvider } from './paystack.provider';
import { PayoutsService } from './payouts.service';
import { SandboxProvider } from './sandbox.provider';

const REF = /^WT-\d{6}-[A-Z0-9]{4,8}$/;
const PAY_REF = /^WTP-[A-Za-z0-9_-]{8,40}$/;

@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Start paying for an order; returns the provider's hosted payment page. */
  @Post('orders/:ref/payments')
  @UseGuards(AuthGuard)
  @Roles('CUSTOMER')
  start(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    if (!REF.test(ref))
      throw new BadRequestException('Invalid order reference');
    return this.payments.initialize(user.id, ref);
  }

  /** Called when the customer returns from the payment page; checks with the provider. */
  @Post('orders/:ref/payments/verify')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @Roles('CUSTOMER')
  verify(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    if (!REF.test(ref))
      throw new BadRequestException('Invalid order reference');
    return this.payments.verifyLatest(user.id, ref);
  }

  /** Provider webhooks, e.g. /webhooks/payments/paystack. */
  @Post('webhooks/payments/:provider')
  @HttpCode(200)
  webhook(
    @Param('provider') provider: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.payments.handleWebhook(
      provider,
      req.rawBody,
      headers,
      req.body,
    );
  }
}

class SandboxTransferBody {
  @IsIn(['success', 'failed', 'reversed'])
  outcome!: 'success' | 'failed' | 'reversed';
}

class SandboxRefundBody {
  @IsIn(['processed', 'failed'])
  outcome!: 'processed' | 'failed';
}

class SandboxOutcomeBody {
  @IsIn(['success', 'failed'])
  outcome!: 'success' | 'failed';
}

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:48px auto;padding:0 16px;color:#1f2a37}
.box{border:2px dashed #c9d6df;border-radius:8px;padding:20px}button{font:inherit;padding:10px 16px;border-radius:6px;border:1px solid #1f2a37;cursor:pointer;margin-right:8px}
.ok{background:#15803d;color:#fff;border-color:#15803d}small{color:#555}</style></head><body>${body}</body></html>`;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Development only: the sandbox provider's hosted payment page and a JSON hook for
 * tests. Completing a payment sends a signed webhook through the real webhook path.
 */
@Controller('dev/payments/sandbox')
export class SandboxPaymentsController {
  constructor(
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly payments: PaymentsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private sandbox(): SandboxProvider {
    if (
      this.config.get('NODE_ENV', { infer: true }) === 'production' ||
      !(this.provider instanceof SandboxProvider)
    ) {
      throw new NotFoundException();
    }
    return this.provider;
  }

  /** Completes a sandbox refund and delivers the signed refund webhook, like Paystack would. */
  @Post('refunds/:id')
  @HttpCode(200)
  async completeRefund(
    @Param('id') id: string,
    @Body() body: SandboxRefundBody,
  ) {
    if (!/^SBR-[A-Za-z0-9_-]{8,40}$/.test(id)) throw new BadRequestException();
    const sandbox = this.sandbox();
    const refund = await sandbox.loadRefund(id);
    if (refund.status === 'pending') {
      refund.status = body.outcome;
      await sandbox.saveRefund(id, refund);
    }
    const hook = sandbox.signedRefundWebhook(id, refund);
    const result = await this.payments.handleWebhook(
      'sandbox',
      Buffer.from(hook.body),
      { 'x-sandbox-signature': hook.signature },
      JSON.parse(hook.body),
    );
    return { status: refund.status, webhook: result };
  }

  /** Settles a sandbox transfer (payout) and delivers the signed transfer webhook, like Paystack would. */
  @Post('transfers/:reference')
  @HttpCode(200)
  async completeTransfer(
    @Param('reference') reference: string,
    @Body() body: SandboxTransferBody,
  ) {
    if (!/^[a-z0-9_-]{16,50}$/.test(reference)) throw new BadRequestException();
    const sandbox = this.sandbox();
    const t = await sandbox.loadTransfer(reference);
    if (
      t.status === 'pending' ||
      (t.status === 'success' && body.outcome === 'reversed')
    ) {
      t.status = body.outcome;
      await sandbox.saveTransfer(reference, t);
    }
    const hook = sandbox.signedTransferWebhook(reference, t);
    const result = await this.payments.handleWebhook(
      'sandbox',
      Buffer.from(hook.body),
      { 'x-sandbox-signature': hook.signature },
      JSON.parse(hook.body),
    );
    return { status: t.status, webhook: result };
  }

  @Get(':reference')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async show(@Param('reference') reference: string) {
    if (!PAY_REF.test(reference)) throw new BadRequestException();
    const txn = await this.sandbox().load(reference);
    const amount = `₦${(Number(txn.amountKobo) / 100).toLocaleString('en-NG')}`;
    const action = `/api/v1/dev/payments/sandbox/${encodeURIComponent(reference)}`;
    return page(
      'Sandbox payment',
      `<p><small>TEST PAYMENT PROVIDER · SIMULATION</small></p><div class="box"><h1>Pay ${amount}</h1><p>Order ${escapeHtml(txn.orderRef)}</p>
       ${txn.status === 'pending' ? `<form method="post" action="${action}"><button class="ok" name="outcome" value="success">Approve payment</button><button name="outcome" value="failed">Decline</button></form>` : `<p>This payment is already <b>${txn.status}</b>.</p>`}</div>
       <p><small>In production this page is Paystack’s secure checkout.</small></p>`,
    );
  }

  @Post(':reference')
  async complete(
    @Param('reference') reference: string,
    @Body() body: SandboxOutcomeBody,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (!PAY_REF.test(reference)) throw new BadRequestException();
    const sandbox = this.sandbox();
    const txn = await sandbox.load(reference);
    if (txn.status === 'pending') {
      txn.status = body.outcome;
      await sandbox.save(reference, txn);
    }
    // Deliver the webhook through the same verification path as a real provider.
    const hook = sandbox.signedWebhook(reference, txn);
    const result = await this.payments.handleWebhook(
      'sandbox',
      Buffer.from(hook.body),
      { 'x-sandbox-signature': hook.signature },
      JSON.parse(hook.body),
    );

    const wantsHtml = (req.headers['content-type'] ?? '').includes(
      'application/x-www-form-urlencoded',
    );
    if (wantsHtml) return res.redirect(303, txn.callbackUrl);
    return res.status(200).json({ status: txn.status, webhook: result });
  }
}

@Module({
  controllers: [
    PaymentsController,
    AdminRefundsController,
    ...(process.env.NODE_ENV === 'production'
      ? []
      : [SandboxPaymentsController]),
  ],
  providers: [
    PaymentsService,
    RefundsService,
    RefundSweepService,
    PayoutsService,
    {
      provide: PAYMENT_PROVIDER,
      inject: [ConfigService, RedisService],
      useFactory: (
        config: ConfigService<Env, true>,
        redis: RedisService,
      ): PaymentProvider =>
        config.get('PAYMENT_PROVIDER', { infer: true }) === 'paystack'
          ? new PaystackProvider(
              config.get('PAYSTACK_SECRET_KEY', { infer: true }),
              config.get('PAYSTACK_BASE_URL', { infer: true }),
            )
          : new SandboxProvider(
              redis,
              config.get('SANDBOX_PAYMENT_SECRET', { infer: true }),
              config.get('PUBLIC_API_URL', { infer: true }),
            ),
    },
  ],
  exports: [
    PaymentsService,
    RefundsService,
    RefundSweepService,
    PayoutsService,
    PAYMENT_PROVIDER,
  ],
})
export class PaymentsModule {}
