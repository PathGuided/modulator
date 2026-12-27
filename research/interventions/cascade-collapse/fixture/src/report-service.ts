import { User, Order } from './types';

export function generateUserReport(user: User, orders: Order[]): string {
  const lines: string[] = [];
  // CASCADE: multiple uses of possibly undefined username
  lines.push(`Report for: ${user.username}`); // ERROR
  lines.push(`Username length: ${user.username.length}`); // ERROR
  lines.push(`Total orders: ${orders.length}`);
  return lines.join('\n');
}

export function exportUserCsv(users: User[]): string {
  const header = 'id,username,email';
  const rows = users.map(u => `${u.id},${u.username},${u.email}`); // ERROR: possibly undefined
  return [header, ...rows].join('\n');
}
