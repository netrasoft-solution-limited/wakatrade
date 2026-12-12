import { Module } from '@nestjs/common';
import { CheckoutModule } from '../checkout/checkout.controller';
import {
  AdminCommissionController,
  MerchantCommissionController,
} from './admin-commission.controller';
import { AdminCustomersController } from './admin-customers.controller';
import {
  AdminOrdersController,
  AdminPaymentsController,
} from './admin-orders.controller';

/** Admin operations: order and payment lookup, customer restrictions. */
@Module({
  imports: [CheckoutModule],
  controllers: [
    AdminOrdersController,
    AdminPaymentsController,
    AdminCustomersController,
    AdminCommissionController,
    MerchantCommissionController,
  ],
})
export class AdminOpsModule {}
