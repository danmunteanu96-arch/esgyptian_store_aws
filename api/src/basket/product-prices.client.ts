import { LambdaClient } from '@aws-sdk/client-lambda';
import { SignatureV4 } from '@smithy/signature-v4';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  priceResponse,
  type PriceQuote,
} from '../service-messages/product-prices.js';

@Injectable()
export class ProductPricesClient {
  private readonly signer: SignatureV4;
  constructor(
    aws: LambdaClient,
    private readonly config: ConfigService,
  ) {
    this.signer = new SignatureV4({ ...aws.config, service: 'execute-api' });
  }

  async read(
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, PriceQuote>> {
    const prices = new Map<string, PriceQuote>();
    if (!productIds.length) return prices;
    try {
      const url = new URL(
        '/product/prices',
        this.config.getOrThrow<string>('PRODUCTS_API_URL'),
      );
      const body = JSON.stringify({ productIds });
      const { headers } = await this.signer.sign({
        method: 'POST',
        protocol: url.protocol,
        hostname: url.hostname,
        path: url.pathname,
        query: {},
        headers: { host: url.host, 'content-type': 'application/json' },
        body,
      });
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) throw new Error('Products returned ' + response.status);
      const reply = priceResponse.parse(await response.json());
      for (const { id, priceInCents, currency } of reply.prices) {
        if (!productIds.includes(id) || prices.has(id))
          throw new Error('Unexpected product ID');
        prices.set(id, { unitPriceInCents: priceInCents, currency });
      }
      return prices;
    } catch (cause) {
      throw new ServiceUnavailableException(
        'Catalog prices are temporarily unavailable',
        { cause },
      );
    }
  }
}
