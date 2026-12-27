import { Order, User, validateOrder } from './types';
import { createUser, getUserDisplayName } from './user-service';

export function createOrder(orderData: Omit<Order, 'id'>, userData: Omit<User, 'id'>): Order {
  const user = createUser(userData);
  // CASCADE ERROR: getUserDisplayName may receive user with undefined username
  const displayName = getUserDisplayName(user);
  const order: Order = { id: generateOrderId(), userId: user.id, total: orderData.total };
  if (!validateOrder(order)) {
    throw new Error('Invalid order');
  }
  return order;
}

export function formatOrderForUser(order: Order, user: User): string {
  // CASCADE ERROR: user.username possibly undefined
  return `Order ${order.id} for ${user.username} ($${order.total})`;
}

function generateOrderId(): string {
  return 'ord_' + Math.random().toString(36).slice(2, 10);
}
