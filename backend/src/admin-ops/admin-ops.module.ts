import { Module } from '@nestjs/common';
import { CheckoutModule } from '../checkout/checkout.controller';
import { PaymentsModule } from '../payments/payments.controller';
import { AdminPayoutsController } from './admin-payouts.controller';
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
  imports: [CheckoutModule, PaymentsModule],
  controllers: [
    AdminOrdersController,
    AdminPaymentsController,
    AdminCustomersController,
    AdminCommissionController,
    MerchantCommissionController,
    AdminPayoutsController,
  ],
})
export class AdminOpsModule {}
