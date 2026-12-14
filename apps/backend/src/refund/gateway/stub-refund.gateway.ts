import { Injectable } from '@nestjs/common';
import type { RefundGateway, RefundGatewayStatus } from './refund-gateway.interface';

@Injectable()
export class StubRefundGateway implements RefundGateway {
  async initiateRefund(_paymentId: string, _amount: number, _currency: string, _idempotencyKey: string): Promise<{ refundReference: string; status: RefundGatewayStatus }> {
    return { refundReference: 'stub_refund_' + Date.now(), status: 'processed' };
  }
}
