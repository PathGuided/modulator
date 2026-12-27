import { User, Order, formatUserName } from './types';
import { createUser, getUserDisplayName, updateUser } from './user-service';
import { createOrder, formatOrderForUser } from './order-service';
import { getProfileCompletion, getUserInitials } from './profile-service';
import { getNotificationGreeting, shouldNotify } from './notification-service';
import { generateUserReport, exportUserCsv } from './report-service';

export function main(): void {
  const user: User = createUser({ username: 'alice', email: 'alice@example.com' });
  console.log('User:', formatUserName(user)); // CASCADE
  console.log('Display:', getUserDisplayName(user)); // CASCADE
  console.log('Initials:', getUserInitials(user)); // CASCADE
  console.log('Greeting:', getNotificationGreeting(user)); // CASCADE
  console.log('Should notify:', shouldNotify(user)); // CASCADE
  console.log('Profile:', getProfileCompletion(user)); // CASCADE (internal)
  
  const updated: User = updateUser(user.id, { username: 'alice2' });
  console.log('Updated:', updated.username.toUpperCase()); // CASCADE
  
  const order: Order = createOrder(
    { userId: user.id, total: 99.99 },
    { username: 'bob', email: 'bob@example.com' }
  );
  console.log('Order:', formatOrderForUser(order, user)); // CASCADE
  console.log('Report:', generateUserReport(user, [order])); // CASCADE (internal x2)
  console.log('CSV:', exportUserCsv([user, updated])); // CASCADE
}
