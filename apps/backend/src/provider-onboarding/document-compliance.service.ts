import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationChannel, NotificationStatus, OnboardingDocumentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReviewDocumentDto } from './dto/review-document.dto';

@Injectable()
export class DocumentComplianceService {
  constructor(private readonly prisma: PrismaService) {}

  listForReview(status?: OnboardingDocumentStatus) {
    return this.prisma.onboardingDocument.findMany({
      where: { status: status ?? OnboardingDocumentStatus.PENDING },
      include: {
        category: { select: { id: true, name: true } },
        application: { include: { provider: { select: { id: true, fullName: true, businessName: true } } } },
        replacesDocument: { select: { id: true, status: true, expiresAt: true } },
        activities: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
      take: 100,
    });
  }

  async review(documentId: string, reviewerId: string, dto: ReviewDocumentDto) {
    return this.prisma.$transaction(async (tx) => {
      const document = await tx.onboardingDocument.findUnique({
        where: { id: documentId },
        include: {
          application: { select: { id: true, providerId: true, provider: { select: { userId: true } } } },
          replacesDocument: true,
        },
      });
      if (!document) throw new NotFoundException('Provider document not found');
      if ([OnboardingDocumentStatus.EXPIRED, OnboardingDocumentStatus.REPLACED].includes(document.status)) {
        throw new ConflictException('Expired or replaced documents cannot be reviewed');
      }
      const now = new Date();
      if (dto.decision === 'APPROVED' && document.expiresAt && document.expiresAt <= now) {
        throw new ConflictException('An expired document cannot be approved; upload a renewal');
      }
      if (document.replacesDocumentId) {
        const previous = document.replacesDocument;
        if (
          !previous ||
          previous.applicationId !== document.applicationId ||
          previous.type !== document.type ||
          previous.categoryId !== document.categoryId ||
          previous.status === OnboardingDocumentStatus.REPLACED
        ) {
          throw new ConflictException('Renewal must replace a document of the same type and service category');
        }
      }

      const nextStatus = dto.decision === 'APPROVED'
        ? OnboardingDocumentStatus.APPROVED
        : OnboardingDocumentStatus.REJECTED;
      const changed = await tx.onboardingDocument.updateMany({
        where: {
          id: documentId,
          status: document.status,
          ...(dto.decision === 'APPROVED' && document.expiresAt
            ? { expiresAt: { gt: now } }
            : {}),
        },
        data: {
          status: nextStatus,
          reviewedAt: now,
          reviewedById: reviewerId,
          reviewNote: dto.reviewNote?.trim() || null,
        },
      });
      if (changed.count !== 1) throw new ConflictException('Document changed during review');
      await tx.onboardingDocumentActivity.create({
        data: {
          documentId,
          action: 'REVIEW_' + dto.decision,
          fromStatus: document.status,
          toStatus: nextStatus,
          actorId: reviewerId,
          note: dto.reviewNote?.trim() || null,
        },
      });

      if (dto.decision === 'APPROVED' && document.replacesDocumentId) {
        const replaced = await tx.onboardingDocument.updateMany({
          where: {
            id: document.replacesDocumentId,
            applicationId: document.applicationId,
            type: document.type,
            categoryId: document.categoryId,
            status: { not: OnboardingDocumentStatus.REPLACED },
          },
          data: { status: OnboardingDocumentStatus.REPLACED },
        });
        if (replaced.count !== 1) {
          throw new ConflictException('The previous document was already renewed; refresh the application');
        }
        await tx.onboardingDocumentActivity.create({
          data: {
            documentId: document.replacesDocumentId,
            action: 'REPLACED_BY_RENEWAL',
            fromStatus: document.replacesDocument!.status,
            toStatus: OnboardingDocumentStatus.REPLACED,
            actorId: reviewerId,
            note: 'Replaced by approved renewal document ' + documentId,
          },
        });
      }

      if (dto.decision === 'REJECTED') {
        await this.suspendApplicableOfferings(
          tx,
          document.application.providerId,
          document.categoryId,
          now,
          'Compliance document rejected',
        );
        await tx.notification.createMany({
          data: [{
            userId: document.application.provider.userId,
            channel: NotificationChannel.IN_APP,
            title: 'Provider document needs attention',
            body: 'A compliance document was rejected. Review the note and upload a corrected document to restore affected services.',
            status: NotificationStatus.PENDING,
            nextAttemptAt: now,
            deliveryKey: `provider-doc-review:${document.id}:REJECTED:user:${document.application.provider.userId}`,
          }],
          skipDuplicates: true,
        });
      } else {
        await this.restoreEligibleOfferings(tx, document.application.providerId);
      }

      return tx.onboardingDocument.findUniqueOrThrow({ where: { id: documentId } });
    });
  }

  async processExpiredDocuments(now = new Date()): Promise<{
    examined: number;
    expired: number;
    suspendedOfferings: number;
    skipped: number;
  }> {
    const due = await this.prisma.onboardingDocument.findMany({
      where: {
        expiresAt: { lte: now },
        status: { in: [OnboardingDocumentStatus.PENDING, OnboardingDocumentStatus.APPROVED] },
      },
      select: {
        id: true,
        application: { select: { providerId: true, provider: { select: { userId: true } } } },
        category: { select: { name: true } },
        categoryId: true,
        type: true,
        status: true,
      },
      orderBy: { expiresAt: 'asc' },
      take: 100,
    });
    let expired = 0;
    let suspendedOfferings = 0;
    let skipped = 0;
    for (const document of due) {
      const result = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.onboardingDocument.updateMany({
          where: {
            id: document.id,
            expiresAt: { lte: now },
            status: { in: [OnboardingDocumentStatus.PENDING, OnboardingDocumentStatus.APPROVED] },
          },
          data: { status: OnboardingDocumentStatus.EXPIRED },
        });
        if (changed.count !== 1) return null;
        await tx.onboardingDocumentActivity.create({
          data: {
            documentId: document.id,
            action: 'SYSTEM_EXPIRED',
            fromStatus: document.status,
            toStatus: OnboardingDocumentStatus.EXPIRED,
            actorId: null,
            note: 'Automatically expired by the provider compliance scheduler.',
          },
        });
        const count = await this.suspendApplicableOfferings(
          tx,
          document.application.providerId,
          document.categoryId,
          now,
          'Compliance document expired: ' + document.type,
        );
        const scope = document.category?.name ? ' for ' + document.category.name : ' across provider services';
        await tx.notification.createMany({
          data: [{
            userId: document.application.provider.userId,
            channel: NotificationChannel.IN_APP,
            title: 'Provider compliance document expired',
            body: 'A ' + document.type + ' document has expired' + scope + '. Upload a valid renewal and wait for review to restore affected services.',
            status: NotificationStatus.PENDING,
            nextAttemptAt: now,
            deliveryKey: `provider-doc-expiry:${document.id}:user:${document.application.provider.userId}`,
          }],
          skipDuplicates: true,
        });
        return count;
      });
      if (result === null) skipped++;
      else {
        expired++;
        suspendedOfferings += result;
      }
    }
    return { examined: due.length, expired, suspendedOfferings, skipped };
  }

  private async suspendApplicableOfferings(
    tx: Prisma.TransactionClient,
    providerId: string,
    categoryId: string | null,
    now: Date,
    reason: string,
  ): Promise<number> {
    const result = await tx.providerOffering.updateMany({
      where: {
        providerId,
        isActive: true,
        complianceSuspendedAt: null,
        ...(categoryId ? { service: { is: { categoryId } } } : {}),
      },
      data: {
        isActive: false,
        complianceSuspendedAt: now,
        complianceSuspensionReason: reason,
        complianceWasActive: true,
      },
    });
    return result.count;
  }

  private async restoreEligibleOfferings(
    tx: Prisma.TransactionClient,
    providerId: string,
  ): Promise<void> {
    const suspended = await tx.providerOffering.findMany({
      where: { providerId, complianceSuspendedAt: { not: null } },
      select: { id: true, complianceWasActive: true, service: { select: { categoryId: true } } },
    });
    for (const offering of suspended) {
      const remaining = await tx.onboardingDocument.findFirst({
        where: {
          application: { is: { providerId } },
          status: { in: [OnboardingDocumentStatus.EXPIRED, OnboardingDocumentStatus.REJECTED] },
          OR: [{ categoryId: null }, { categoryId: offering.service.categoryId }],
        },
        select: { id: true },
      });
      if (remaining) continue;
      await tx.providerOffering.updateMany({
        where: { id: offering.id, complianceSuspendedAt: { not: null } },
        data: {
          isActive: offering.complianceWasActive,
          complianceSuspendedAt: null,
          complianceSuspensionReason: null,
          complianceWasActive: false,
        },
      });
    }
  }
}
