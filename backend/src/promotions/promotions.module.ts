import { Module } from '@nestjs/common';
import {
  MerchantPromotionsController,
  StorePromotionsController,
} from './promotions.controller';
import { PromotionsService } from './promotions.service';

@Module({
  controllers: [MerchantPromotionsController, StorePromotionsController],
  providers: [PromotionsService],
  exports: [PromotionsService],
})
export class PromotionsModule {}
