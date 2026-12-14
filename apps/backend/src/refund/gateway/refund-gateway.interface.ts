import { ServiceUnavailableException } from '@nestjs/common';
export const REFUND_GATEWAY = Symbol('REFUND_GATEWAY');

export class RefundNotConfiguredException extends ServiceUnavailableException {
  constructor() {
    super('Automatic refunds are disabled until reconciliation is approved');
  }
}

export type RefundGatewayStatus = 'processed' | 'pending' | 'failed';

/** A gateway refund targets one captured payment, not a booking aggregate. */
export interface RefundGateway {
  initiateRefund(
    gatewayPaymentId: string,
    amount: number,
    currency: string,
    idempotencyKey: string,
  ): Promise<{ refundReference: string; status: RefundGatewayStatus }>;
}
