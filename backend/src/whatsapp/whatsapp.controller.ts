import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Module,
  NotFoundException,
  Post,
  Query,
  Req,
  UnauthorizedException,
  type RawBodyRequest,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { Request } from 'express';
import type { Env } from '../config/env';
import { hmacSha256Hex, randomToken, safeEqual } from '../common/crypto';
import { normaliseNgMobile } from '../common/phone';
import { AgentModule } from '../agent/agent.module';
import { MessagingService } from '../messaging/messaging.service';
import {
  WhatsAppInboundService,
  type WhatsAppWebhookPayload,
} from './whatsapp-inbound.service';

/** Meta WhatsApp Cloud API webhook (PRD §7.1). */
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly inbound: WhatsAppInboundService,
  ) {}

  /** Subscription handshake: Meta sends our verify token and expects the challenge back. */
  @Get()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    const expected = this.config.get('WHATSAPP_VERIFY_TOKEN', { infer: true });
    if (mode !== 'subscribe' || !token || !safeEqual(token, expected))
      throw new ForbiddenException();
    return challenge;
  }

  /** Inbound messages. Rejected unless signed with our app secret (X-Hub-Signature-256). */
  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    const raw = req.rawBody;
    const secret = this.config.get('WHATSAPP_APP_SECRET', { infer: true });
    const expected = raw ? `sha256=${hmacSha256Hex(secret, raw)}` : '';
    if (!raw || !signature || !safeEqual(signature, expected))
      throw new UnauthorizedException('Invalid signature');
    await this.inbound.process(req.body as WhatsAppWebhookPayload, {
      background: true,
    });
    return { received: true };
  }
}

class SimulateInboundBody {
  /** Customer number in any Nigerian format, e.g. 0803 555 0142. */
  @IsString()
  @MaxLength(20)
  from!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  text?: string;

  @IsOptional()
  @Matches(/^[\w:-]{1,256}$/)
  buttonId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;
}

/**
 * Development only: pretend a customer sent a WhatsApp message, and read what the
 * bot sent back. Not registered in production (see `devControllers`).
 */
@Controller('dev/whatsapp')
export class WhatsAppDevController {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly inbound: WhatsAppInboundService,
    private readonly messaging: MessagingService,
  ) {}

  private guard() {
    if (this.config.get('NODE_ENV', { infer: true }) === 'production')
      throw new NotFoundException();
  }

  private phoneOf(input: string) {
    const phone = normaliseNgMobile(input);
    if (!phone) throw new ForbiddenException('Use a Nigerian mobile number');
    return phone;
  }

  @Post('inbound')
  @HttpCode(200)
  async simulate(@Body() body: SimulateInboundBody) {
    this.guard();
    const phone = this.phoneOf(body.from);
    const waId = phone.slice(1);
    const message =
      body.buttonId !== undefined
        ? {
            id: `wamid.SIM.${randomToken(12)}`,
            from: waId,
            type: 'interactive',
            interactive: {
              type: 'button_reply',
              button_reply: { id: body.buttonId, title: '' },
            },
          }
        : {
            id: `wamid.SIM.${randomToken(12)}`,
            from: waId,
            type: 'text',
            text: { body: body.text ?? '' },
          };
    const payload: WhatsAppWebhookPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                contacts: [{ wa_id: waId, profile: { name: body.name } }],
                messages: [message],
              },
            },
          ],
        },
      ],
    };
    return this.inbound.process(payload);
  }

  @Get('messages')
  async messages(
    @Query('phone') input: string,
    @Query('limit') limit?: string,
  ) {
    this.guard();
    const take = Math.min(200, Math.max(1, Number(limit) || 20));
    const rows = await this.messaging.history(this.phoneOf(input ?? ''), take);
    return rows.map((m) => ({
      at: m.createdAt,
      channel: m.channel,
      direction: m.direction,
      kind: m.kind,
      status: m.status,
      body: m.body,
    }));
  }
}

export const devControllers =
  process.env.NODE_ENV === 'production' ? [] : [WhatsAppDevController];

@Module({
  imports: [AgentModule],
  controllers: [WhatsAppWebhookController, ...devControllers],
  providers: [WhatsAppInboundService],
})
export class WhatsAppModule {}
