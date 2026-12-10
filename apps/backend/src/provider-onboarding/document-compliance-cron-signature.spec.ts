import { createHmac } from 'node:crypto';
import { PROVIDER_DOCUMENT_CRON_MESSAGE, validProviderDocumentCronSignature } from './document-compliance-cron-signature';

describe('provider document cron signature', () => {
  const secret = 'a'.repeat(40);
  const timestamp = '1797000000000';
  const signature = createHmac('sha256', secret)
    .update(PROVIDER_DOCUMENT_CRON_MESSAGE + timestamp).digest('hex');

  it('accepts a valid, fresh HMAC signature', () => {
    expect(validProviderDocumentCronSignature(secret, timestamp, signature, Number(timestamp))).toBe(true);
  });

  it('rejects missing secrets, malformed timestamps and invalid signatures', () => {
    expect(validProviderDocumentCronSignature(undefined, timestamp, signature, Number(timestamp))).toBe(false);
    expect(validProviderDocumentCronSignature(secret, 'not-a-timestamp', signature, Number(timestamp))).toBe(false);
    expect(validProviderDocumentCronSignature(secret, timestamp, '0'.repeat(64), Number(timestamp))).toBe(false);
  });

  it('rejects replayed timestamps outside the allowed clock skew', () => {
    expect(validProviderDocumentCronSignature(secret, timestamp, signature, Number(timestamp) + 90_001)).toBe(false);
  });
});
