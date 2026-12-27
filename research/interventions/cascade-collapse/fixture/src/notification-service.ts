import { User } from './types';

export function getNotificationGreeting(user: User): string {
  // CASCADE: template literal with possibly undefined
  return `Hello, ${user.username}! You have notifications.`; // ERROR
}

export function shouldNotify(user: User): boolean {
  // CASCADE: direct property access
  return user.username !== 'muted'; // ERROR
}
