import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Env } from '../config/env';
import type { ImageType } from './image-type';

const PUBLITIO_API = 'https://api.publit.io/v1';
/** Where Publitio serves files; listings accept https photos from here only. */
export const PUBLITIO_MEDIA = 'https://media.publit.io/';
/** Path the API serves locally stored files from (development and tests only). */
export const LOCAL_FILES_PATH = '/api/v1/files/';

export type Stored = {
  provider: 'publitio' | 'local';
  providerId: string;
  url: string;
};

/**
 * File storage. Publitio when its keys are set; otherwise a local folder, which
 * is only for development and tests: hosted servers lose their disk on restart,
 * so there uploads are refused until Publitio is configured.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  get provider(): 'publitio' | 'local' | null {
    if (this.config.get('PUBLITIO_API_KEY', { infer: true })) return 'publitio';
    const env = this.config.get('NODE_ENV', { infer: true });
    return env === 'development' || env === 'test' ? 'local' : null;
  }

  async putImage(
    data: Buffer,
    type: ImageType,
    title: string,
  ): Promise<Stored> {
    switch (this.provider) {
      case 'publitio':
        return this.toPublitio(data, type, title);
      case 'local':
        return this.toDisk(data, type);
      default:
        throw new ServiceUnavailableException({
          code: 'STORAGE_NOT_CONFIGURED',
          message: 'Photo uploads aren’t set up yet. Please try again later.',
        });
    }
  }

  /** A locally stored file, or null. Names are server-generated UUIDs. */
  async readLocal(name: string): Promise<Buffer | null> {
    if (this.provider !== 'local') return null;
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(name)) return null;
    try {
      return await readFile(join(this.dir(), name));
    } catch {
      return null;
    }
  }

  private dir() {
    return resolve(this.config.get('UPLOAD_DIR', { infer: true }));
  }

  private async toDisk(data: Buffer, type: ImageType): Promise<Stored> {
    const name = `${randomUUID()}.${type.ext}`;
    await mkdir(this.dir(), { recursive: true });
    await writeFile(join(this.dir(), name), data);
    return {
      provider: 'local',
      providerId: name,
      url: `${LOCAL_FILES_PATH}${name}`,
    };
  }

  /** Publitio's signed request parameters: SHA-1 of timestamp + nonce + secret. */
  private auth() {
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = String(randomInt(10_000_000, 100_000_000));
    const secret = this.config.get('PUBLITIO_API_SECRET', { infer: true });
    return {
      api_key: this.config.get('PUBLITIO_API_KEY', { infer: true }),
      api_timestamp: ts,
      api_nonce: nonce,
      api_signature: createHash('sha1')
        .update(`${ts}${nonce}${secret}`)
        .digest('hex'),
    };
  }

  private async toPublitio(
    data: Buffer,
    type: ImageType,
    title: string,
  ): Promise<Stored> {
    const folder = this.config.get('PUBLITIO_FOLDER_ID', { infer: true });
    const qs = new URLSearchParams({
      ...this.auth(),
      title: title.slice(0, 100),
      privacy: '1', // public: shoppers see product photos
      option_ad: '0',
      option_download: '0',
      ...(folder ? { folder } : {}),
    });
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(data)], { type: type.mime }),
      `photo.${type.ext}`,
    );

    let body: {
      success?: boolean;
      id?: string;
      url_preview?: string;
      message?: string;
      error?: { message?: string };
    };
    try {
      const res = await fetch(`${PUBLITIO_API}/files/create?${qs.toString()}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(60_000),
      });
      body = (await res.json()) as typeof body;
      if (
        !res.ok ||
        !body.success ||
        !body.id ||
        !body.url_preview?.startsWith(PUBLITIO_MEDIA)
      )
        throw new Error(
          `HTTP ${res.status}: ${body.error?.message ?? body.message ?? 'unexpected response'}`,
        );
    } catch (e) {
      this.logger.error(`Publitio upload failed: ${String(e)}`);
      throw new HttpException(
        {
          code: 'UPLOAD_FAILED',
          message: 'We couldn’t store that photo just now. Please try again.',
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    return { provider: 'publitio', providerId: body.id, url: body.url_preview };
  }
}
