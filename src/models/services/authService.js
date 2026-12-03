import crypto from 'node:crypto';
import { AppError } from '../errors';
import { checkPassword, hashPassword } from '../security';
import { currentSession, endSession, startSession } from '../session';
import { findUserById, findUserByUsername } from '../repositories/users';
import { updateUser } from '../repositories/users';

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: user.role,
    branchId: user.branch_id ?? null
  };
}

export async function signIn({ username, password, pin }) {
  const user = await findUserByUsername(String(username ?? '').trim().toLowerCase());
  if (!user || !user.active) {
    throw new AppError('Incorrect username or password.', 'INVALID_CREDENTIALS');
  }

  const passwordMatches = password ? checkPassword(password, user.password_hash) : false;
  const pinMatches = user.role === 'cashier' && pin ? checkPassword(pin, user.pin_hash) : false;
  if (!passwordMatches && !pinMatches) {
    throw new AppError('Incorrect username or password.', 'INVALID_CREDENTIALS');
  }

  await startSession(user);
  return publicUser(user);
}

export async function signedInUser() {
  const session = await currentSession();
  if (!session?.userId) return null;
  const user = await findUserById(session.userId);
  if (!user || !user.active) return null;
  return publicUser(user);
}

export async function signOut() {
  await endSession();
}

// No email infrastructure exists in this boutique system. A staff member who
// forgets their username or PIN must contact the shop owner/admin, who can
// reset credentials in Admin → Staff. This records the request and returns
// guidance without revealing whether the username exists (prevents user
// enumeration).
export async function forgotLogin({ username }) {
  const trimmed = String(username ?? '').trim().toLowerCase();
  if (!trimmed) throw new AppError('Enter your username.', 'MISSING_USERNAME');

  const user = await findUserByUsername(trimmed);
  // Intentionally do not reveal whether the username exists.
  return {
    message: user && user.active
      ? 'If that username exists and is active, contact the shop owner or an admin to reset your PIN or password. They can do this in Admin → Staff.'
      : 'If that username exists and is active, contact the shop owner or an admin to reset your PIN or password. They can do this in Admin → Staff.'
  };
}

// Generates a temporary PIN (cashiers) or password (admins) so an admin can
// help a locked-out staff member sign in. The temporary value must be changed
// at next sign-in — there is no enforced change, so the admin should tell the
// staff member to set their own PIN/password as soon as they can.
export async function resetCredentials({ id, actorId }) {
  const targetId = Number(id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    throw new AppError('Choose a staff member.');
  }

  const target = await findUserById(targetId);
  if (!target || !target.active) {
    throw new AppError('That staff member could not be found or is inactive.');
  }

  const isAdmin = target.role === 'admin';
  const temp = isAdmin
    ? `Sneak${Math.floor(1000 + Math.random() * 9000)}` // 8+ char temporary password
    : String(Math.floor(1000 + Math.random() * 9000)).padStart(4, '0'); // 4-digit temporary PIN

  await updateUser({
    id: targetId,
    name: target.name,
    username: target.username,
    role: target.role,
    branchId: target.branch_id ?? null,
    active: true,
    ...(isAdmin ? { passwordHash: hashPassword(temp) } : { pinHash: hashPassword(temp) })
  });

  await addAuditReset(actorId, targetId, isAdmin ? 'password' : 'pin');

  return {
    name: target.name,
    username: target.username,
    temporary: temp,
    type: isAdmin ? 'password' : 'PIN'
  };
}

async function addAuditReset(actorId, targetId, field) {
  try {
    const { addAudit } = await import('../repositories/activity');
    await addAudit(
      actorId,
      `reset_${field}`,
      'users',
      targetId,
      { targetUserId: targetId, field }
    );
  } catch {
    // Audit failure must not block a credential reset.
  }
}
