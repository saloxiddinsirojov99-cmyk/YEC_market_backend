import { Module } from '@nestjs/common';
import { R2StorageService } from '../common/services/r2-storage.service';
import { UploadController } from './upload.controller';

@Module({
  controllers: [UploadController],
  providers: [R2StorageService],
  exports: [R2StorageService],
})
export class UploadModule {}
