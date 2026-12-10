import {
  Controller,
  Headers,
  HttpCode,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { DocumentComplianceService } from './document-compliance.service';
import { validProviderDocumentCronSignature } from './document-compliance-cron-signature';

@ApiExcludeController()
@Controller({ path: 'internal/provider-documents', version: '1' })
export class DocumentComplianceCronController {
  constructor(
    private readonly config: ConfigService,
    private readonly compliance: DocumentComplianceService,
  ) {}

  @Post('process-expired')
  @HttpCode(200)
  async processExpired(
    @Headers('x-sevamitra-cron-timestamp') timestamp?: string,
    @Headers('x-sevamitra-cron-signature') signature?: string,
  ) {
    const secret = this.config.get<string>('NOTIFICATION_CRON_SECRET');
    if (!secret || secret.length < 32) {
      throw new ServiceUnavailableException('Provider document scheduler is not configured');
    }
    if (!validProviderDocumentCronSignature(secret, timestamp, signature)) {
      throw new UnauthorizedException('Invalid provider document scheduler authorization');
    }
    const [expiry, reminders] = await Promise.all([
      this.compliance.processExpiredDocuments(),
      this.compliance.processExpiringDocumentReminders(),
    ]);
    return {
      ...expiry,
      reminderExamined: reminders.examined,
      reminders30: reminders.reminders30,
      reminders7: reminders.reminders7,
      reminderSkipped: reminders.skipped,
    };
  }
}
