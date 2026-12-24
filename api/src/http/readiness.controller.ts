import { Controller, Get, Header } from '@nestjs/common';

@Controller('_ready')
export class ReadinessController {
  @Get()
  @Header('Cache-Control', 'no-store')
  read() {
    return { status: 'ok' };
  }
}
