import { ApiProperty } from '@nestjs/swagger';
import { OnboardingDocumentType } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional, IsUUID, Matches } from 'class-validator';

export class UploadDocumentDto {
  @ApiProperty({ enum: OnboardingDocumentType })
  @IsEnum(OnboardingDocumentType)
  type: OnboardingDocumentType;

  @ApiProperty({ required: false, description: 'Omit for provider-wide compliance scope' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({ required: false, example: '2027-12-31T00:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  @Matches(/^(?:\\d{4}-\\d{2}-\\d{2}|\\d{4}-\\d{2}-\\d{2}T.+(?:Z|[+-]\\d{2}:\\d{2}))$/)
  expiresAt?: string;

  @ApiProperty({ required: false, description: 'Existing document ID when uploading a renewal' })
  @IsOptional()
  @IsUUID()
  replacesDocumentId?: string;
}
