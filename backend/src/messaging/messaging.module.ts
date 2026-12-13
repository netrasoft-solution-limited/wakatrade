import {
  Controller,
  Get,
  Global,
  Module,
  NotFoundException,
  Query,
} from '@nestjs/common';
import { EmailService } from './email.service';
import { MessagingService } from './messaging.service';
import { NotificationsService } from './notifications.service';
import { OrderNotifier } from './order-notifier.service';
import { devHelpersEnabled } from '../config/env';

/**
 * Development and tests only: read the emails sent to an address, so codes can
 * be used without a real inbox. Never registered on a hosted site.
 */
@Controller('dev/email')
export class EmailDevController {
  constructor(private readonly email: EmailService) {}

  @Get('messages')
  async messages(
    @Query('email') email: string,
    @Query('limit') limit?: string,
  ) {
    if (!email || !/^[^\s@]+@[^\s@]+$/.test(email))
      throw new NotFoundException();
    const rows = await this.email.history(
      email,
      Math.min(100, Math.max(1, Number(limit) || 10)),
    );
    return rows.map((m) => ({
      at: m.createdAt,
      kind: m.kind,
      status: m.status,
      body: m.body,
    }));
  }
}

@Global()
@Module({
  controllers: devHelpersEnabled() ? [EmailDevController] : [],
  providers: [
    MessagingService,
    OrderNotifier,
    EmailService,
    NotificationsService,
  ],
  exports: [
    MessagingService,
    OrderNotifier,
    EmailService,
    NotificationsService,
  ],
})
export class MessagingModule {}
