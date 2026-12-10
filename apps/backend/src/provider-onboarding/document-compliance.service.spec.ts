import { ConflictException, NotFoundException } from '@nestjs/common';
import { OnboardingDocumentStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { daysUntilExpiryIndia, DocumentComplianceService } from './document-compliance.service';

describe('DocumentComplianceService', () => {
  let prisma: any;
  let service: DocumentComplianceService;

  beforeEach(() => {
    prisma = {
      onboardingDocument: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'new-doc', status: OnboardingDocumentStatus.APPROVED }),
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      providerOffering: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      notification: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      onboardingDocumentActivity: { create: jest.fn().mockResolvedValue({ id: 'activity-1' }) },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (fn: (tx: any) => Promise<unknown>) => fn(prisma));
    service = new DocumentComplianceService(prisma as PrismaService);
  });

  it('calculates expiry reminder windows using the India calendar date', () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    expect(daysUntilExpiryIndia(new Date('2027-01-10T18:29:59.999Z'), now)).toBe(30);
    expect(daysUntilExpiryIndia(new Date('2026-12-18T18:29:59.999Z'), now)).toBe(7);
  });

  it('sends 30-day and 7-day reminders once through the transactional outbox', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    prisma.onboardingDocument.findMany
      .mockResolvedValueOnce([{
        id: 'doc-30', status: OnboardingDocumentStatus.APPROVED, type: 'LICENSE',
        expiresAt: new Date('2027-01-10T18:29:59.999Z'), category: { name: 'Electrical' },
        application: { provider: { userId: 'user-30' } },
      }])
      .mockResolvedValueOnce([{
        id: 'doc-7', status: OnboardingDocumentStatus.PENDING, type: 'SKILL_CERTIFICATE',
        expiresAt: new Date('2026-12-18T18:29:59.999Z'), category: null,
        application: { provider: { userId: 'user-7' } },
      }]);
    const result = await service.processExpiringDocumentReminders(now);
    expect(result).toEqual({ examined: 2, reminders30: 1, reminders7: 1, skipped: 0 });
    expect(prisma.onboardingDocument.updateMany).toHaveBeenNthCalledWith(1, {
      where: {
        id: 'doc-30', status: OnboardingDocumentStatus.APPROVED,
        expiresAt: { gt: now }, reminder30SentAt: null,
      },
      data: { reminder30SentAt: now },
    });
    expect(prisma.onboardingDocument.updateMany).toHaveBeenNthCalledWith(2, {
      where: {
        id: 'doc-7', status: OnboardingDocumentStatus.PENDING,
        expiresAt: { gt: now }, reminder7SentAt: null,
      },
      data: { reminder7SentAt: now },
    });
    expect(prisma.notification.createMany).toHaveBeenCalledTimes(2);
    expect(prisma.onboardingDocumentActivity.create).toHaveBeenCalledTimes(2);
  });

  it('does not duplicate a reminder when a concurrent scheduler has already claimed it', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    prisma.onboardingDocument.findMany
      .mockResolvedValueOnce([{
        id: 'doc-30', status: OnboardingDocumentStatus.APPROVED, type: 'LICENSE',
        expiresAt: new Date('2027-01-10T18:29:59.999Z'), category: null,
        application: { provider: { userId: 'user-30' } },
      }])
      .mockResolvedValueOnce([]);
    prisma.onboardingDocument.updateMany.mockResolvedValue({ count: 0 });
    const result = await service.processExpiringDocumentReminders(now);
    expect(result).toEqual({ examined: 1, reminders30: 0, reminders7: 0, skipped: 1 });
    expect(prisma.notification.createMany).not.toHaveBeenCalled();
    expect(prisma.onboardingDocumentActivity.create).not.toHaveBeenCalled();
  });

  it('expires a due category document and suspends only active offerings in that category', async () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    prisma.onboardingDocument.findMany.mockResolvedValue([{
      id: 'doc-1', categoryId: 'cat-a', type: 'LICENSE', status: OnboardingDocumentStatus.APPROVED, category: { name: 'Electrical' },
      application: { providerId: 'provider-1', provider: { userId: 'user-1' } },
    }]);
    const result = await service.processExpiredDocuments(now);
    expect(result).toEqual({ examined: 1, expired: 1, suspendedOfferings: 1, skipped: 0 });
    expect(prisma.onboardingDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'doc-1', expiresAt: { lte: now } }),
      data: { status: OnboardingDocumentStatus.EXPIRED },
    }));
    expect(prisma.providerOffering.updateMany).toHaveBeenCalledWith({
      where: {
        providerId: 'provider-1', isActive: true, complianceSuspendedAt: null,
        service: { is: { categoryId: 'cat-a' } },
      },
      data: expect.objectContaining({
        isActive: false, complianceSuspendedAt: now, complianceWasActive: true,
      }),
    });
    expect(prisma.onboardingDocumentActivity.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ documentId: 'doc-1', action: 'SYSTEM_EXPIRED', toStatus: OnboardingDocumentStatus.EXPIRED, actorId: null }),
    });
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ userId: 'user-1', deliveryKey: 'provider-doc-expiry:doc-1:user:user-1' })],
      skipDuplicates: true,
    });
  });

  it('applies provider-wide expiry when no service category is specified', async () => {
    prisma.onboardingDocument.findMany.mockResolvedValue([{
      id: 'doc-2', categoryId: null, type: 'BUSINESS_REGISTRATION', status: OnboardingDocumentStatus.APPROVED, category: null,
      application: { providerId: 'provider-1', provider: { userId: 'user-1' } },
    }]);
    await service.processExpiredDocuments(new Date());
    expect(prisma.providerOffering.updateMany).toHaveBeenCalledWith({
      where: { providerId: 'provider-1', isActive: true, complianceSuspendedAt: null },
      data: expect.objectContaining({ isActive: false }),
    });
  });

  it('does not duplicate suspension when another expiry worker wins the compare-and-set', async () => {
    prisma.onboardingDocument.findMany.mockResolvedValue([{
      id: 'doc-3', categoryId: 'cat-a', type: 'LICENSE', status: OnboardingDocumentStatus.PENDING, category: { name: 'Electrical' },
      application: { providerId: 'provider-1', provider: { userId: 'user-1' } },
    }]);
    prisma.onboardingDocument.updateMany.mockResolvedValue({ count: 0 });
    const result = await service.processExpiredDocuments(new Date());
    expect(result).toEqual({ examined: 1, expired: 0, suspendedOfferings: 0, skipped: 1 });
    expect(prisma.providerOffering.updateMany).not.toHaveBeenCalled();
  });

  it('rejects approving an already expired document', async () => {
    prisma.onboardingDocument.findUnique.mockResolvedValue({
      id: 'doc-4', status: OnboardingDocumentStatus.EXPIRED,
      expiresAt: new Date('2026-01-01T00:00:00.000Z'),
      application: { id: 'app-1', providerId: 'provider-1', provider: { userId: 'user-1' } },
      replacesDocument: null, replacesDocumentId: null,
    });
    await expect(service.review('doc-4', 'reviewer-1', { decision: 'APPROVED' }))
      .rejects.toThrow(ConflictException);
  });

  it('allows a reviewer to reject an already-due pending document while expiry processing is catching up', async () => {
    prisma.onboardingDocument.findUnique.mockResolvedValue({
      id: 'doc-due', applicationId: 'app-1', status: OnboardingDocumentStatus.PENDING,
      type: 'LICENSE', categoryId: 'cat-a', expiresAt: new Date('2026-01-01T00:00:00.000Z'),
      replacesDocumentId: null,
      application: { id: 'app-1', providerId: 'provider-1', provider: { userId: 'user-1' } },
      replacesDocument: null,
    });
    await expect(service.review('doc-due', 'reviewer-1', {
      decision: 'REJECTED', reviewNote: 'Credential could not be verified',
    })).resolves.toEqual({ id: 'new-doc', status: OnboardingDocumentStatus.APPROVED });
    expect(prisma.onboardingDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'doc-due', status: OnboardingDocumentStatus.PENDING },
      data: expect.objectContaining({ status: OnboardingDocumentStatus.REJECTED }),
    }));
    expect(prisma.notification.createMany).toHaveBeenCalled();
  });

  it('returns not found for an unknown document', async () => {
    prisma.onboardingDocument.findUnique.mockResolvedValue(null);
    await expect(service.review('missing', 'reviewer-1', { decision: 'APPROVED' }))
      .rejects.toThrow(NotFoundException);
  });

  it('replaces an expired predecessor and restores only offerings without other expired requirements', async () => {
    prisma.onboardingDocument.findUnique.mockResolvedValue({
      id: 'new-doc', applicationId: 'app-1', status: OnboardingDocumentStatus.PENDING,
      type: 'LICENSE', categoryId: 'cat-a', expiresAt: new Date('2027-12-31T00:00:00.000Z'),
      replacesDocumentId: 'old-doc',
      application: { id: 'app-1', providerId: 'provider-1', provider: { userId: 'user-1' } },
      replacesDocument: {
        id: 'old-doc', applicationId: 'app-1', type: 'LICENSE',
        categoryId: 'cat-a', status: OnboardingDocumentStatus.EXPIRED,
      },
    });
    prisma.providerOffering.findMany.mockResolvedValue([{
      id: 'offering-a', complianceWasActive: true, service: { categoryId: 'cat-a' },
    }]);
    await service.review('new-doc', 'reviewer-1', { decision: 'APPROVED' });
    expect(prisma.onboardingDocument.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'old-doc', status: { not: OnboardingDocumentStatus.REPLACED } }),
      data: { status: OnboardingDocumentStatus.REPLACED },
    }));
    expect(prisma.providerOffering.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'offering-a', complianceSuspendedAt: { not: null } },
      data: expect.objectContaining({ isActive: true, complianceSuspendedAt: null }),
    }));
  });

  it('does not restore offerings while another expired provider-wide document remains', async () => {
    prisma.onboardingDocument.findUnique.mockResolvedValue({
      id: 'new-doc', applicationId: 'app-1', status: OnboardingDocumentStatus.PENDING,
      type: 'LICENSE', categoryId: 'cat-a', expiresAt: new Date('2027-12-31T00:00:00.000Z'),
      replacesDocumentId: 'old-doc',
      application: { id: 'app-1', providerId: 'provider-1', provider: { userId: 'user-1' } },
      replacesDocument: {
        id: 'old-doc', applicationId: 'app-1', type: 'LICENSE',
        categoryId: 'cat-a', status: OnboardingDocumentStatus.EXPIRED,
      },
    });
    prisma.providerOffering.findMany.mockResolvedValue([{
      id: 'offering-a', complianceWasActive: true, service: { categoryId: 'cat-a' },
    }]);
    prisma.onboardingDocument.findFirst.mockResolvedValue({ id: 'another-expired' });
    await service.review('new-doc', 'reviewer-1', { decision: 'APPROVED' });
    expect(prisma.providerOffering.updateMany).not.toHaveBeenCalled();
  });
});
