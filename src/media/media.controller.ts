import {
  Controller,
  Get,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { MediaService } from './media.service';

@ApiTags('Media')
@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @ApiOperation({
    summary: 'Rasmni optimallashtirish (o`lchamga moslash, WebP/AVIF)',
  })
  @Public()
  @Get('image')
  async image(
    @Query('src') src: string,
    @Query('w') width: string | undefined,
    @Query('f') format: string | undefined,
    @Query('q') quality: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const image = await this.mediaService.getOptimizedImage({
      src,
      width,
      format,
      quality,
      accept: req.headers.accept,
    });

    res.setHeader('Content-Type', image.contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Vary', 'Accept');
    res.setHeader('ETag', image.etag);

    if (req.headers['if-none-match'] === image.etag) {
      res.status(304).end();
      return;
    }

    res.status(200).send(image.buffer);
  }
}
