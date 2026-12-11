import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RuntimeFlagChangeStatus } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/token/jwt-payload.interface';
import { PermissionsGuard } from '../iam/authorization/permissions.guard';
import { RequirePermissions } from '../iam/authorization/require-permissions.decorator';
import { RuntimeFlagsService } from './runtime-flags.service';
import { SetRuntimeFlagDto } from './dto/set-runtime-flag.dto';
import { ReviewRuntimeFlagDto } from './dto/review-runtime-flag.dto';

@ApiTags('Runtime flags')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller({ path: 'runtime-flags', version: '1' })
export class RuntimeFlagsController {
  constructor(private readonly flags: RuntimeFlagsService) {}

  @Get()
  @RequirePermissions('runtime-flags.view')
  list() {
    return this.flags.list();
  }

  @Get('requests')
  @RequirePermissions('runtime-flags.view')
  listRequests(@Query('status') status?: RuntimeFlagChangeStatus) {
    return this.flags.listRequests(status);
  }

  /** Existing PUT endpoint now creates a pending proposal; it never changes a live flag. */
  @Put(':key')
  @RequirePermissions('runtime-flags.view', 'runtime-flags.manage')
  request(@Param('key') key: string, @Body() dto: SetRuntimeFlagDto,
    @CurrentUser() actor: AuthenticatedUser) {
    return this.flags.requestChange(key, dto.enabled, dto.reason, actor.id, dto.expiresAt);
  }

  @Post('requests/:id/approve')
  @RequirePermissions('runtime-flags.view', 'runtime-flags.manage')
  approve(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.flags.approveChange(id, actor.id);
  }

  @Post('requests/:id/reject')
  @RequirePermissions('runtime-flags.view', 'runtime-flags.manage')
  reject(@Param('id') id: string, @Body() dto: ReviewRuntimeFlagDto,
    @CurrentUser() actor: AuthenticatedUser) {
    return this.flags.rejectChange(id, actor.id, dto.reason);
  }
}
