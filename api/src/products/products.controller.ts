import {
  BadRequestException, Body, Controller, DefaultValuePipe, Delete, Get,
  HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query,
} from '@nestjs/common';
import { productCategorySchema, productInputSchema, type ProductInput } from './products.schema.js';
import { priceRequest, type PriceRequest } from '../service-messages/product-prices.js';
import { ProductsService } from './products.service.js';

const productId = new ParseUUIDPipe({ version: '4' });

@Controller('product')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  // Bound page sizes and validate the optional category before calling DynamoDB.
  @Get()
  list(
    @Query('limit', new DefaultValuePipe(25), ParseIntPipe) limit: number,
    @Query('cursor') cursor?: string,
    @Query('category', { schema: productCategorySchema }) category?: string,
  ) {
    if (limit < 1 || limit > 100) throw new BadRequestException('limit must be between 1 and 100');
    return this.products.list(limit, cursor, category);
  }

  // Nest returns 201 for a successful POST.
  @Post()
  create(@Body({ schema: productInputSchema }) input: ProductInput) {
    return this.products.create(input);
  }

  @Post('prices')
  @HttpCode(HttpStatus.OK)
  prices(@Body({ schema: priceRequest }) input: PriceRequest) {
    return this.products.prices(input.productIds);
  }

  @Get(':id')
  get(@Param('id', productId) id: string) {
    return this.products.get(id);
  }

  @Put(':id')
  replace(@Param('id', productId) id: string, @Body({ schema: productInputSchema }) input: ProductInput) {
    return this.products.replace(id, input);
  }

  // DELETE is idempotent: an already absent product still returns 204.
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(@Param('id', productId) id: string) {
    return this.products.delete(id);
  }
}
