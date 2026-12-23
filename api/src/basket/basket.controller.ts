import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
} from '@nestjs/common';
import {
  basketCheckoutSchema,
  basketInputSchema,
  type BasketCheckoutInput,
  type BasketInput,
} from './basket.schema.js';
import { BasketService } from './basket.service.js';
import { BasketOwner } from './decorators/basket-owner.decorator.js';

@Controller('basket')
export class BasketController {
  constructor(private readonly baskets: BasketService) {}

  @Get()
  read(@BasketOwner() ownerId: string) {
    return this.baskets.read(ownerId);
  }

  @Put()
  save(
    @BasketOwner() ownerId: string,
    @Body({ schema: basketInputSchema }) input: BasketInput,
  ) {
    return this.baskets.save(ownerId, input);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.ACCEPTED)
  checkout(
    @BasketOwner() ownerId: string,
    @Body({ schema: basketCheckoutSchema }) input: BasketCheckoutInput,
  ) {
    return this.baskets.checkout(ownerId, input);
  }
}
