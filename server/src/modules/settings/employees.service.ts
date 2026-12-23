import { businessDate } from '@rf/shared';
import { randomToken, hashPassword } from '../../shared/crypto';
import { conflict, notFound, rule } from '../../shared/errors';
import type { Uow } from '../../shared/uow';
import { setPassword } from '../auth/auth.service';
import { requirePerm } from '../../shared/context';
import * as repo from './employees.repo';
import * as settings from './settings.repo';
import { assignRoles, enforceLimit, keepAnAdmin } from './settings.service';

export interface EmployeeInput { name: string; phone?: string | null; email?: string | null; designation?: string | null; storeId?: number | null; joinDate?: string | null; leaveDate?: string | null; status?: string; rowVer?: string | null }
export interface LoginInput { email: string; roles: { roleId: number; storeId: number | null }[] }
const tempPassword = () => `${randomToken(9)}#7a`;

export async function create(db: Uow, i: EmployeeInput, login?: LoginInput | null) {
  requirePerm(db.ctx, 'employees.write', i.storeId);
  const id = await db.insert('Employees', { Code: await db.nextNumber('EMP'), Name: i.name, Phone: i.phone, Email: i.email, Designation: i.designation, StoreId: i.storeId, JoinDate: i.joinDate });
  await db.audit('CREATE', 'Employees', id, { after: i, storeId: i.storeId });
  return { id, ...(login ? await grantLogin(db, id, login) : {}) };
}
export async function update(db: Uow, id: number, i: Partial<EmployeeInput>) {
  const e = await db.get('Employees', id, 'Employee');
  requirePerm(db.ctx, 'employees.write', e.storeId); if (i.storeId) requirePerm(db.ctx, 'employees.write', i.storeId);
  await db.update('Employees', id, { Name: i.name, Phone: i.phone, Email: i.email, Designation: i.designation, StoreId: i.storeId, JoinDate: i.joinDate, LeaveDate: i.leaveDate, Status: i.status }, i.rowVer);
  if (e.userId && i.status && i.status !== e.status) await setLoginStatus(db, id, i.status === 'ACTIVE');
  await db.audit('UPDATE', 'Employees', id, { before: e, after: i });
}
/** Creates a login with a one-time password that must be changed at first sign-in. The password is shown once. */
export async function grantLogin(db: Uow, employeeId: number, l: LoginInput) {
  const e = await db.get('Employees', employeeId, 'Employee');
  if (e.userId) throw conflict('This employee already has a login');
  if (!l.roles.length) throw rule('NO_ROLE', 'Choose at least one role');
  await enforceLimit(db, 'users');
  const password = tempPassword();
  const userId = await db.insert('Users', { Email: l.email.toLowerCase(), Name: e.name, PasswordHash: await hashPassword(password), MustChangePassword: true });
  await db.update('Employees', employeeId, { UserId: userId });
  await assignRoles(db, userId, l.roles);
  await db.audit('LOGIN_CREATED', 'Users', userId, { after: { email: l.email, roles: l.roles } });
  return { userId, temporaryPassword: password };
}
async function loginOf(db: Uow, employeeId: number) {
  const e = await db.get('Employees', employeeId, 'Employee');
  if (!e.userId) throw rule('NO_LOGIN', 'This employee has no login');
  return e.userId as number;
}
export async function resetLogin(db: Uow, employeeId: number) {
  const userId = await loginOf(db, employeeId), password = tempPassword();
  // Resetting someone's password means being able to act as them, so it follows the same rule as assigning their roles.
  await assignRoles(db, userId, (await settings.userRoles(db, userId)).map((r) => ({ roleId: r.roleId, storeId: r.storeId })));
  await setPassword(db, userId, password, true);
  return { temporaryPassword: password };
}
export async function setLoginStatus(db: Uow, employeeId: number, active: boolean) {
  const userId = await loginOf(db, employeeId);
  if (userId === db.ctx.userId) throw rule('SELF', 'You cannot change your own access');
  if (active) await enforceLimit(db, 'users');
  await db.update('Users', userId, { Status: active ? 'ACTIVE' : 'INACTIVE' });
  await db.audit(active ? 'LOGIN_ENABLED' : 'LOGIN_DISABLED', 'Users', userId);
  await keepAnAdmin(db);
}
export async function setLoginRoles(db: Uow, employeeId: number, roles: LoginInput['roles']) {
  const userId = await loginOf(db, employeeId);
  if (userId === db.ctx.userId) throw rule('SELF', 'You cannot change your own roles');
  if (!roles.length) throw rule('NO_ROLE', 'Choose at least one role');
  await assignRoles(db, userId, roles);
}
export async function detail(db: Uow, id: number) {
  const e = await db.get('Employees', id, 'Employee');
  requirePerm(db.ctx, 'employees.read', e.storeId);
  return { ...e, roles: e.userId ? await settings.userRoles(db, e.userId) : [] };
}
export async function clock(db: Uow, dir: 'in' | 'out', storeId: number | null) {
  const e = await repo.byUser(db, db.ctx.userId!);
  if (!e) throw notFound('Employee record for your login');
  const open = await repo.openAttendance(db, e.id);
  if (dir === 'in') {
    if (open) throw conflict('You are already clocked in');
    if (!storeId && !e.storeId) throw rule('CHOOSE_STORE', 'Choose the store you are working in first');
    const store = await db.get('Stores', (storeId ?? e.storeId)!, 'Store');
    return { id: await db.insert('Attendance', { EmployeeId: e.id, StoreId: store.id, WorkDate: businessDate(new Date(), store.timezone), ClockIn: new Date() }) };
  }
  if (!open) throw conflict('You are not clocked in');
  await db.update('Attendance', open.id, { ClockOut: new Date() });
  return { id: open.id };
}
export const clockStatus = async (db: Uow) => { const e = await repo.byUser(db, db.ctx.userId!); return { employeeId: e?.id ?? null, open: e ? await repo.openAttendance(db, e.id) ?? null : null }; };
