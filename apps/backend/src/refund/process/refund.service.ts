import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Booking,
  BookingParty,
  BookingStatus,
  CommissionScopeType,
  Refund,
  RefundReason,
  RefundStatus,
  RefundGatewayTransactionStatus,
  PaymentStatus,
  PaymentMethod,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { BookingService } from '../../booking/booking.service';
import { PaymentService } from '../../payment/payment.service';
import { OfferingService } from '../../provider-offering/offering.service';
import { ServiceService } from '../../catalogue/service/service.service';
import { CustomerService } from '../../customer/customer.service';
import { REFUND_GATEWAY, RefundNotConfiguredException } from '../gateway/refund-gateway.interface';
import type { RefundGateway } from '../gateway/refund-gateway.interface';

interface ResolvedScope {
  providerId: string;
  serviceId: string;
  categoryId: string;
  townVillageId: string;
}

const PRECEDENCE: {
  scopeType: CommissionScopeType;
  field: keyof ResolvedScope | null;
}[] = [
  { scopeType: CommissionScopeType.PROVIDER, field: 'providerId' },
  { scopeType: CommissionScopeType.SERVICE, field: 'serviceId' },
  { scopeType: CommissionScopeType.CATEGORY, field: 'categoryId' },
  { scopeType: CommissionScopeType.GEOGRAPHY, field: 'townVillageId' },
  { scopeType: CommissionScopeType.PLATFORM, field: null },
];

export type RefundResponse = Omit<Refund, 'idempotencyKey' | 'manualResolvedBy'>;

