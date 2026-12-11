import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { RuntimeFlagChangeStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const FLAG_KEY = /^[a-z0-9][a-z0-9._-]{1,127}$/;

@Injectable()
export class RuntimeFlagsService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.runtimeFlag.findMany({ orderBy: { key: 'asc' } });
  }

  listRequests(status?: RuntimeFlagChangeStatus) {
    return this.prisma.runtimeFlagChange.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async requestChange(
    key: string,
    enabled: boolean,
    reason: string,
    requestedById: string,
    expiresAt?: string,
  ) {
    if (!FLAG_KEY.test(key)) throw new BadRequestException('Invalid flag key');
    if (!reason?.trim() || reason.trim().length < 8 || reason.length > 500)
      throw new BadRequestException('A reason between 8 and 500 characters is required');
    let expiry: Date | null = null;
    if (expiresAt !== undefined) {
      expiry = new Date(expiresAt);
      if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now())
        throw new BadRequestException('Expiry must be a valid future date');
    }
    return this.prisma.runtimeFlagChange.create({
      data: { key, enabled, reason: reason.trim(), requestedById, expiresAt: expiry },
    });
  }

  async approveChange(id: string, reviewerId: string) {
    return this.prisma.$transaction(async (tx) => {
      const change = await tx.runtimeFlagChange.findUnique({ where: { id } });
      if (!change) throw new NotFoundException('Runtime flag request not found');
      if (change.status !== 'PENDING') throw new ConflictException('Runtime flag request is no longer pending');
      if (change.requestedById === reviewerId)
        throw new ForbiddenException('A different authorized operator must approve this change');

      const now = new Date();
      const claimed = await tx.runtimeFlagChange.updateMany({
        where: { id, status: 'PENDING', requestedById: { not: reviewerId } },
        data: { status: 'APPROVED', reviewedById: reviewerId, reviewedAt: now, approvedAt: now },
      });
      if (claimed.count !== 1) throw new ConflictException('Runtime flag request was already reviewed');

      await tx.runtimeFlag.upsert({
        where: { key: change.key },
        create: {
          key: change.key, enabled: change.enabled, reason: change.reason,
          updatedBy: reviewerId, expiresAt: change.expiresAt,
        },
        update: {
          enabled: change.enabled, reason: change.reason,
          updatedBy: reviewerId, expiresAt: change.expiresAt,
        },
      });
      return tx.runtimeFlagChange.findUniqueOrThrow({ where: { id } });
    });
  }

  async rejectChange(id: string, reviewerId: string, reviewNote: string) {
    if (!reviewNote?.trim() || reviewNote.trim().length < 8 || reviewNote.length > 500)
      throw new BadRequestException('A rejection reason between 8 and 500 characters is required');
    return this.prisma.$transaction(async (tx) => {
      const change = await tx.runtimeFlagChange.findUnique({ where: { id } });
      if (!change) throw new NotFoundException('Runtime flag request not found');
      if (change.status !== 'PENDING') throw new ConflictException('Runtime flag request is no longer pending');
      if (change.requestedById === reviewerId)
        throw new ForbiddenException('The requester cannot review their own change');
      const result = await tx.runtimeFlagChange.updateMany({
        where: { id, status: 'PENDING', requestedById: { not: reviewerId } },
        data: { status: 'REJECTED', reviewedById: reviewerId, reviewedAt: new Date(), reviewNote: reviewNote.trim() },
      });
      if (result.count !== 1) throw new ConflictException('Runtime flag request was already reviewed');
      return tx.runtimeFlagChange.findUniqueOrThrow({ where: { id } });
    });
  }

  /**
   * Discovery and booking evaluate only non-expired overrides. An expired
   * override falls back to the existing safe default (including pilot deny-list).
   */
  async filterDiscoverableServiceIds(serviceIds: string[], townVillageId: string): Promise<Set<string>> {
    if (serviceIds.length === 0) return new Set();
    const unique = [...new Set(serviceIds)];
    const serviceKeys = unique.map(id => `service.${id}.enabled`);
    const keys = ['bookings.enabled', 'pilot.enabled', `geography.${townVillageId}.enabled`, ...serviceKeys];
    const rows = await this.prisma.runtimeFlag.findMany({
      where: { key: { in: keys }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    });
    const flags = new Map(rows.map(row => [row.key, row.enabled]));
    if (flags.get('bookings.enabled') === false) return new Set();
    if (flags.get(`geography.${townVillageId}.enabled`) === false) return new Set();
    if (flags.get('pilot.enabled') === true && flags.get(`geography.${townVillageId}.enabled`) !== true) return new Set();
    return new Set(unique.filter(id => flags.get(`service.${id}.enabled`) !== false));
  }

  async assertBookingAllowed(serviceId: string, townVillageId: string): Promise<void> {
    const keys = ['bookings.enabled', 'pilot.enabled', `service.${serviceId}.enabled`, `geography.${townVillageId}.enabled`];
    const rows = await this.prisma.runtimeFlag.findMany({
      where: { key: { in: keys }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    });
    const flags = new Map(rows.map(item => [item.key, item.enabled]));
    if (flags.get('bookings.enabled') === false)
      throw new ConflictException('Bookings are temporarily unavailable');
    if (flags.get(`service.${serviceId}.enabled`) === false)
      throw new ConflictException('This service has been temporarily disabled');
    if (flags.get(`geography.${townVillageId}.enabled`) === false ||
      (flags.get('pilot.enabled') === true && flags.get(`geography.${townVillageId}.enabled`) !== true))
      throw new ConflictException('Bookings are not enabled for this geography');
  }
}
