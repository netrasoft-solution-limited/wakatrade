import {
  BadRequestException,
  Controller,
  Logger,
  Get,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsOptional, Matches } from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { RateLimiter } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
import { sniffImage } from './image-type';
import { StorageService } from './storage.service';
import { UploadCleanupService } from './upload-cleanup.service';

/** Same limit the product editor states: 5 MB a photo. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

class StoreQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

/** Product photos: the store's team uploads; the file goes to storage from the server. */
@Controller('merchant/uploads')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantUploadsController {
  private readonly logger = new Logger(MerchantUploadsController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post('images')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
    }),
  )
  async image(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    if (!file?.buffer?.length)
      throw new BadRequestException('Choose a photo to upload.');
    const type = sniffImage(file.buffer);
    if (!type) {
      this.logger.warn(
        `Upload refused for store ${store.slug}: not JPG/PNG/WebP (browser said ${file.mimetype}, ${file.size} bytes, starts ${file.buffer.subarray(0, 12).toString('hex')})`,
      );
      throw new BadRequestException({
        code: 'NOT_AN_IMAGE',
        message: 'That file isn’t a JPG, PNG or WebP photo.',
      });
    }
    await this.limiter.hit(
      `upload:store:${store.id}`,
      300,
      86_400,
      'Too many photos uploaded today. Try again tomorrow.',
    );
    const saved = await this.storage.putImage(
      file.buffer,
      type,
      `${store.slug}-${Date.now()}`,
    );
    this.logger.log(
      `Stored ${type.mime} (${file.buffer.length} bytes) for store ${store.slug} on ${saved.provider}: ${saved.url}`,
    );
    await this.prisma.upload.create({
      data: {
        merchantId: store.id,
        uploadedById: user.id,
        provider: saved.provider,
        providerId: saved.providerId,
        url: saved.url,
        contentType: type.mime,
        bytes: file.buffer.length,
      },
    });
    return { url: saved.url, bytes: file.buffer.length, type: type.mime };
  }
}

/** Serves locally stored files (development and tests only; Publitio serves its own). */
@Controller('files')
export class LocalFilesController {
  constructor(private readonly storage: StorageService) {}

  @Get(':name')
  async file(@Param('name') name: string, @Res() res: Response) {
    const data = await this.storage.readLocal(name);
    if (!data) throw new NotFoundException('File not found');
    const ext = name.split('.').pop();
    res
      .type(ext === 'jpg' ? 'image/jpeg' : `image/${ext}`)
      .set('X-Content-Type-Options', 'nosniff')
      .set('Cache-Control', 'public, max-age=31536000, immutable')
      .send(data);
  }
}

@Module({
  controllers: [MerchantUploadsController, LocalFilesController],
  providers: [StorageService, UploadCleanupService],
  exports: [StorageService, UploadCleanupService],
})
export class StorageModule {}
