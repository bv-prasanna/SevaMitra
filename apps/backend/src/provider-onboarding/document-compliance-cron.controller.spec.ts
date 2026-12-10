import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { DocumentComplianceCronController } from './document-compliance-cron.controller';
import { DocumentComplianceService } from './document-compliance.service';
import { PROVIDER_DOCUMENT_CRON_MESSAGE, validProviderDocumentCronSignature } from './document-compliance-cron-signature';

describe('private provider document expiry cron authorization', () => {
  const secret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const sign = (stamp: string) =>
    createHmac('sha256', secret).update(PROVIDER_DOCUMENT_CRON_MESSAGE + stamp).digest('hex');
  let run: jest.Mock;
  let reminders: jest.Mock;
  let config: { get: jest.Mock };
  let controller: DocumentComplianceCronController;

  beforeEach(() => {
    run = jest.fn().mockResolvedValue({ examined: 0, expired: 0, suspendedOfferings: 0, skipped: 0 });
    reminders = jest.fn().mockResolvedValue({ examined: 0, reminders30: 0, reminders7: 0, skipped: 0 });
    config = { get: jest.fn().mockReturnValue(secret) };
    controller = new DocumentComplianceCronController(
      config as unknown as ConfigService,
      { processExpiredDocuments: run, processExpiringDocumentReminders: reminders } as unknown as DocumentComplianceService,
    );
  });

  it('accepts a fresh HMAC and invokes the expiry processor', async () => {
    const stamp = Date.now().toString();
    await expect(controller.processExpired(stamp, sign(stamp))).resolves.toEqual({
      examined: 0, expired: 0, suspendedOfferings: 0, skipped: 0,
      reminderExamined: 0, reminders30: 0, reminders7: 0, reminderSkipped: 0,
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(reminders).toHaveBeenCalledTimes(1);
  });

  it('rejects forged credentials without processing work', async () => {
    const stamp = Date.now().toString();
    await expect(controller.processExpired(stamp, 'a'.repeat(64))).rejects.toThrow(UnauthorizedException);
    expect(run).not.toHaveBeenCalled();
    expect(reminders).not.toHaveBeenCalled();
  });

  it('rejects stale timestamps and malformed signatures', () => {
    const old = (Date.now() - 120_000).toString();
    expect(validProviderDocumentCronSignature(secret, old, sign(old))).toBe(false);
    expect(validProviderDocumentCronSignature(secret, 'not-a-time', 'a'.repeat(64))).toBe(false);
    expect(validProviderDocumentCronSignature('short', Date.now().toString(), 'a'.repeat(64))).toBe(false);
  });

  it('fails closed when the cron secret is absent', async () => {
    config.get.mockReturnValue(undefined);
    await expect(controller.processExpired()).rejects.toThrow(ServiceUnavailableException);
    expect(run).not.toHaveBeenCalled();
  });
});
