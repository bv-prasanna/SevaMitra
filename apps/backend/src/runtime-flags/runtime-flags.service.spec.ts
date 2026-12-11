import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { RuntimeFlagsService } from './runtime-flags.service';
import type { PrismaService } from '../prisma/prisma.service';

describe('RuntimeFlagsService', () => {
  const tx = {
    runtimeFlagChange: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    runtimeFlag: { upsert: jest.fn() },
  };
  const prisma = {
    runtimeFlag: { findMany: jest.fn() },
    runtimeFlagChange: { create: jest.fn(), findMany: jest.fn() },
    $transaction: jest.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  };
  let flags: RuntimeFlagsService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.runtimeFlag.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation(async (work: (client: typeof tx) => unknown) => work(tx));
    flags = new RuntimeFlagsService(prisma as unknown as PrismaService);
  });

  it('discovery denies an entire area during maintenance', async () => {
    prisma.runtimeFlag.findMany.mockResolvedValue([{key:'bookings.enabled',enabled:false}]);
    await expect(flags.filterDiscoverableServiceIds(['svc-1','svc-2'],'town')).resolves.toEqual(new Set());
  });

  it('pilot mode denies unknown geographies and allows an explicitly enabled area', async () => {
    prisma.runtimeFlag.findMany.mockResolvedValue([{key:'pilot.enabled',enabled:true}]);
    await expect(flags.filterDiscoverableServiceIds(['svc-1'],'town')).resolves.toEqual(new Set());
    prisma.runtimeFlag.findMany.mockResolvedValue([
      {key:'pilot.enabled',enabled:true}, {key:'geography.town.enabled',enabled:true},
    ]);
    await expect(flags.filterDiscoverableServiceIds(['svc-1'],'town')).resolves.toEqual(new Set(['svc-1']));
  });

  it('discovery hides only disabled services', async () => {
    prisma.runtimeFlag.findMany.mockResolvedValue([{key:'service.blocked.enabled',enabled:false}]);
    await expect(flags.filterDiscoverableServiceIds(['allowed','blocked'],'town')).resolves.toEqual(new Set(['allowed']));
  });

  it('empty discovery never queries the database', async () => {
    await expect(flags.filterDiscoverableServiceIds([],'town')).resolves.toEqual(new Set());
    expect(prisma.runtimeFlag.findMany).not.toHaveBeenCalled();
  });

  it('blocks maintenance mode and queries only unexpired overrides', async () => {
    prisma.runtimeFlag.findMany.mockResolvedValue([{key:'bookings.enabled',enabled:false}]);
    await expect(flags.assertBookingAllowed('service-1','town-1')).rejects.toThrow(ConflictException);
    expect(prisma.runtimeFlag.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: expect.any(Array) }),
    }));
  });

  it('rejects invalid flag keys and expired proposal dates', async () => {
    await expect(flags.requestChange('!!', false, 'safety pause', 'user-1')).rejects.toThrow(BadRequestException);
    await expect(flags.requestChange('bookings.enabled', false, 'safety pause', 'user-1', '2020-01-01T00:00:00Z')).rejects.toThrow(BadRequestException);
    expect(prisma.runtimeFlagChange.create).not.toHaveBeenCalled();
  });

  it('creates a pending request instead of mutating the live flag', async () => {
    prisma.runtimeFlagChange.create.mockResolvedValue({id:'change-1',status:'PENDING'});
    await expect(flags.requestChange('bookings.enabled', false, 'planned maintenance', 'user-1'))
      .resolves.toMatchObject({status:'PENDING'});
    expect(prisma.runtimeFlagChange.create).toHaveBeenCalledWith({data:expect.objectContaining({
      key:'bookings.enabled', enabled:false, requestedById:'user-1', expiresAt:null,
    })});
  });

  it('prevents self-approval', async () => {
    tx.runtimeFlagChange.findUnique.mockResolvedValue({id:'c1',status:'PENDING',requestedById:'same-user'});
    await expect(flags.approveChange('c1','same-user')).rejects.toThrow(ForbiddenException);
    expect(tx.runtimeFlag.upsert).not.toHaveBeenCalled();
  });

  it('approves atomically and applies the requested value only after a second operator approves', async () => {
    tx.runtimeFlagChange.findUnique.mockResolvedValue({
      id:'c1',key:'bookings.enabled',enabled:false,reason:'planned maintenance',
      expiresAt:null,status:'PENDING',requestedById:'requester',
    });
    tx.runtimeFlagChange.updateMany.mockResolvedValue({count:1});
    tx.runtimeFlag.upsert.mockResolvedValue({key:'bookings.enabled',enabled:false});
    tx.runtimeFlagChange.findUniqueOrThrow.mockResolvedValue({id:'c1',status:'APPROVED'});
    await expect(flags.approveChange('c1','reviewer')).resolves.toMatchObject({status:'APPROVED'});
    expect(tx.runtimeFlag.upsert).toHaveBeenCalledWith({where:{key:'bookings.enabled'},create:expect.objectContaining({
      enabled:false,updatedBy:'reviewer',expiresAt:null,
    }),update:expect.objectContaining({enabled:false,updatedBy:'reviewer',expiresAt:null})});
  });

  it('rejects a second concurrent approval without applying a flag', async () => {
    tx.runtimeFlagChange.findUnique.mockResolvedValue({
      id:'c1',key:'bookings.enabled',enabled:false,reason:'planned maintenance',
      expiresAt:null,status:'PENDING',requestedById:'requester',
    });
    tx.runtimeFlagChange.updateMany.mockResolvedValue({count:0});
    await expect(flags.approveChange('c1','reviewer')).rejects.toThrow(ConflictException);
    expect(tx.runtimeFlag.upsert).not.toHaveBeenCalled();
  });

  it('requires a different reviewer and a reason to reject', async () => {
    await expect(flags.rejectChange('c1','reviewer','no')).rejects.toThrow(BadRequestException);
    tx.runtimeFlagChange.findUnique.mockResolvedValue({id:'c1',status:'PENDING',requestedById:'reviewer'});
    await expect(flags.rejectChange('c1','reviewer','risk not accepted')).rejects.toThrow(ForbiddenException);
  });
});
