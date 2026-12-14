import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RefundGateway, RefundGatewayStatus } from './refund-gateway.interface';

/** Razorpay refund adapter. Unknown network outcomes are deliberately not retried here. */
@Injectable()
export class RazorpayRefundGateway implements RefundGateway {
  constructor(private readonly config: ConfigService) {}

  private credentials() {
    const id = this.config.get<string>('RAZORPAY_KEY_ID');
    const secret = this.config.get<string>('RAZORPAY_KEY_SECRET');
    if (!id || !secret) throw new ServiceUnavailableException('Razorpay gateway is not configured');
    return { id, secret };
  }

  private toPaise(amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Invalid refund amount');
    const paise = Math.round(amount * 100);
    if (!Number.isSafeInteger(paise) || Math.abs(paise - amount * 100) > 0.000001) {
      throw new BadRequestException('Refund amount must be in exact paise');
    }
    return paise;
  }

  async initiateRefund(gatewayPaymentId: string, amount: number, currency: string, idempotencyKey: string): Promise<{ refundReference: string; status: RefundGatewayStatus }> {
    if (!/^pay_[A-Za-z0-9_-]{3,100}$/.test(gatewayPaymentId)) throw new BadRequestException('Invalid Razorpay payment identifier');
    if (currency !== 'INR') throw new BadRequestException('Only INR refunds are enabled');
    if (!/^[a-f0-9]{64}$/.test(idempotencyKey)) throw new BadRequestException('Invalid refund idempotency key');
    const { id, secret } = this.credentials();
    let response: Response;
    try {
      response = await fetch('https://api.razorpay.com/v1/payments/' + encodeURIComponent(gatewayPaymentId) + '/refund', {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64'),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ amount: this.toPaise(amount), notes: { sevamitra_refund_key: idempotencyKey } }),
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      throw new ServiceUnavailableException('Razorpay refund outcome is unknown; manual reconciliation is required');
    }
    if (!response.ok) {
      // A non-success response is not assumed to mean that no refund was created;
      // keep the caller's transaction in UNKNOWN for reconciliation.
      throw new ServiceUnavailableException('Razorpay refund outcome requires reconciliation');
    }
    let payload: { id?: string; status?: string; amount?: number; payment_id?: string };
    try { payload = await response.json() as typeof payload; }
    catch { throw new ServiceUnavailableException('Razorpay refund response is invalid; reconcile manually'); }
    if (typeof payload.id !== 'string' || !payload.id.startsWith('rfnd_') ||
        payload.payment_id !== gatewayPaymentId || payload.amount !== this.toPaise(amount)) {
      throw new ServiceUnavailableException('Razorpay refund response did not match the requested payment and amount');
    }
    const status: RefundGatewayStatus = payload.status === 'processed' ? 'processed'
      : payload.status === 'failed' ? 'failed' : 'pending';
    return { refundReference: payload.id, status };
  }
}
