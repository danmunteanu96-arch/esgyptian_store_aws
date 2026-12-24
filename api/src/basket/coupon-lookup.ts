import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import {
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  couponDecisionSchema,
  type CouponEvaluation,
} from '../service-messages/coupon-evaluation.js';

@Injectable()
export class CouponLookup {
  constructor(
    private readonly lambda: LambdaClient,
    private readonly config: ConfigService,
  ) {}

  async percentage(input: CouponEvaluation): Promise<number> {
    const decision = await this.evaluate(input);
    if (!decision.eligible)
      throw new UnprocessableEntityException('Coupon is unavailable');
    return decision.percentage;
  }

  private async evaluate(input: CouponEvaluation) {
    try {
      const result = await this.lambda.send(
        new InvokeCommand({
          FunctionName: this.config.getOrThrow<string>(
            'COUPON_EVALUATOR_FUNCTION_NAME',
          ),
          InvocationType: 'RequestResponse',
          Payload: Buffer.from(JSON.stringify(input)),
        }),
        { abortSignal: AbortSignal.timeout(4_000) },
      );
      if (
        result.StatusCode !== 200 ||
        result.FunctionError ||
        !result.Payload
      ) {
        throw new Error('Invalid evaluator invocation result');
      }
      // Non-HTTP passthrough returns the evaluator's plain JSON body.
      return couponDecisionSchema.parse(
        JSON.parse(Buffer.from(result.Payload).toString('utf8')),
      );
    } catch (cause) {
      throw new ServiceUnavailableException(
        'Coupon evaluation is temporarily unavailable',
        { cause },
      );
    }
  }
}
