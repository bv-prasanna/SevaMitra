import { OnboardingDocumentType } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional, IsUUID } from 'class-validator';

export class UploadDocumentDto {
  @IsEnum(OnboardingDocumentType)
  type: OnboardingDocumentType;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @IsOptional()
  @IsUUID()
  replacesDocumentId?: string;
}
