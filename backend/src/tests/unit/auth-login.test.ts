import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ find: vi.fn(), password: vi.fn(), record: vi.fn() }));
vi.mock('../../repositories/user.repository.js', () => ({
  findUserWithPasswordByEmail: mocks.find, createUser: vi.fn(), findDepartmentById: vi.fn(),
  findOrCreateDefaultDepartment: vi.fn(), findSafeUserById: vi.fn(),
}));
vi.mock('../../utils/password.js', () => ({ verifyPassword: mocks.password, hashPassword: vi.fn() }));
vi.mock('../../repositories/refreshToken.repository.js', () => ({
  createRefreshTokenRecord: mocks.record, findRefreshToken: vi.fn(), revokeRefreshToken: vi.fn(),
}));
import { login } from '../../services/auth.service.js';
const user = { id: 'test-user', email: 'test@example.edu', firstName: 'Test', lastName: 'User',
  employeeId: 'test', departmentId: 'dept', role: 'EMPLOYEE', isActive: true,
  passwordHash: 'hash', totpEnabled: true, totpSecret: 'retired-secret' };
beforeEach(() => { vi.clearAllMocks(); mocks.find.mockResolvedValue({ ...user }); mocks.password.mockResolvedValue(true); });
describe('login after retiring authenticator', () => {
  it('allows an existing authenticator account to sign in with its valid password', async () => {
    const result = await login({ email: user.email, password: 'correct-password' }, {});
    expect(result.accessToken).toBeTruthy();
    expect(result.user.totpEnabled).toBe(false);
    expect(result.user).not.toHaveProperty('totpSecret');
    expect(mocks.record).toHaveBeenCalledOnce();
  });
  it('still rejects incorrect passwords', async () => {
    mocks.password.mockResolvedValue(false);
    await expect(login({ email: user.email, password: 'wrong-password' }, {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it('still rejects inactive accounts', async () => {
    mocks.find.mockResolvedValue({ ...user, isActive: false });
    await expect(login({ email: user.email, password: 'correct-password' }, {})).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
    expect(mocks.record).not.toHaveBeenCalled();
  });
});
