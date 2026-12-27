import { User, validateUser } from './types';

export function createUser(data: Omit<User, 'id'>): User {
  if (!validateUser(data as User)) {
    throw new Error('Invalid user data');
  }
  return { id: generateId(), ...data };
}

export function getUserDisplayName(user: User): string {
  // CASCADE ERROR: user.username is possibly undefined
  return user.username.trim().toLowerCase();
}

export function updateUser(id: string, updates: Partial<User>): User {
  const existing = getUserById(id);
  if (!existing) throw new Error('User not found');
  return { ...existing, ...updates };
}

function getUserById(id: string): User | null {
  return null;
}

function generateId(): string {
  return 'usr_' + Math.random().toString(36).slice(2, 10);
}
