/**
 * Idempotent — safe to re-run on every deploy. Two jobs:
 * 1. Upsert the fixed permission catalog (src/iam/permission/permission-catalog.ts)
 *    into auth.permissions.
 * 2. Ensure the SUPER_ADMIN system role exists, and — if
 *    IAM_BOOTSTRAP_ADMIN_PHONE or IAM_BOOTSTRAP_ADMIN_EMAIL is set and
 *    matches an existing user — grant it to that user platform-wide. This
 *    solves IAM's bootstrapping problem: the very first admin can't be
 *    granted permissions through the API, because nobody yet holds
 *    `iam.assignment.manage` to call it with (see src/iam/authorization/system-roles.ts).
 *
 * Usage: npm run db:seed
 */
import 'dotenv/config';
import { PrismaClient, ScopeType } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { PERMISSION_CATALOG } from '../src/iam/permission/permission-catalog';
import { SUPER_ADMIN_ROLE } from '../src/iam/authorization/system-roles';

async function main() {
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
  });
  const prisma = new PrismaClient({ adapter });

  try {
    for (const entry of PERMISSION_CATALOG) {
      await prisma.permission.upsert({
        where: { key: entry.key },
        update: { description: entry.description },
        create: entry,
      });
    }
    console.log(`Seeded ${PERMISSION_CATALOG.length} permissions`);

    const superAdminRole = await prisma.role.upsert({
      where: { name: SUPER_ADMIN_ROLE },
      update: {},
      create: {
        name: SUPER_ADMIN_ROLE,
        description: 'Bypasses all permission checks (see AuthorizationService)',
        isSystem: true,
      },
    });
    console.log(`Ensured system role "${SUPER_ADMIN_ROLE}"`);

    // Day-to-day approvals belong to delegated operational roles, not SUPER_ADMIN.
    // These roles have no IAM assignment/manage privileges.
    const operationalRoles = [
      {
        name: 'ONBOARDING_REVIEWER',
        description: 'Review provider and agent applications only',
        permissions: ['provider.onboarding.review', 'agent.review'],
      },
      {
        name: 'FINANCE_MANAGER',
        description: 'Maintain tax/pricing rules and issue validated billing documents',
        permissions: ['finance.tax.manage','finance.pricing.manage','finance.billing.manage','tax.assessment.manage','refund.manage','refund.view','refund.policy.manage','refund.policy.view','settlement.manage','settlement.view','settlement.config.manage','settlement.config.view'],
      },
      {
        name: 'PRIVACY_OFFICER',
        description: 'Review data subject requests and privacy operations',
        permissions: ['privacy.request.review'],
      },
      {
        name: 'INCIDENT_MANAGER',
        description: 'Review, assign, resolve and escalate support incidents',
        permissions: ['incident.manage'],
      },
      {
        name: 'OPERATIONS_MANAGER',
        description: 'Daily marketplace operations, catalogue, serviceability and reporting',
        permissions: [
          'provider.onboarding.review',
          'agent.review',
          'catalogue.manage',
          'geography.manage',
          'serviceability.review',
          'provider.organization.manage',
          'audit.view',
          'incident.manage',
          'runtime-flags.view',
          'runtime-flags.manage',
        ],
      },
    ];
    for (const definition of operationalRoles) {
      const role = await prisma.role.upsert({
        where: { name: definition.name },
        update: { description: definition.description },
        create: { name: definition.name, description: definition.description, isSystem: false },
      });
      const permissions = await prisma.permission.findMany({
        where: { key: { in: definition.permissions } },
      });
      if (permissions.length !== definition.permissions.length) {
        throw new Error('Missing operational permissions. Seed permission catalog first.');
      }
      await prisma.rolePermission.createMany({
        data: permissions.map((permission) => ({ roleId: role.id, permissionId: permission.id })),
        skipDuplicates: true,
      });
      console.log(`Ensured operational role "${definition.name}" with ${permissions.length} permissions`);
    }

    const bootstrapPhone = process.env.IAM_BOOTSTRAP_ADMIN_PHONE;
    const bootstrapEmail = process.env.IAM_BOOTSTRAP_ADMIN_EMAIL;
    if (bootstrapPhone || bootstrapEmail) {
      const user = await prisma.user.findFirst({
        where: {
          OR: [
            bootstrapPhone ? { phoneNumber: bootstrapPhone } : undefined,
            bootstrapEmail ? { email: bootstrapEmail } : undefined,
          ].filter((c): c is NonNullable<typeof c> => c !== undefined),
        },
      });

      if (!user) {
        console.warn(
          'IAM_BOOTSTRAP_ADMIN_PHONE/EMAIL set but no matching user exists yet — skipping bootstrap assignment. Re-run this seed after the user has logged in once.',
        );
      } else {
        const existing = await prisma.userRoleAssignment.findFirst({
          where: {
            userId: user.id,
            roleId: superAdminRole.id,
            scopeType: ScopeType.PLATFORM,
            revokedAt: null,
          },
        });
        if (existing) {
          console.log(`User ${user.id} already holds ${SUPER_ADMIN_ROLE}`);
        } else {
          await prisma.userRoleAssignment.create({
            data: {
              userId: user.id,
              roleId: superAdminRole.id,
              scopeType: ScopeType.PLATFORM,
            },
          });
          console.log(`Granted ${SUPER_ADMIN_ROLE} to user ${user.id}`);
        }
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
