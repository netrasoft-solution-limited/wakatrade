import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { CatalogueModule } from './catalogue/catalogue.controller';
import { CartModule } from './cart/cart.controller';
import { CheckoutModule } from './checkout/checkout.controller';
import { FulfilmentModule } from './fulfilment/fulfilment.controller';
import { PaymentsModule } from './payments/payments.controller';
import { ProductsModule } from './products/products.controller';
import { validateEnv } from './config/env';
import { HealthController } from './health/health.controller';
import { SiteController } from './health/site.controller';
import { MerchantsModule } from './merchants/merchants.controller';
import { MessagesModule } from './messages/messages.module';
import { ReviewsModule } from './reviews/reviews.module';
import { SupportModule } from './support/support.module';
import { AdminTeamModule } from './admin-team/admin-team.module';
import { StorageModule } from './storage/storage.module';
import { AdminOpsModule } from './admin-ops/admin-ops.module';
import { MessagingModule } from './messaging/messaging.module';
import { PrismaModule } from './prisma/prisma.service';
import { RedisModule } from './redis/redis.service';
import { WhatsAppModule } from './whatsapp/whatsapp.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    PrismaModule,
    RedisModule,
    MessagingModule,
    AuthModule,
    CatalogueModule,
    CartModule,
    CheckoutModule,
    PaymentsModule,
    FulfilmentModule,
    ProductsModule,
    MerchantsModule,
    MessagesModule,
    ReviewsModule,
    SupportModule,
    AdminTeamModule,
    StorageModule,
    AdminOpsModule,
    WhatsAppModule,
  ],
  controllers: [HealthController, SiteController],
})
export class AppModule {}
