import { Global, Module } from '@nestjs/common';
import { MessagingService } from './messaging.service';
import { OrderNotifier } from './order-notifier.service';

@Global()
@Module({
  providers: [MessagingService, OrderNotifier],
  exports: [MessagingService, OrderNotifier],
})
export class MessagingModule {}
