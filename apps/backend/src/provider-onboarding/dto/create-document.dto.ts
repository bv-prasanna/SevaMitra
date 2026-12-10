import { ApiProperty } from '@nestjs/swagger';
import { OnboardingDocumentType } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  IsDateString,
  Matches,
  IsUUID,
} from 'class-validator';

export class CreateDocumentDto {
  @ApiProperty({
    enum: OnboardingDocumentType,
    example: OnboardingDocumentType.IDENTITY,
  })
  @IsEnum(OnboardingDocumentType)
  type: OnboardingDocumentType;

  @ApiProperty({
    example: 'https://example.com/uploads/aadhaar-front.jpg',
    description:
      'A reference URL — no upload endpoint exists yet (Media/Document module is Phase 1b), this is trusted as given for now',
  })
  @IsUrl()
  fileUrl: string;

  @ApiProperty({ example: 'Aadhaar card, front', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string;

  @ApiProperty({ required: false, description: 'Optional expiry date for a regulated/compliance document' })
  @IsOptional()
  @IsDateString()
  @Matches(/^(?:\\d{4}-\\d{2}-\\d{2}|\\d{4}-\\d{2}-\\d{2}T.+(?:Z|[+-]\\d{2}:\\d{2}))$/)
  expiresAt?: string;

  @ApiProperty({ required: false, description: 'Optional service category; omitted means provider-wide compliance scope' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({ required: false, description: 'Document being renewed/replaced' })
  @IsOptional()
  @IsUUID()
  replacesDocumentId?: string;
}
