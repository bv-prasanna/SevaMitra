import 'reflect-metadata';
import { PERMISSIONS_KEY } from '../iam/authorization/require-permissions.decorator';
import { RuntimeFlagsController } from './runtime-flags.controller';

describe('RuntimeFlagsController permissions', () => {
  it('allows the dedicated runtime flag viewer to read controls and requests', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RuntimeFlagsController.prototype.list))
      .toEqual(['runtime-flags.view']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RuntimeFlagsController.prototype.listRequests))
      .toEqual(['runtime-flags.view']);
  });

  it('requires the dedicated runtime flag manager permission to propose and review changes', () => {
    const expected = ['runtime-flags.view', 'runtime-flags.manage'];
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RuntimeFlagsController.prototype.request)).toEqual(expected);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RuntimeFlagsController.prototype.approve)).toEqual(expected);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RuntimeFlagsController.prototype.reject)).toEqual(expected);
  });
});
