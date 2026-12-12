import { createHash } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { sniffImage } from './image-type';
import { StorageService } from './storage.service';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const service = (env: Partial<Env>) =>
  new StorageService({
    get: (k: keyof Env) => env[k],
  } as unknown as ConfigService<Env, true>);

describe('StorageService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('recognises images by their bytes', () => {
    expect(sniffImage(PNG)?.ext).toBe('png');
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe('jpg');
    expect(
      sniffImage(Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'latin1'))?.ext,
    ).toBe('webp');
    expect(sniffImage(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffImage(Buffer.from('<svg/>'))).toBeNull();
  });

  it('chooses Publitio with keys, a local folder in development, and nothing on a hosted server without keys', () => {
    expect(
      service({ PUBLITIO_API_KEY: 'k', NODE_ENV: 'production' }).provider,
    ).toBe('publitio');
    expect(
      service({ PUBLITIO_API_KEY: '', NODE_ENV: 'development' }).provider,
    ).toBe('local');
    expect(
      service({ PUBLITIO_API_KEY: '', NODE_ENV: 'staging' }).provider,
    ).toBeNull();
  });

  it('signs Publitio uploads with SHA-1 of timestamp + nonce + secret and keeps the secret server-side', async () => {
    let calledUrl = '';
    let sent: FormData | undefined;
    jest.spyOn(global, 'fetch').mockImplementation((url, init) => {
      calledUrl = url instanceof Request ? url.url : url.toString();
      sent = init?.body as FormData;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            id: 'qAfRRgxx',
            url_preview: 'https://media.publit.io/file/qAfRRgxx.png',
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    const s = service({
      PUBLITIO_API_KEY: 'key123',
      PUBLITIO_API_SECRET: 'shh-secret',
      PUBLITIO_FOLDER_ID: 'fold1',
      NODE_ENV: 'production',
    });
    const out = await s.putImage(PNG, sniffImage(PNG)!, 'shop-1');
    expect(out).toEqual({
      provider: 'publitio',
      providerId: 'qAfRRgxx',
      url: 'https://media.publit.io/file/qAfRRgxx.png',
    });

    const u = new URL(calledUrl);
    expect(u.origin + u.pathname).toBe('https://api.publit.io/v1/files/create');
    const q = u.searchParams;
    expect(q.get('api_key')).toBe('key123');
    expect(q.get('api_nonce')).toMatch(/^\d{8}$/);
    expect(
      Math.abs(Number(q.get('api_timestamp')) - Date.now() / 1000),
    ).toBeLessThan(5);
    expect(q.get('api_signature')).toBe(
      createHash('sha1')
        .update(`${q.get('api_timestamp')}${q.get('api_nonce')}shh-secret`)
        .digest('hex'),
    );
    expect(calledUrl).not.toContain('shh-secret');
    expect(q.get('privacy')).toBe('1');
    expect(q.get('option_ad')).toBe('0');
    expect(q.get('folder')).toBe('fold1');
    const file = sent?.get('file') as File;
    expect(file.type).toBe('image/png');
    expect(file.size).toBe(PNG.length);
  });

  it.each([
    [
      'a custom domain, no success flag',
      { id: 'a1', url_preview: 'https://cdn.example-shop.com/file/a1.png' },
      'https://cdn.example-shop.com/file/a1.png',
    ],
    [
      'a protocol-relative address',
      {
        success: true,
        id: 'a2',
        url_preview: '//media.publit.io/file/f/a2.png',
      },
      'https://media.publit.io/file/f/a2.png',
    ],
    [
      'an http address',
      {
        success: true,
        id: 'a3',
        url_preview: 'http://media.publit.io/file/a3.png',
      },
      'https://media.publit.io/file/a3.png',
    ],
  ])('accepts a successful reply with %s', async (_label, reply, url) => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(reply), { status: 201 }));
    const s = service({
      PUBLITIO_API_KEY: 'k',
      PUBLITIO_API_SECRET: 's',
      PUBLITIO_FOLDER_ID: '',
      NODE_ENV: 'production',
    });
    await expect(s.putImage(PNG, sniffImage(PNG)!, 't')).resolves.toMatchObject(
      { url },
    );
  });

  it('never uses the download address, and logs what a puzzling reply contained', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          code: 201,
          message: 'File uploaded',
          id: 'z',
          url_download: 'https://media.publit.io/download/z.png?at=SECRET',
        }),
        { status: 201 },
      ),
    );
    const logged: string[] = [];
    const s = service({
      PUBLITIO_API_KEY: 'k',
      PUBLITIO_API_SECRET: 's',
      PUBLITIO_FOLDER_ID: '',
      NODE_ENV: 'production',
    });
    jest
      .spyOn(
        (s as unknown as { logger: { error: (m: string) => void } }).logger,
        'error',
      )
      .mockImplementation((m) => {
        logged.push(m);
      });
    await expect(s.putImage(PNG, sniffImage(PNG)!, 't')).rejects.toMatchObject({
      response: { code: 'UPLOAD_FAILED' },
    });
    expect(logged[0]).toContain(
      'fields [success, code, message, id, url_download]',
    );
    expect(logged[0]).not.toContain('SECRET');
  });

  it('turns a Publitio failure into a polite retry message', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: { message: 'Invalid signature' },
        }),
        {
          status: 401,
        },
      ),
    );
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = service({
      PUBLITIO_API_KEY: 'k',
      PUBLITIO_API_SECRET: 's',
      PUBLITIO_FOLDER_ID: '',
      NODE_ENV: 'production',
    });
    await expect(s.putImage(PNG, sniffImage(PNG)!, 't')).rejects.toMatchObject({
      response: { code: 'UPLOAD_FAILED' },
    });
  });

  it('deletes from Publitio with a signed DELETE, treating "already gone" as done', async () => {
    const calls: { url: string; method?: string }[] = [];
    const replies = [
      new Response('{}', { status: 200 }),
      new Response('{}', { status: 404 }),
    ];
    jest.spyOn(global, 'fetch').mockImplementation((url, init) => {
      calls.push({
        url: url instanceof Request ? url.url : url.toString(),
        method: init?.method,
      });
      return Promise.resolve(replies.shift()!);
    });
    const s = service({
      PUBLITIO_API_KEY: 'key',
      PUBLITIO_API_SECRET: 'sec',
      NODE_ENV: 'production',
    });
    await expect(s.remove('publitio', 'qAfRRgxx')).resolves.toBe(true);
    await expect(s.remove('publitio', 'qAfRRgxx')).resolves.toBe(true);
    const u = new URL(calls[0].url);
    expect(calls[0].method).toBe('DELETE');
    expect(u.pathname).toBe('/v1/files/delete/qAfRRgxx');
    expect(u.searchParams.get('api_signature')).toBe(
      createHash('sha1')
        .update(
          `${u.searchParams.get('api_timestamp')}${u.searchParams.get('api_nonce')}sec`,
        )
        .digest('hex'),
    );
  });

  it('reports a failed delete so it can be retried, and refuses odd ids', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'Server busy' }), {
        status: 500,
      }),
    );
    const s = service({
      PUBLITIO_API_KEY: 'key',
      PUBLITIO_API_SECRET: 'sec',
      NODE_ENV: 'production',
    });
    await expect(s.remove('publitio', 'abc')).rejects.toThrow(
      'HTTP 500: Server busy',
    );
    await expect(s.remove('publitio', '../../etc')).rejects.toThrow(
      'Not a Publitio file id',
    );
    await expect(s.remove('local', '../secret.png')).rejects.toThrow(
      'Not a local upload name',
    );
  });
});
