import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { checkoutEventSchema } from '../service-messages/checkout-event.js';
import { OrdersService } from './orders.service.js';

const sqsBody = z.object({
  Records: z.tuple([z.object({ body: z.string() })]),
});
const envelope = z.object({
  source: z.literal('basket'),
  'detail-type': z.literal('place_order'),
  detail: checkoutEventSchema,
});

@Controller('events')
export class OrderEventsController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @HttpCode(204)
  async receive(@Body() input: unknown) {
    // A malformed SQS message is a failed invocation, not an HTTP client 400.
    const [record] = sqsBody.parse(input).Records;
    const { detail } = envelope.parse(JSON.parse(record.body));
    await this.orders.record(detail);
  }
}
