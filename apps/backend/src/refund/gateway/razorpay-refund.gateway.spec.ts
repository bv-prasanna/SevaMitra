import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { RazorpayRefundGateway } from './razorpay-refund.gateway';
import type { ConfigService } from '@nestjs/config';

describe('RazorpayRefundGateway', () => {
  const config = { get: jest.fn((key: string) => key === 'RAZORPAY_KEY_ID' ? 'rzp_test_key' : 'test_secret') };
  const gateway = new RazorpayRefundGateway(config as unknown as ConfigService);
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.clearAllMocks(); });

  it('sends a paise amount against the exact captured payment and returns gateway status', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'rfnd_12345', payment_id: 'pay_12345', amount: 12500, status: 'processed' }) });
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(gateway.initiateRefund('pay_12345', 125, 'INR', 'a'.repeat(64))).resolves.toEqual({ refundReference: 'rfnd_12345', status: 'processed' });
    expect(fetchMock).toHaveBeenCalledWith('https://api.razorpay.com/v1/payments/pay_12345/refund', expect.objectContaining({ method: 'POST', body: expect.stringContaining('"amount":12500') }));
  });

  it('rejects non-INR and invalid paise amounts before network calls', async () => {
    const fetchMock = jest.fn(); global.fetch = fetchMock as unknown as typeof fetch;
    await expect(gateway.initiateRefund('pay_12345', 10, 'USD', 'a'.repeat(64))).rejects.toBeInstanceOf(BadRequestException);
    await expect(gateway.initiateRefund('pay_12345', 10.001, 'INR', 'a'.repeat(64))).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats a network timeout as an unknown outcome', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('timeout')) as unknown as typeof fetch;
    await expect(gateway.initiateRefund('pay_12345', 10, 'INR', 'a'.repeat(64))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('does not accept a response for a different payment or amount', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'rfnd_12345', payment_id: 'pay_other', amount: 1000, status: 'processed' }) }) as unknown as typeof fetch;
    await expect(gateway.initiateRefund('pay_12345', 10, 'INR', 'a'.repeat(64))).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
