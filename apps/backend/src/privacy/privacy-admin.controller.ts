import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsString, MaxLength, MinLength } from 'class-validator';
import { PrivacyRequestStatus } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/token/jwt-payload.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../iam/authorization/permissions.guard';
import { RequirePermissions } from '../iam/authorization/require-permissions.decorator';
import { PrivacyService } from './privacy.service';

class ReviewPrivacyRequestDto {
  @IsString() @MinLength(8) @MaxLength(1000) note: string;
}
class CompletePrivacyRequestDto {
  @IsString() @MinLength(12) @MaxLength(2000) evidence: string;
}
@ApiTags('Privacy administration')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller({ path: 'privacy/admin/requests', version: '1' })
export class PrivacyAdminController {
  constructor(private readonly privacy: PrivacyService) {}
  @Get() @RequirePermissions('privacy.request.review') list(@Query('status') status?: PrivacyRequestStatus) { return this.privacy.listRequests(status); }
  @Patch(':id/approve') @RequirePermissions('privacy.request.review') approve(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: ReviewPrivacyRequestDto) { return this.privacy.reviewRequest(id, user.id, 'APPROVED', dto.note); }
  @Patch(':id/reject') @RequirePermissions('privacy.request.review') reject(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: ReviewPrivacyRequestDto) { return this.privacy.reviewRequest(id, user.id, 'REJECTED', dto.note); }
  @Patch(':id/complete') @RequirePermissions('privacy.request.review') complete(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: CompletePrivacyRequestDto) { return this.privacy.completeRequest(id, user.id, dto.evidence); }
}