@Injectable()
export class RefundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingService: BookingService,
    private readonly paymentService: PaymentService,
    private readonly offeringService: OfferingService,
    private readonly serviceService: ServiceService,
    private readonly customerService: CustomerService,
    @Inject(REFUND_GATEWAY) private readonly refundGateway: RefundGateway,
  ) {}

  async process(bookingId: string): Promise<RefundResponse> {
    const booking = await this.bookingService.findByIdOrThrow(bookingId);
    const reason = this.resolveReason(booking);
    const grossPaidAmount = await this.paymentService.sumSucceededAmount(bookingId);
    if (grossPaidAmount === 0) {
      throw new ConflictException('Nothing was paid for this booking — no refund to process');
    }

    const offering = await this.offeringService.findOneActive(booking.offeringId);
    const service = await this.serviceService.findOne(offering.serviceId);
    const policy = await this.resolveApplicablePolicy(reason, {
      providerId: offering.providerId,
      serviceId: offering.serviceId,
      categoryId: service.categoryId,
      townVillageId: booking.townVillageId,
    });
    const refundAmount = Math.round(
      grossPaidAmount * (Number(policy.refundPercentage) / 100) * 100,
    ) / 100;
    const idempotencyKey = createHash('sha256')
      .update([bookingId, reason, policy.id, refundAmount.toFixed(2), booking.currency].join(':'))
      .digest('hex');

    // A gateway refund must be linked to a captured online payment. Cash
    // collections are not sent to Razorpay; they require a separately
    // evidenced manual cash-return workflow.
    const paidPayments = await this.prisma.payment.findMany({
      where: { bookingId, status: PaymentStatus.SUCCEEDED, method: PaymentMethod.ONLINE, gatewayPaymentId: { not: null } },
      orderBy: { createdAt: 'asc' },
    });
    const onlinePaidCents = paidPayments.reduce((sum, payment) => sum + Math.round(Number(payment.amount) * 100), 0);
    const refundCents = Math.round(refundAmount * 100);
    if (onlinePaidCents < refundCents) {
      throw new ConflictException('Refund exceeds captured online payments; reconcile any cash collection manually');
    }
    const allocations: Array<{ paymentId: string; gatewayPaymentId: string; amount: number }> = [];
    let remainingCents = refundCents;
    for (const payment of paidPayments) {
      if (remainingCents <= 0) break;
      const availableCents = Math.round(Number(payment.amount) * 100);
      const amountCents = Math.min(availableCents, remainingCents);
      if (amountCents > 0 && payment.gatewayPaymentId) {
        allocations.push({ paymentId: payment.id, gatewayPaymentId: payment.gatewayPaymentId, amount: amountCents / 100 });
        remainingCents -= amountCents;
      }
    }
    if (remainingCents !== 0 || allocations.length === 0) {
      throw new ConflictException('Captured payments could not be allocated to the refund amount');
    }

    // One aggregate refund per booking, with a separate immutable ledger row
    // for each payment/refund attempt. UNKNOWN is never automatically retried.
    const claim = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`refund:${bookingId}`}))`;
      const existing = await tx.refund.findUnique({ where: { bookingId } });
      if (existing?.status === RefundStatus.PENDING &&
          existing.updatedAt.getTime() <= Date.now() - 5 * 60_000) {
        const unknown = await tx.refund.update({
          where: { id: existing.id },
          data: {
            status: RefundStatus.UNKNOWN,
            failureReason: 'No confirmed refund outcome within five minutes; manual reconciliation is required',
          },
        });
        return { refund: unknown, shouldInitiate: false, transactions: [] as any[] };
      }
      if (existing && existing.status !== RefundStatus.FAILED) {
        throw new ConflictException(
          'Refund is already processed or has an uncertain outcome; reconcile it before retrying',
        );
      }
      const data = {
        reason,
        appliedPolicyId: policy.id,
        grossPaidAmount,
        refundAmount,
        currency: booking.currency,
        idempotencyKey,
        status: RefundStatus.PENDING,
        failureReason: null,
      };
      const refund = existing
        ? await tx.refund.update({ where: { id: existing.id }, data })
        : await tx.refund.create({ data: { bookingId, ...data } });
      const prior = await tx.refundGatewayTransaction.findMany({
        where: { refundId: refund.id },
        select: { paymentId: true, attemptNo: true },
      });
      for (const allocation of allocations) {
        const previousAttempts = prior.filter((row: { paymentId: string }) => row.paymentId === allocation.paymentId)
          .map((row: { attemptNo: number }) => row.attemptNo);
        const attemptNo = previousAttempts.length ? Math.max(...previousAttempts) + 1 : 1;
        const transactionKey = createHash('sha256')
          .update([refund.idempotencyKey, allocation.paymentId, allocation.amount.toFixed(2), String(attemptNo)].join(':'))
          .digest('hex');
        await tx.refundGatewayTransaction.create({
          data: {
            refundId: refund.id,
            paymentId: allocation.paymentId,
            amount: allocation.amount,
            currency: booking.currency,
            idempotencyKey: transactionKey,
            attemptNo,
            status: RefundGatewayTransactionStatus.PENDING,
          },
        });
      }
      const transactions = await tx.refundGatewayTransaction.findMany({
        where: { refundId: refund.id, status: RefundGatewayTransactionStatus.PENDING },
        orderBy: { createdAt: 'asc' },
      });
      return { refund, shouldInitiate: true, transactions };
    });
    if (!claim.shouldInitiate) return this.toResponse(claim.refund);

    const references: string[] = [];
    for (const transaction of claim.transactions) {
      const allocation = allocations.find((item) => item.paymentId === transaction.paymentId);
      if (!allocation) continue;
      try {
        const result = await this.refundGateway.initiateRefund(
          allocation.gatewayPaymentId,
          Number(transaction.amount),
          transaction.currency,
          transaction.idempotencyKey,
        );
        references.push(result.refundReference);
        const status = result.status === 'processed' ? RefundGatewayTransactionStatus.REFUNDED
          : result.status === 'failed' ? RefundGatewayTransactionStatus.FAILED
          : RefundGatewayTransactionStatus.UNKNOWN;
        await this.prisma.refundGatewayTransaction.update({
          where: { id: transaction.id },
          data: {
            status,
            gatewayRefundId: result.refundReference,
            refundedAt: status === RefundGatewayTransactionStatus.REFUNDED ? new Date() : null,
            failureReason: status === RefundGatewayTransactionStatus.UNKNOWN ? 'Gateway refund is pending; reconcile before retrying' : null,
          },
        });
      } catch (error) {
        const definitelyNotSubmitted = error instanceof RefundNotConfiguredException;
        await this.prisma.refundGatewayTransaction.update({
          where: { id: transaction.id },
          data: {
            status: definitelyNotSubmitted ? RefundGatewayTransactionStatus.FAILED : RefundGatewayTransactionStatus.UNKNOWN,
            failureReason: error instanceof Error ? error.message.slice(0, 300) : 'Refund outcome is unknown',
          },
        });
      }
    }

    const transactionStates = await this.prisma.refundGatewayTransaction.findMany({
      where: { refundId: claim.refund.id },
    });
    const currentAttempt = transactionStates.filter((row: { attemptNo: number }) =>
      claim.transactions.some((item: { id: string }) => item.id === row.id));
    const allRefunded = currentAttempt.length > 0 && currentAttempt.every((row: { status: RefundGatewayTransactionStatus }) => row.status === RefundGatewayTransactionStatus.REFUNDED);
    const allFailed = currentAttempt.length > 0 && currentAttempt.every((row: { status: RefundGatewayTransactionStatus }) => row.status === RefundGatewayTransactionStatus.FAILED);
    const aggregateStatus = allRefunded ? RefundStatus.REFUNDED : allFailed ? RefundStatus.FAILED : RefundStatus.UNKNOWN;
    const updated = await this.prisma.refund.update({
      where: { id: claim.refund.id },
      data: {
        status: aggregateStatus,
        refundReference: references.length ? JSON.stringify(references) : null,
        refundedAt: aggregateStatus === RefundStatus.REFUNDED ? new Date() : null,
        failureReason: aggregateStatus === RefundStatus.UNKNOWN
          ? 'One or more gateway refund outcomes require reconciliation'
          : aggregateStatus === RefundStatus.FAILED ? 'Gateway confirmed that no refund was completed' : null,
      },
    });
    return this.toResponse(updated);
  }

  async resolveManual(
    id: string,
    actorUserId: string,
    outcome: 'REFUNDED' | 'FAILED',
    note: string,
  ): Promise<RefundResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.refund.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Refund not found');
      if (current.status !== RefundStatus.UNKNOWN) {
        throw new ConflictException('Only UNKNOWN refunds can be manually resolved');
      }
      const now = new Date();
      await tx.refundGatewayTransaction.updateMany({
        where: { refundId: id, status: { in: [RefundGatewayTransactionStatus.PENDING, RefundGatewayTransactionStatus.UNKNOWN] } },
        data: { status: outcome === 'REFUNDED' ? RefundGatewayTransactionStatus.REFUNDED : RefundGatewayTransactionStatus.FAILED,
          refundedAt: outcome === 'REFUNDED' ? new Date() : null, failureReason: null },
      });
      const updated = await tx.refund.update({
        where: { id },
        data: {
          status: outcome === 'REFUNDED' ? RefundStatus.REFUNDED : RefundStatus.FAILED,
          manualResolutionNote: note,
          manualResolvedBy: actorUserId,
          manualResolvedAt: now,
          ...(outcome === 'REFUNDED'
            ? { refundedAt: now, failureReason: null }
            : { refundedAt: null, failureReason: 'Refund manually confirmed as not completed' }),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId,
          httpMethod: 'POST',
          routePath: '/api/v1/refund/:id/resolve',
          entityId: id,
          statusCode: 200,
          ipAddress: null,
          outcome: 'SUCCESS',
        },
      });
      return this.toResponse(updated);
    });
    return updated;
  }

  async list(): Promise<RefundResponse[]> {
    const refunds = await this.prisma.refund.findMany({ orderBy: { createdAt: 'desc' } });
    return refunds.map((refund) => this.toResponse(refund));
  }

  async findOne(id: string): Promise<RefundResponse> {
    const refund = await this.prisma.refund.findUnique({ where: { id } });
    if (!refund) {
      throw new NotFoundException('Refund not found');
    }
    return this.toResponse(refund);
  }

  async listAsCustomer(userId: string): Promise<RefundResponse[]> {
    const customer = await this.customerService.getActiveProfileOrThrow(userId);
    const refunds = await this.prisma.refund.findMany({
      where: { booking: { customerId: customer.id } },
      orderBy: { createdAt: 'desc' },
    });
    return refunds.map((refund) => this.redactCustomerResolution(this.toResponse(refund)));
  }

  async findAsCustomer(userId: string, id: string): Promise<RefundResponse> {
    const customer = await this.customerService.getActiveProfileOrThrow(userId);
    const refund = await this.prisma.refund.findUnique({
      where: { id },
      include: { booking: true },
    });
    if (!refund || refund.booking.customerId !== customer.id) {
      throw new NotFoundException('Refund not found');
    }
    return this.redactCustomerResolution(this.toResponse(refund));
  }

  private toResponse(refund: Refund): RefundResponse {
    const { idempotencyKey, manualResolvedBy, ...response } = refund;
    void idempotencyKey;
    void manualResolvedBy;
    return response;
  }

  private redactCustomerResolution(refund: RefundResponse): RefundResponse {
    return {
      ...refund,
      manualResolutionNote: null,
      manualResolvedAt: null,
    };
  }

  /**
   * Maps a terminal Booking outcome to the one RefundReason it can ever
   * correspond to. A Booking that is REQUESTED, ACCEPTED, or COMPLETED is
   * not refund-eligible — COMPLETED in particular is deliberately absent:
   * Commission only calculates for COMPLETED bookings, so a booking is
   * structurally either commissioned or (potentially) refunded, never
   * both. See docs/modules/REFUND_IMPLEMENTATION.md §1.
   */
  private resolveReason(booking: Booking): RefundReason {
    if (booking.status === BookingStatus.REJECTED) {
      return RefundReason.BOOKING_REJECTED;
    }
    if (booking.status === BookingStatus.CANCELLED) {
      return booking.cancelledBy === BookingParty.CUSTOMER
        ? RefundReason.CUSTOMER_CANCELLED
        : RefundReason.PROVIDER_CANCELLED;
    }
    if (booking.status === BookingStatus.NO_SHOW) {
      return booking.noShowBy === BookingParty.CUSTOMER
        ? RefundReason.CUSTOMER_NO_SHOW
        : RefundReason.PROVIDER_NO_SHOW;
    }
    throw new ConflictException(
      `Booking is not eligible for a refund from its current status (${booking.status})`,
    );
  }

  /** Same fixed precedence as Commission, additionally filtered by reason — see docs/modules/COMMISSION_IMPLEMENTATION.md §4.1. */
  private async resolveApplicablePolicy(
    reason: RefundReason,
    scope: ResolvedScope,
  ) {
    for (const { scopeType, field } of PRECEDENCE) {
      const policy = await this.prisma.refundPolicy.findFirst({
        where: {
          scopeType,
          reason,
          isActive: true,
          ...(field ? { [field]: scope[field] } : {}),
        },
      });
      if (policy) {
        return policy;
      }
    }
    throw new ConflictException(
      `No refund policy applies for ${reason} and no PLATFORM default is configured`,
    );
  }
}
