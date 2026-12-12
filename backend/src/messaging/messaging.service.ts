import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { Env } from '../config/env';
import { maskPhone } from '../common/phone';
import { PrismaService } from '../prisma/prisma.service';

export type OutboundWhatsApp =
  | { kind: 'text'; text: string }
  | { kind: 'buttons'; text: string; buttons: { id: string; title: string }[] };

/**
 * Sends WhatsApp and SMS messages and records every message in and out (PRD §7.1).
 * In `simulated` mode nothing leaves the server: outbound messages are stored with
 * status `simulated` so development and tests can read them.
 */
@Injectable()
export class MessagingService {
  private readonly logger = new Logger(MessagingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private get simulated() {
    return this.config.get('WHATSAPP_MODE', { infer: true }) === 'simulated';
  }

  /** Stores an inbound message; returns null if this provider message id was already handled. */
  async recordInbound(input: {
    providerMessageId: string;
    phone: string;
    kind: string;
    body: Prisma.InputJsonValue;
  }) {
    try {
      return await this.prisma.message.create({
        data: {
          channel: 'WHATSAPP',
          direction: 'INBOUND',
          status: 'received',
          ...input,
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        return null;
      throw e;
    }
  }

  async markInbound(
    id: string,
    status: 'processed' | 'ignored' | 'failed',
    error?: string,
  ) {
    await this.prisma.message.update({
      where: { id },
      data: { status, error },
    });
  }

  async sendWhatsApp(phone: string, message: OutboundWhatsApp) {
    if (!this.simulated) {
      // Cloud API sending is added when Meta access is configured (PRD §25 #3).
      await this.prisma.message.create({
        data: {
          channel: 'WHATSAPP',
          direction: 'OUTBOUND',
          phone,
          kind: message.kind,
          body: message,
          status: 'failed',
          error: 'Cloud API sender not configured',
        },
      });
      throw new ServiceUnavailableException(
        'WhatsApp sending is not configured',
      );
    }
    this.logger.log(
      `[simulated WhatsApp → ${maskPhone(phone)}] ${message.text}`,
    );
    return this.prisma.message.create({
      data: {
        channel: 'WHATSAPP',
        direction: 'OUTBOUND',
        phone,
        kind: message.kind,
        body: message,
        status: 'simulated',
      },
    });
  }

  async sendSms(phone: string, text: string, kind = 'text') {
    if (!this.simulated) {
      // An SMS provider is chosen later; until then SMS only works in simulated mode.
      throw new ServiceUnavailableException('SMS sending is not configured');
    }
    this.logger.log(`[simulated SMS → ${maskPhone(phone)}] (${kind})`);
    return this.prisma.message.create({
      data: {
        channel: 'SMS',
        direction: 'OUTBOUND',
        phone,
        kind,
        body: { text },
        status: 'simulated',
      },
    });
  }

  /** Development only: messages exchanged with a number, newest first. */
  history(phone: string, take = 20) {
    return this.prisma.message.findMany({
      where: { phone },
      orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
      take,
    });
  }
}
