import { Global, Module } from '@nestjs/common';
import { RateLimiter } from '../common/rate-limit';
import { AuthController } from './auth.controller';
import { AuthGuard } from './guards';
import { SessionService } from './session.service';
import { EmailCodeService } from './email-code.service';
import { SmsOtpService } from './sms-otp.service';
import { UsersService } from './users.service';
import { WhatsAppLoginService } from './whatsapp-login.service';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    SessionService,
    UsersService,
    WhatsAppLoginService,
    SmsOtpService,
    EmailCodeService,
    AuthGuard,
    RateLimiter,
  ],
  exports: [
    SessionService,
    EmailCodeService,
    UsersService,
    WhatsAppLoginService,
    AuthGuard,
    RateLimiter,
  ],
})
export class AuthModule {}
