import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { ProductsRepository } from './products.repository.js';
import type { ProductInput } from './products.schema.js';

// Apply product rules independently of the HTTP transport and DynamoDB command shape.
@Injectable()
export class ProductsService {
  constructor(private readonly products: ProductsRepository) {}

  list(limit: number, cursor?: string, category?: string) {
    return this.products.list(limit, cursor, category);
  }

  create(input: ProductInput) {
    return this.products.create({ ...input, id: randomUUID() });
  }

  async prices(ids: string[]) {
    return { prices: await this.products.readPrices(ids) };
  }

  async get(id: string) {
    const product = await this.products.get(id);
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  async replace(id: string, input: ProductInput) {
    const product = { ...input, id };
    if (!(await this.products.replace(product))) throw new NotFoundException('Product not found');
    return product;
  }

  delete(id: string) {
    return this.products.delete(id);
  }
}
