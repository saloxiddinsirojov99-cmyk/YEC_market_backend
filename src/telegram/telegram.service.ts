import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectBot } from 'nestjs-telegraf';
import { Telegraf, Context } from 'telegraf';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { maskChatId } from './telegram.constants';

@Injectable()
export class TelegramService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(TelegramService.name);
  private isStopping = false;
  private isSupervisorRunning = false;
  private retryCount = 0;

  constructor(
    @InjectBot() private bot: Telegraf<Context>,
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  private activeMode: 'webhook' | 'polling' | 'disabled' = 'disabled';
  private webhookUrl: string | null = null;

  async onApplicationBootstrap() {
    const token = this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    const enabled =
      this.configService.get<string>('TELEGRAM_ENABLED', 'true') === 'true';

    if (!token || !enabled) {
      this.logger.warn(
        'Telegram bot faollashtirilmadi (token mavjud emas yoki TELEGRAM_ENABLED=false).',
      );
      this.activeMode = 'disabled';
      return;
    }

    this.setupBotMiddlewares();

    const isProduction =
      this.configService.get<string>('NODE_ENV') === 'production';
    const explicitMode = this.configService.get<string>('TELEGRAM_MODE');
    const backendUrl =
      this.configService.get<string>('BACKEND_URL') ||
      'https://yec-market-backend.onrender.com';

    // Prefer webhook on production Render environment to ensure server wake-up on updates
    const targetMode = explicitMode || (isProduction ? 'webhook' : 'polling');

    if (targetMode === 'webhook') {
      await this.startWebhookMode(backendUrl);
    } else {
      this.activeMode = 'polling';
      void this.startPollingSupervisor();
    }
  }

  /**
   * Returns current bot health info for status/health endpoints.
   */
  getHealthInfo() {
    return {
      activeMode: this.activeMode,
      webhookUrl: this.webhookUrl,
      isStopping: this.isStopping,
      isSupervisorRunning: this.isSupervisorRunning,
    };
  }

  /**
   * Processes an incoming webhook update safely from TelegramWebhookController.
   */
  async handleWebhookUpdate(update: any, secretToken?: string) {
    if (!update) return;

    const expectedSecret = this.configService.get<string>(
      'TELEGRAM_WEBHOOK_SECRET',
    );
    if (expectedSecret && secretToken && secretToken !== expectedSecret) {
      this.logger.warn(
        '⚠️ Telegram webhook secret token mos kelmadi, update rad etildi.',
      );
      return;
    }

    try {
      await this.bot.handleUpdate(update);
    } catch (err: any) {
      this.logger.error(
        `Telegram handleUpdate xatosi: ${err?.message || err}`,
      );
    }
  }

  private async startWebhookMode(backendUrl: string) {
    try {
      const cleanBase = backendUrl.trim().replace(/\/+$/, '');
      const url = `${cleanBase}/api/v1/telegram/webhook`;
      this.logger.log(`🌐 Telegram Webhook o'rnatilmoqda: ${url}...`);

      const secretToken = this.configService.get<string>(
        'TELEGRAM_WEBHOOK_SECRET',
      );

      await this.bot.telegram.setWebhook(url, {
        allowed_updates: [
          'message',
          'edited_message',
          'callback_query',
          'inline_query',
          'chosen_inline_result',
        ],
        drop_pending_updates: false,
        secret_token: secretToken || undefined,
      });

      this.activeMode = 'webhook';
      this.webhookUrl = url;
      this.logger.log(`✅ Telegram Webhook muvaffaqiyatli faollashtirildi: ${url}`);
    } catch (err: any) {
      this.logger.error(
        `❌ Telegram setWebhook muvaffaqiyatsiz bo'ldi: ${err?.message || err}. Polling rejimiga o'tilmoqda...`,
      );
      this.activeMode = 'polling';
      void this.startPollingSupervisor();
    }
  }

  async onModuleDestroy() {
    this.isStopping = true;
    this.logger.log('🛑 Telegram bot to\'xtatilmoqda (Graceful Shutdown)...');
    try {
      if ((this.bot as any).polling) {
        (this.bot as any).polling.stop();
        (this.bot as any).polling = undefined;
      }
      this.bot.stop('SIGTERM');
      this.logger.log('✅ Telegram bot to\'xtatildi va resurslar bo\'shatildi.');
    } catch (e: any) {
      this.logger.debug(`Bot stop notice: ${e?.message}`);
    }
  }

  private setupBotMiddlewares() {
    // 1. Safe update logger middleware with timing and error isolation
    this.bot.use(async (ctx, next) => {
      const start = Date.now();
      const updateType = ctx.updateType || 'unknown';
      const rawChatId = ctx.chat?.id;
      const masked = maskChatId(rawChatId);
      const textPreview = (
        (ctx as any).message?.text ||
        (ctx as any).callbackQuery?.data ||
        ''
      )
        .slice(0, 50)
        .replace(/\n/g, ' ');

      this.logger.log(
        `📥 [Update] ${updateType} | chat=${masked} | query="${textPreview}"`,
      );

      try {
        await next();
        const duration = Date.now() - start;
        this.logger.log(
          `✅ [Success] ${updateType} | chat=${masked} | (${duration}ms)`,
        );
      } catch (err: any) {
        const duration = Date.now() - start;
        this.logger.error(
          `❌ [Handler Error] ${updateType} | chat=${masked} | (${duration}ms): ${err?.message || err}`,
        );

        // Send friendly user-facing fallback so user is never ignored
        if (rawChatId) {
          try {
            await ctx.reply(
              "⚠️ So'rovingizni bajarishda texnik xatolik yuz berdi. Iltimos, qayta urinib ko'ring yoki /start bosing.",
            );
          } catch (replyErr: any) {
            this.logger.error(
              `Fallback javob yuborishda xatolik (${masked}): ${replyErr?.message}`,
            );
          }
        }
      }
    });

    // 2. Global Telegraf error handler
    this.bot.catch((err: any, ctx: Context) => {
      const masked = maskChatId(ctx.chat?.id);
      this.logger.error(
        `⚠️ Telegraf global xatosi [chat=${masked}]: ${err?.message || err}`,
      );
    });
  }

  private async startPollingSupervisor() {
    if (this.isSupervisorRunning) return;
    this.isSupervisorRunning = true;

    // Clear any dangling webhook first (without dropping updates)
    try {
      await this.bot.telegram.deleteWebhook({ drop_pending_updates: false });
      this.logger.log('✅ Telegram webhook tozalandi (drop_pending_updates: false)');
    } catch (e: any) {
      this.logger.warn(`deleteWebhook ogohlantirish: ${e?.message}`);
    }

    while (!this.isStopping) {
      try {
        this.logger.log('🔄 Telegram polling ishga tushirilmoqda...');

        // Cleanup any previous polling state
        try {
          if ((this.bot as any).polling) {
            (this.bot as any).polling.stop();
            (this.bot as any).polling = undefined;
          }
        } catch {}

        await this.bot.launch({
          dropPendingUpdates: false,
          allowedUpdates: [
            'message',
            'edited_message',
            'callback_query',
            'inline_query',
            'chosen_inline_result',
          ],
        });

        this.logger.log('🛑 Telegram polling normal yakunlandi.');
        if (this.isStopping) break;
      } catch (err: any) {
        if (this.isStopping) {
          this.logger.log('🛑 Telegram polling to\'xtatildi (shutdown).');
          break;
        }

        const msg = String(err?.message || err);
        const isConflict = msg.includes('409') || msg.includes('Conflict');

        if (isConflict) {
          this.retryCount++;
          this.logger.warn(
            `⚠️ [Telegram 409 Conflict]: Boshqa konteyner (oldingi deploy) hali yopilmagan. 5 soniyadan keyin qayta ulanish (urinish #${this.retryCount})...`,
          );
          await this.delay(5000);
        } else {
          this.logger.error(
            `❌ [Telegram Polling Error]: ${msg}. 5 soniyadan keyin qayta ishga tushiriladi...`,
          );
          await this.delay(5000);
        }
      }
    }

    this.isSupervisorRunning = false;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Safely sends a text message with HTML parse_mode, falling back to plain text
   * if HTML parsing fails or Telegram rejects the formatting.
   * Protects against Telegram 4096-char overflow and 429 rate limit.
   */
  async sendMessageSafe(
    chatId: string | number,
    text: string,
    replyMarkup?: any,
  ) {
    const id = String(chatId);
    // Protect against Telegram 4096 character limit
    const safeText =
      text && text.length > 4000
        ? `${text.slice(0, 4000)}\n\n<i>[Xabar hajmi cheklanganligi sababli qisqartirildi]</i>`
        : text;

    try {
      return await this.bot.telegram.sendMessage(id, safeText, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
    } catch (e: any) {
      // 429 Rate Limit Handling
      if (e?.response?.error_code === 429 || e?.message?.includes('429')) {
        const retryAfter = e?.response?.parameters?.retry_after || 2;
        this.logger.warn(
          `⏳ [Telegram 429 Rate Limit]: ${maskChatId(id)} uchun ${retryAfter} soniya kutilmoqda...`,
        );
        await this.delay(retryAfter * 1000);
        try {
          return await this.bot.telegram.sendMessage(id, safeText, {
            parse_mode: 'HTML',
            reply_markup: replyMarkup,
          });
        } catch (retryErr: any) {
          this.logger.error(
            `sendMessage retry after 429 failed for ${maskChatId(id)}: ${retryErr?.message}`,
          );
        }
      }

      this.logger.warn(
        `sendMessage HTML failed for ${maskChatId(id)}: ${e?.message}. Plain text fallback...`,
      );
      try {
        const plainText = safeText.replace(/<[^>]*>/g, '');
        return await this.bot.telegram.sendMessage(id, plainText, {
          reply_markup: replyMarkup,
        });
      } catch (e2: any) {
        this.logger.error(
          `sendMessage plain text fallback failed for ${maskChatId(id)}: ${e2?.message}`,
        );
      }
    }
  }

  /**
   * Sends photo with automatic multi-level fallback:
   * 1. Photo + HTML caption (enforcing 1024 char limit)
   * 2. Photo + Plain text caption (if HTML formatting was rejected)
   * 3. Plain text message with HTML (if photo cannot be loaded by Telegram)
   * 4. Plain text message without HTML
   */
  async sendPhoto(
    chatId: string,
    photo: string | { source: string },
    caption: string,
    reply_markup?: any,
  ): Promise<any> {
    // Protect against Telegram 1024-character caption limit
    const safeCaption =
      caption && caption.length > 1020
        ? `${caption.slice(0, 1015)}...`
        : caption;

    try {
      return await this.bot.telegram.sendPhoto(chatId, photo, {
        caption: safeCaption,
        parse_mode: 'HTML',
        reply_markup,
      });
    } catch (e: any) {
      this.logger.warn(
        `sendPhoto HTML xatolik (${maskChatId(chatId)}): ${e.message}. Fallback 1 (Plain caption)...`,
      );
      try {
        return await this.bot.telegram.sendPhoto(chatId, photo, {
          caption: safeCaption.replace(/<[^>]*>/g, ''),
          reply_markup,
        });
      } catch (e2: any) {
        this.logger.warn(
          `sendPhoto yuklash xatolik (${maskChatId(chatId)}): ${e2.message}. Fallback 2 (Faqat matn)...`,
        );
        return await this.sendMessageSafe(chatId, safeCaption, reply_markup);
      }
    }
  }

  async editPhotoMessageSafe(
    chatId: string,
    messageId: number,
    photo: string | { source: string } | null,
    caption: string,
    reply_markup?: any,
  ): Promise<any> {
    const safeCaption =
      caption && caption.length > 1020
        ? `${caption.slice(0, 1015)}...`
        : caption;

    if (photo) {
      try {
        return await this.bot.telegram.editMessageMedia(
          chatId,
          messageId,
          undefined,
          {
            type: 'photo',
            media: photo,
            caption: safeCaption,
            parse_mode: 'HTML',
          },
          { reply_markup },
        );
      } catch (e: any) {
        this.logger.warn(
          `editMessageMedia failed (${maskChatId(chatId)}): ${e?.message}. Falling back to replace...`,
        );
      }
    }

    await this.deleteMessageSafe(chatId, messageId);
    if (photo) {
      return await this.sendPhoto(chatId, photo, safeCaption, reply_markup);
    }
    return await this.sendMessageSafe(chatId, safeCaption, reply_markup);
  }

  async deleteMessageSafe(chatId: string, messageId: number): Promise<void> {
    try {
      await this.bot.telegram.deleteMessage(chatId, messageId);
    } catch {
      // Ignore if message was already deleted or older than 48h
    }
  }


  async sendMediaGroupSafe(
    chatId: string,
    media: Array<{
      type: 'photo';
      media: string | { source: string };
      caption?: string;
      parse_mode?: 'HTML' | 'Markdown';
    }>,
  ): Promise<any[]> {
    if (!media || media.length === 0) return [];
    try {
      return await this.bot.telegram.sendMediaGroup(chatId, media as any);
    } catch (e: any) {
      this.logger.warn(
        `sendMediaGroup xatolik (${maskChatId(chatId)}): ${e.message}. Fallback sifatida alohida yuboriladi...`,
      );
      const results: any[] = [];
      for (const item of media) {
        try {
          const sent = await this.bot.telegram.sendPhoto(chatId, item.media as any, {
            caption: item.caption,
            parse_mode: item.parse_mode || 'HTML',
          });
          results.push(sent);
        } catch (singleErr: any) {
          this.logger.warn(
            `Fallback individual photo send failed (${maskChatId(chatId)}): ${singleErr.message}`,
          );
        }
      }
      return results;
    }
  }


  async sendLocation(chatId: string, lat: number, lng: number) {
    try {
      await this.bot.telegram.sendLocation(chatId, lat, lng);
    } catch (e: any) {
      this.logger.error(`Error sending location to ${maskChatId(chatId)}: ${e.message}`);
    }
  }

  async sendSticker(chatId: string, stickerId: string) {
    try {
      await this.bot.telegram.sendSticker(chatId, stickerId);
    } catch (e: any) {
      this.logger.debug(`Error sending sticker to ${maskChatId(chatId)}: ${e.message}`);
    }
  }

  async sendRaw(chatId: string, text: string, replyMarkup?: any) {
    await this.sendMessageSafe(chatId, text, replyMarkup);
  }

  async notifyAdmins(
    message: string,
    location?: { lat: number; lng: number },
    replyMarkup?: any,
  ) {
    if (!this.configService.get('TELEGRAM_BOT_TOKEN')) {
      return;
    }

    const admins = await this.prisma.user.findMany({
      where: {
        role: { in: [UserRole.ADMIN, UserRole.SUPERADMIN] },
        telegramChatId: { not: null },
      },
    });

    for (const admin of admins) {
      if (admin.telegramChatId) {
        try {
          await this.sendMessageSafe(
            admin.telegramChatId,
            message,
            replyMarkup,
          );
          if (location) {
            await this.sendLocation(
              admin.telegramChatId,
              location.lat,
              location.lng,
            );
          }
        } catch (e: any) {
          this.logger.error(
            `Telegram xabarnoma yuborishda xatolik (${maskChatId(admin.telegramChatId)}): ${e.message}`,
          );
        }
      }
    }
  }
}
