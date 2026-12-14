import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IamModule } from '../iam/iam.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PrivacyController } from './privacy.controller';
import { PrivacyAdminController } from './privacy-admin.controller';
import { PrivacyService } from './privacy.service';

@Module({
  imports: [AuthModule, IamModule, PrismaModule],
  controllers: [PrivacyController, PrivacyAdminController],
  providers: [PrivacyService],
})
export class PrivacyModule {}
