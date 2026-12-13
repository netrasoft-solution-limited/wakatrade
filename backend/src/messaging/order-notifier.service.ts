import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from './email.service';
import { MessagingService } from './messaging.service';
import {
  NotificationsService,
  type InAppNotice,
} from './notifications.service';

/**
 * Order updates to customers and merchants over WhatsApp (PRD §15). Always best
 * effort: it is called after the change is committed, and a failed message is
 * logged, never thrown, so it can't undo or block an order change.
 */
@Injectable()
export class OrderNotifier {
  private readonly logger = new Logger(OrderNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Sends only if the customer opted in to WhatsApp updates at checkout. */
  async customer(orderId: string, text: string) {
    try {
      const order = await this.prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { contactPhone: true, whatsappUpdates: true },
      });
      if (!order.whatsappUpdates) return;
      await this.messaging.sendWhatsApp(order.contactPhone, {
        kind: 'text',
        text,
      });
    } catch (e) {
      this.logger.warn(
        `Customer update for order ${orderId} not sent: ${String(e)}`,
      );
    }
  }

  /**
   * Every team member of the store: by WhatsApp if they have a phone number on
   * file, otherwise by email (sellers can sign up with just an email); with
   * `inApp`, also a Seller Centre notification for every team member.
   */
  async merchant(merchantId: string, text: string, inApp?: InAppNotice) {
    if (inApp)
      await this.notifications.toStore(merchantId, {
        ...inApp,
        body: inApp.body ?? text,
      });
    try {
      const members = await this.prisma.merchantMember.findMany({
        where: { merchantId },
        select: { user: { select: { phone: true, email: true, name: true } } },
      });
      const link = inApp?.link
        ? `${this.config.get('WEB_URL', { infer: true })}${inApp.link}`
        : null;
      for (const m of members) {
        if (m.user.phone)
          await this.messaging.sendWhatsApp(m.user.phone, {
            kind: 'text',
            text,
          });
        else if (m.user.email)
          await this.email.send({
            to: m.user.email,
            subject: inApp?.title ?? 'An update from WakaTrade',
            kind: `store_alert:${inApp?.kind ?? 'update'}`.slice(0, 60),
            text: `Hi ${m.user.name.split(' ')[0]},\n\n${text}${link ? `\n\nOpen it in Seller Centre:\n${link}` : ''}`,
          });
      }
    } catch (e) {
      this.logger.warn(
        `Merchant alert for ${merchantId} not sent: ${String(e)}`,
      );
    }
  }
}
