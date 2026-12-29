import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { GeminiFlashVisionProvider } from './gemini-flash.provider';
import { RoomPlanController } from './room-plan.controller';
import { RoomPlanService } from './room-plan.service';
import { WALL_VISION_PROVIDER, RoomPlanVisionService } from './vision.service';

@Module({
  imports: [PrismaModule],
  controllers: [RoomPlanController],
  providers: [
    RoomPlanService,
    RoomPlanVisionService,
    { provide: WALL_VISION_PROVIDER, useClass: GeminiFlashVisionProvider },
  ],
  exports: [RoomPlanService, RoomPlanVisionService],
})
export class RoomPlanModule {}
