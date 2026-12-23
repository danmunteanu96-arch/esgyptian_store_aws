import { Controller, Get, Header } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// Lambda Web Adapter probes this container-only route; API Gateway does not expose it.
@Controller('_ready')
export class BasketReadinessController {
  constructor(private readonly config: ConfigService) {}

  // Probe HTTP startup only: no downstream calls, credentials, or dependency versions.
  @Get()
  @Header('Cache-Control', 'no-store')
  ready() {
    const status = { status: 'ok' };
    if (this.config.get('APP_ENV') !== 'dev') return status;

    return {
      ...status,
      service: 'basket',
      runtime: process.versions.bun ? 'bun' : 'node',
      configuration: 'valid',
    };
  }
}
