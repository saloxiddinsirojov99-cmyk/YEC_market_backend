import { Module } from '@nestjs/common';
import { TelegrafModule } from 'nestjs-telegraf';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TelegramUpdate } from './telegram.update';
import { TelegramService } from './telegram.service';
import { TelegramWebhookController } from './telegram-webhook.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { CarpetsModule } from '../carpets/carpets.module';
import { CartModule } from '../cart/cart.module';
import { AiModule } from '../ai/ai.module';
import { BaskoModule } from '../basko/basko.module';
import { TelegramSellerService } from './telegram-seller.service';

@Module({
  controllers: [TelegramWebhookController],
  imports: [
    TelegrafModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => {
        const isProduction =
          configService.get<string>('NODE_ENV') === 'production';
        const token = configService.get<string>('TELEGRAM_BOT_TOKEN');
        const enabled =
          configService.get<string>(
            'TELEGRAM_ENABLED',
            isProduction ? 'true' : 'false',
          ) === 'true';
        const allowLaunch =
          configService.get<string>(
            'TELEGRAM_LAUNCH',
            isProduction ? 'true' : 'false',
          ) === 'true';

        if (!enabled || !token) {
          return {
            token: token || 'NO_TOKEN',
            launchOptions: false,
          };
        }

        // Managed launch: always false here so TelegramService can handle lifecycle,
        // retry on 409 Conflict during rolling deploys, and shutdown gracefully.
        return {
          token,
          launchOptions: false,
        };
      },
      inject: [ConfigService],
    }),
    PrismaModule,
    CarpetsModule,
    CartModule,
    AiModule,
    BaskoModule,
  ],
  providers: [TelegramUpdate, TelegramService, TelegramSellerService],
  exports: [TelegramService, TelegramSellerService],
})
export class TelegramModule {}
