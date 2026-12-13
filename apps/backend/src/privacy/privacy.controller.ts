import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PrivacyConsentPurpose, PrivacyRequestType } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/token/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PrivacyService } from './privacy.service';

class RecordConsentDto {
  @IsEnum(PrivacyConsentPurpose) purpose: PrivacyConsentPurpose;
  @IsString() @MinLength(1) @MaxLength(40) policyVersion: string;
  @IsBoolean() granted: boolean;
  @IsString() @MaxLength(20) source: string;
  @IsUUID() idempotencyKey: string;
}
class CreatePrivacyRequestDto {
  @IsEnum(PrivacyRequestType) type: PrivacyRequestType;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

@ApiTags('Privacy')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller({ path: 'privacy/me', version: '1' })
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}
  @Get('consents') consents(@CurrentUser() user: AuthenticatedUser) { return this.privacy.listConsents(user.id); }
  @Post('consents') recordConsent(@CurrentUser() user: AuthenticatedUser, @Body() dto: RecordConsentDto) { return this.privacy.recordConsent(user.id, dto); }
  @Get('requests') requests(@CurrentUser() user: AuthenticatedUser) { return this.privacy.listOwnRequests(user.id); }
  @Post('requests') request(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePrivacyRequestDto) { return this.privacy.requestDataAction(user.id, dto.type, dto.reason); }
}
