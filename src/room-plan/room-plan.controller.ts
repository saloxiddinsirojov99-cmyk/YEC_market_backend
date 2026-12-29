import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { CalculateRoomPlanDto } from './dto/calculate-room-plan.dto';
import { RoomPlanService } from './room-plan.service';
import { RoomPlanError } from './room-plan.types';
import { RoomPlanVisionService } from './vision.service';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function detectImageMime(buffer: Buffer): string | null {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

@ApiTags('Room Plan')
@Controller('room-plan')
@Public()
export class RoomPlanController {
  constructor(
    private readonly service: RoomPlanService,
    private readonly vision: RoomPlanVisionService,
  ) {}

  @Get('roll-widths')
  @ApiOperation({ summary: 'Bazadagi mavjud rulon enlari (faqat o\'qish)' })
  async getRollWidths() {
    if (!this.service.isEnabled()) {
      throw new NotFoundException('Xona rejasi xizmati hozircha faol emas.');
    }
    const widths = await this.service.getRollWidths();
    return { widths };
  }

  @Get('products')
  @ApiOperation({ summary: 'Bazadagi mavjud metraj gilam mahsulotlari (faqat o\'qish)' })
  async getRollProducts() {
    if (!this.service.isEnabled()) {
      throw new NotFoundException('Xona rejasi xizmati hozircha faol emas.');
    }
    const products = await this.service.getRollProducts();
    return { products };
  }

  @Post('calculate')
  @ApiOperation({ summary: 'Qo\'lda chizilgan reja bo\'yicha kesim variantlari' })
  async calculate(@Body() dto: CalculateRoomPlanDto) {
    try {
      return await this.service.calculate(dto);
    } catch (err) {
      if (err instanceof RoomPlanError) {
        throw new BadRequestException({
          success: false,
          code: err.code,
          message: err.message,
          details: err.details ?? null,
        });
      }
      throw err;
    }
  }

  @Get('vision-status')
  @ApiOperation({ summary: 'Rasm yuklash (vision) holati' })
  visionStatus() {
    return {
      enabled: this.service.isEnabled() && this.vision.isEnabled(),
      provider: 'GEMINI_FLASH',
      model: process.env.ROOM_PLAN_VISION_MODEL?.trim() || 'gemini-3.8-flash',
      maxFileSizeMb: 8,
      rateLimitPerHour: 5,
    };
  }

  @Post('vision-retry')
  @ApiOperation({ summary: 'Oxirgi yuklangan rasmni qayta tahlil qilish (qayta yuklashsiz)' })
  async visionRetry(@Req() req: any) {
    try {
      return await this.vision.retryExtractWalls(req.ip || 'local');
    } catch (err) {
      if (err instanceof RoomPlanError) {
        throw new BadRequestException({
          success: false,
          code: err.code,
          message: err.message,
          fallbackToManual: true,
          details: err.details ?? null,
        });
      }
      throw new BadRequestException({
        success: false,
        code: 'VISION_FAILED',
        message: 'AI hozir band. Qayta urinib ko‘ring yoki qo‘lda chizing.',
        fallbackToManual: true,
      });
    }
  }

  @Post('vision-walls')
  @ApiOperation({ summary: 'Eskizdan faqat devorlarni JSON qilib olish (rasm saqlanmaydi)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_IMAGE_BYTES },
      fileFilter: (_req, file, cb) => {
        if (!ALLOWED_MIME.has(file.mimetype)) {
          cb(new BadRequestException({
            success: false,
            code: 'VISION_UNSUPPORTED_TYPE',
            message: 'Faqat JPEG, PNG va WebP ruxsat etiladi.',
            fallbackToManual: true,
          }) as never, false);
          return;
        }
        cb(null, true);
      },
    }),
  )
  async visionWalls(@UploadedFile() file: Express.Multer.File, @Req() req: any) {
    if (!file?.buffer) {
      throw new BadRequestException({
        success: false,
        code: 'VISION_NO_FILE',
        message: 'Rasm yuklanmadi.',
        fallbackToManual: true,
      });
    }
    const mime = detectImageMime(file.buffer);
    if (!mime) {
      throw new BadRequestException({
        success: false,
        code: 'VISION_UNSUPPORTED_TYPE',
        message: 'Fayl haqiqiy JPEG/PNG/WebP emas.',
        fallbackToManual: true,
      });
    }
    try {
      return await this.vision.extractWalls(
        { buffer: file.buffer, mimeType: mime },
        req.ip || 'local',
      );
    } catch (err) {
      if (err instanceof RoomPlanError) {
        throw new BadRequestException({
          success: false,
          code: err.code,
          message: err.message,
          fallbackToManual: true,
          details: err.details ?? null,
        });
      }
      throw new BadRequestException({
        success: false,
        code: 'VISION_FAILED',
        message: 'Rasmni tahlil qilib bo‘lmadi. Qo‘lda chizishga o‘ting.',
        fallbackToManual: true,
      });
    }
  }
}
