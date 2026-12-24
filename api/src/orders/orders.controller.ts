import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { IamOwner } from '../http/decorators/iam-owner.decorator.js';
import { OrdersService } from './orders.service.js';

const orderIdSchema = z.uuidv4();

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(
    @IamOwner() ownerId: string,
    @Query('cursor', { schema: orderIdSchema.optional() }) cursor?: string,
  ) {
    return this.orders.list(ownerId, cursor);
  }

  @Get(':orderId')
  get(
    @IamOwner() ownerId: string,
    @Param('orderId', { schema: orderIdSchema }) orderId: string,
  ) {
    return this.orders.get(ownerId, orderId);
  }
}
