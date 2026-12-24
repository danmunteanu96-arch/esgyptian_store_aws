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
import { IamOwner } from '../http/decorators/iam-owner.decorator.js';

@Controller('basket')
export class BasketController {
  constructor(private readonly baskets: BasketService) {}

  @Get()
  read(@IamOwner() ownerId: string) {
    return this.baskets.read(ownerId);
  }

  @Put()
  save(
    @IamOwner() ownerId: string,
    @Body({ schema: basketInputSchema }) input: BasketInput,
  ) {
    return this.baskets.save(ownerId, input);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.ACCEPTED)
  checkout(
    @IamOwner() ownerId: string,
    @Body({ schema: basketCheckoutSchema }) input: BasketCheckoutInput,
  ) {
    return this.baskets.checkout(ownerId, input);
  }
}
