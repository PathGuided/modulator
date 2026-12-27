import { User } from './types';

export function getProfileCompletion(user: User): number {
  let score = 0;
  if (user.username && user.username.length > 0) score += 30;
  if (user.email && user.email.includes('@')) score += 30;
  // CASCADE: direct access without null check
  if (user.username.length > 3) score += 20; // ERROR: possibly undefined
  return score;
}

export function getUserInitials(user: User): string {
  // CASCADE: split on possibly undefined
  return user.username.split(' ').map(n => n[0]).join('').toUpperCase(); // ERROR
}
