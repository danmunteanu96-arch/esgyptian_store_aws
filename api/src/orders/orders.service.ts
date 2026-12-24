import { Injectable, NotFoundException } from '@nestjs/common';
import {
  hasConsistentTotals,
  type CheckoutEvent,
} from '../service-messages/checkout-event.js';
import type { OrderItem } from './order-item.model.js';
import { OrderRepository } from './order.repository.js';

@Injectable()
export class OrdersService {
  constructor(private readonly repository: OrderRepository) {}

  async record(event: CheckoutEvent) {
    if (!hasConsistentTotals(event))
      throw new Error('Inconsistent checkout amounts');
    await this.repository.create(event);
  }

  async get(ownerId: string, orderId: string) {
    const order = await this.repository.get(ownerId, orderId);
    if (!order) throw new NotFoundException();
    return orderResponse(order);
  }

  async list(ownerId: string, cursor?: string, limit?: number) {
    const { items, nextCursor } = await this.repository.list(ownerId, cursor, limit);
    return { items: items.map(orderResponse), nextCursor };
  }
}

function orderResponse(order: OrderItem): OrderItem {
  const {
    ownerId,
    orderId,
    version,
    items,
    currency,
    subtotalInCents,
    discountInCents,
    totalPriceInCents,
    couponCode,
    createdAt,
  } = order;
  return {
    ownerId,
    orderId,
    version,
    items,
    currency,
    subtotalInCents,
    discountInCents,
    totalPriceInCents,
    couponCode,
    createdAt,
  };
}
