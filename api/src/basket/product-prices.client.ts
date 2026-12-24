import { LambdaClient } from '@aws-sdk/client-lambda';
import { SignatureV4 } from '@smithy/signature-v4';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  productPrice,
  type PriceQuote,
} from '../service-messages/product-prices.js';

@Injectable()
export class ProductPricesClient {
  private readonly signer: SignatureV4;
  constructor(
    aws: LambdaClient,
    private readonly config: ConfigService,
  ) {
    // Reuse the runtime's credential provider; this client does not invoke Lambda.
    this.signer = new SignatureV4({ ...aws.config, service: 'execute-api' });
  }

  async read(ids: readonly string[]): Promise<ReadonlyMap<string, PriceQuote>> {
    const prices = new Map<string, PriceQuote>();
    const deadline = AbortSignal.timeout(6000);
    try {
      for (let i = 0; i < ids.length; i += 8) {
        await Promise.all(
          ids.slice(i, i + 8).map(async (id) => {
            const price = await this.getProduct(id, deadline);
            if (price) prices.set(id, price);
          }),
        );
      }
      return prices;
    } catch (cause) {
      throw new ServiceUnavailableException(
        'Catalog prices are temporarily unavailable',
        { cause },
      );
    }
  }

  private async getProduct(
    id: string,
    signal: AbortSignal,
  ): Promise<PriceQuote | undefined> {
    const url = new URL(
      '/product/' + encodeURIComponent(id),
      this.config.getOrThrow<string>('PRODUCTS_API_URL'),
    );
    const { headers } = await this.signer.sign({
      protocol: url.protocol,
      hostname: url.hostname,
      method: 'GET',
      path: url.pathname,
      query: {},
      headers: { host: url.host },
    });
    const result = await fetch(url, { headers, signal, redirect: 'error' });
    if (result.status === 404) return undefined;
    if (!result.ok) throw new Error('Products returned ' + result.status);
    const product = productPrice.parse(await result.json());
    if (product.id !== id) throw new Error('Unexpected product ID');
    return {
      unitPriceInCents: product.priceInCents,
      currency: product.currency,
    };
  }
}
