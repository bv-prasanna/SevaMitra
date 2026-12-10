import { OnboardingDocumentStatus } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

export class ListComplianceDocumentsDto {
  @IsOptional()
  @IsEnum(OnboardingDocumentStatus)
  status?: OnboardingDocumentStatus;
}
