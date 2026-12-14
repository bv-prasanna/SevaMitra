import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrivacyConsentPurpose, PrivacyRequestStatus, PrivacyRequestType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PrivacyService {
  constructor(private readonly prisma: PrismaService) {}

  async recordConsent(userId: string, input: { purpose: PrivacyConsentPurpose; policyVersion: string; granted: boolean; source: string; idempotencyKey: string }) {
    const policyVersion = input.policyVersion.trim();
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(policyVersion)) throw new BadRequestException('Invalid policy version');
    if (!['CUSTOMER_APP', 'PROVIDER_APP', 'WEB'].includes(input.source)) throw new BadRequestException('Invalid consent source');
    try {
      return await this.prisma.privacyConsent.create({ data: { ...input, policyVersion, userId } });
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        const existing = await this.prisma.privacyConsent.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
        if (existing && existing.userId === userId && existing.purpose === input.purpose && existing.policyVersion === policyVersion && existing.granted === input.granted && existing.source === input.source) return existing;
        throw new ConflictException('Consent idempotency key has already been used');
      }
      throw error;
    }
  }

  async listConsents(userId: string) {
    return this.prisma.privacyConsent.findMany({ where: { userId }, orderBy: { capturedAt: 'desc' } });
  }

  async requestDataAction(userId: string, type: PrivacyRequestType, reason?: string) {
    const existing = await this.prisma.dataSubjectRequest.findFirst({
      where: { userId, type, status: { in: [PrivacyRequestStatus.SUBMITTED, PrivacyRequestStatus.UNDER_REVIEW, PrivacyRequestStatus.APPROVED] } },
      orderBy: { requestedAt: 'desc' },
    });
    if (existing) return existing;
    return this.prisma.dataSubjectRequest.create({ data: { userId, type, reason: reason?.trim() || null } });
  }

  async listOwnRequests(userId: string) {
    return this.prisma.dataSubjectRequest.findMany({ where: { userId }, orderBy: { requestedAt: 'desc' } });
  }

  async listRequests(status?: PrivacyRequestStatus) {
    return this.prisma.dataSubjectRequest.findMany({ where: status ? { status } : undefined, orderBy: { requestedAt: 'asc' }, take: 100, include: { user: { select: { id: true, email: true, phoneNumber: true } } } });
  }

  async reviewRequest(id: string, reviewerId: string, decision: 'APPROVED' | 'REJECTED', note: string) {
    const request = await this.prisma.dataSubjectRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Privacy request not found');
    if (request.status !== PrivacyRequestStatus.SUBMITTED && request.status !== PrivacyRequestStatus.UNDER_REVIEW) throw new ConflictException('Privacy request has already been decided');
    if (request.userId === reviewerId) throw new ForbiddenException('A user cannot review their own privacy request');
    const result = await this.prisma.dataSubjectRequest.updateMany({
      where: { id, status: { in: [PrivacyRequestStatus.SUBMITTED, PrivacyRequestStatus.UNDER_REVIEW] } },
      data: { status: decision, reviewedById: reviewerId, reviewedAt: new Date(), resolutionNote: note.trim() },
    });
    if (result.count !== 1) throw new ConflictException('Privacy request was concurrently reviewed');
    return this.prisma.dataSubjectRequest.findUnique({ where: { id } });
  }

  async completeRequest(id: string, reviewerId: string, evidence: string) {
    const request = await this.prisma.dataSubjectRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Privacy request not found');
    if (request.status !== PrivacyRequestStatus.APPROVED) throw new ConflictException('Only an approved request can be completed');
    if (request.userId === reviewerId) throw new ForbiddenException('A user cannot complete their own privacy request');
    const result = await this.prisma.dataSubjectRequest.updateMany({
      where: { id, status: PrivacyRequestStatus.APPROVED },
      data: { status: PrivacyRequestStatus.COMPLETED, reviewedById: reviewerId, reviewedAt: new Date(), resolutionNote: evidence.trim(), completedAt: new Date() },
    });
    if (result.count !== 1) throw new ConflictException('Privacy request was concurrently updated');
    return this.prisma.dataSubjectRequest.findUnique({ where: { id } });
  }
}
