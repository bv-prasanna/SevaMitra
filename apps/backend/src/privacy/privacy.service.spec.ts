import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PrivacyConsentPurpose, PrivacyRequestStatus, PrivacyRequestType } from '@prisma/client';
import { PrivacyService } from './privacy.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('PrivacyService', () => {
  let prisma: {
    privacyConsent: { create: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock };
    dataSubjectRequest: { findFirst: jest.Mock; create: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock; updateMany: jest.Mock };
  };
  let service: PrivacyService;

  beforeEach(() => {
    prisma = {
      privacyConsent: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      dataSubjectRequest: {
        findFirst: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    service = new PrivacyService(prisma as unknown as PrismaService);
  });

  it('records a consent event with a validated policy version', async () => {
    const event = { id: 'consent-1', userId: 'user-1', purpose: PrivacyConsentPurpose.MARKETING, policyVersion: '2026.12', granted: true };
    prisma.privacyConsent.create.mockResolvedValue(event);
    await expect(service.recordConsent('user-1', {
      purpose: PrivacyConsentPurpose.MARKETING,
      policyVersion: '2026.12',
      granted: true,
      source: 'WEB',
      idempotencyKey: 'a1f5f45e-7db0-4c2d-8d2e-4b8f7df40e11',
    })).resolves.toEqual(event);
    expect(prisma.privacyConsent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'user-1', policyVersion: '2026.12', granted: true }),
    });
  });

  it('rejects an invalid consent policy version', async () => {
    await expect(service.recordConsent('user-1', {
      purpose: PrivacyConsentPurpose.ANALYTICS,
      policyVersion: 'bad version',
      granted: true,
      source: 'WEB',
      idempotencyKey: 'a1f5f45e-7db0-4c2d-8d2e-4b8f7df40e11',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.privacyConsent.create).not.toHaveBeenCalled();
  });

  it('returns the original event when an identical idempotent consent replay occurs', async () => {
    const event = { userId: 'user-1', purpose: PrivacyConsentPurpose.MARKETING, policyVersion: '2026.12', granted: false, source: 'WEB' };
    prisma.privacyConsent.create.mockRejectedValue({ code: 'P2002' });
    prisma.privacyConsent.findUnique.mockResolvedValue({ ...event, idempotencyKey: 'a1f5f45e-7db0-4c2d-8d2e-4b8f7df40e11' });
    await expect(service.recordConsent('user-1', {
      purpose: PrivacyConsentPurpose.MARKETING,
      policyVersion: '2026.12',
      granted: false,
      source: 'WEB',
      idempotencyKey: 'a1f5f45e-7db0-4c2d-8d2e-4b8f7df40e11',
    })).resolves.toMatchObject(event);
  });

  it('rejects reuse of an idempotency key for different consent data', async () => {
    prisma.privacyConsent.create.mockRejectedValue({ code: 'P2002' });
    prisma.privacyConsent.findUnique.mockResolvedValue({
      userId: 'user-2', purpose: PrivacyConsentPurpose.MARKETING, policyVersion: '2026.12', granted: true,
    });
    await expect(service.recordConsent('user-1', {
      purpose: PrivacyConsentPurpose.MARKETING,
      policyVersion: '2026.12',
      granted: false,
      source: 'WEB',
      idempotencyKey: 'a1f5f45e-7db0-4c2d-8d2e-4b8f7df40e11',
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns an existing open request instead of creating duplicates', async () => {
    const existing = { id: 'request-1', status: PrivacyRequestStatus.SUBMITTED };
    prisma.dataSubjectRequest.findFirst.mockResolvedValue(existing);
    await expect(service.requestDataAction('user-1', PrivacyRequestType.ACCESS)).resolves.toBe(existing);
    expect(prisma.dataSubjectRequest.create).not.toHaveBeenCalled();
  });

  it('prevents the subject from reviewing their own request', async () => {
    prisma.dataSubjectRequest.findUnique.mockResolvedValue({
      id: 'request-1', userId: 'user-1', status: PrivacyRequestStatus.SUBMITTED,
    });
    await expect(service.reviewRequest('request-1', 'user-1', 'APPROVED', 'Verified request identity')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.dataSubjectRequest.updateMany).not.toHaveBeenCalled();
  });

  it('uses a conditional update to prevent concurrent review decisions', async () => {
    prisma.dataSubjectRequest.findUnique.mockResolvedValue({
      id: 'request-1', userId: 'user-1', status: PrivacyRequestStatus.SUBMITTED,
    });
    prisma.dataSubjectRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.reviewRequest('request-1', 'officer-1', 'APPROVED', 'Verified request identity')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.dataSubjectRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'request-1', status: { in: [PrivacyRequestStatus.SUBMITTED, PrivacyRequestStatus.UNDER_REVIEW] } },
    }));
  });

  it('does not complete a request before approval', async () => {
    prisma.dataSubjectRequest.findUnique.mockResolvedValue({
      id: 'request-1', userId: 'user-1', status: PrivacyRequestStatus.SUBMITTED,
    });
    await expect(service.completeRequest('request-1', 'officer-1', 'Reviewed records and anonymized applicable fields')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.dataSubjectRequest.updateMany).not.toHaveBeenCalled();
  });

  it('marks an approved request complete only with a documented evidence note', async () => {
    prisma.dataSubjectRequest.findUnique
      .mockResolvedValueOnce({ id: 'request-1', userId: 'user-1', status: PrivacyRequestStatus.APPROVED })
      .mockResolvedValueOnce({ id: 'request-1', status: PrivacyRequestStatus.COMPLETED });
    prisma.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.completeRequest('request-1', 'officer-2', 'Reviewed records and anonymized applicable fields')).resolves.toMatchObject({ status: PrivacyRequestStatus.COMPLETED });
    expect(prisma.dataSubjectRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'request-1', status: PrivacyRequestStatus.APPROVED },
      data: expect.objectContaining({ status: PrivacyRequestStatus.COMPLETED, completedAt: expect.any(Date) }),
    }));
  });
});
