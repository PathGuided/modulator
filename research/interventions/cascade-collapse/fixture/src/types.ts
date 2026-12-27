// Shared type definitions
// ROOT CAUSE: username was made optional (string | undefined) during refactoring
// All downstream code accessing user.username directly now has "possibly undefined" errors
export interface User {
  id: string;
  username: string | undefined;  // ROOT CAUSE: was `string`, now optional
  email: string;
}

export interface Order {
  id: string;
  userId: string;
  total: number;
}

export function validateUser(user: User): boolean {
  return typeof user.username === 'string' && user.username.length > 0
    && typeof user.email === 'string' && user.email.includes('@');
}

export function validateOrder(order: Order): boolean {
  return typeof order.id === 'string' && typeof order.total === 'number' && order.total >= 0;
}

export function formatUserName(user: User): string {
  // This file also has an error — accessing possibly undefined
  return user.username.toUpperCase();
}
