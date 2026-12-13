import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class SetRuntimeFlagDto {
  @ApiProperty()
  @IsBoolean()
  enabled: boolean;

  @ApiProperty({ description: 'Audit reason for this operational change' })
  @IsString()
  @MinLength(8)
  @MaxLength(500)
  reason: string;

  @ApiPropertyOptional({ description: 'Optional expiry instant in ISO-8601; expired overrides fall back to the configured safe default' })
  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}
