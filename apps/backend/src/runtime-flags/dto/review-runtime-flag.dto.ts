import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ReviewRuntimeFlagDto {
  @ApiProperty({ description: 'Reason for rejecting the proposed operational change' })
  @IsString()
  @MinLength(8)
  @MaxLength(500)
  reason: string;
}
