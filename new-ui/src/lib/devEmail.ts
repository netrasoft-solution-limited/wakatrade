import { api } from './api';

/**
 * Test helper (development and the test site only, see devTools.ts): the newest
 * code emailed to an address, read from the API's dev email log.
 */
export async function latestEmailCode(email: string, kind: string): Promise<string | null> {
  const mails = await api<{kind: string;body: {text?: string;};}[]>(
    `/dev/email/messages?email=${encodeURIComponent(email.trim())}`
  );
  const mail = mails.find((m) => m.kind === kind);
  return mail?.body.text?.match(/\b\d{6}\b/)?.[0] ?? null;
}
