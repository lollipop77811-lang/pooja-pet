import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  type RawBodyRequest,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { AllowReadOnly } from '../entitlement/decorators/allow-read-only.decorator.js';
import {
  ChangeSubscriptionDto,
  CheckoutSubscriptionDto,
  UpdateBillingDetailsDto,
} from './dto/subscriptions.dto.js';
import { SubscriptionsService } from './subscriptions.service.js';

@Controller()
export class SubscriptionsController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return req.ip ?? '0.0.0.0';
  }

  @Get('plans/public')
  @Public()
  @AllowReadOnly()
  listPublicPlans() {
    return this.subscriptionsService.listPublicPlans();
  }

  @Get('subscription')
  @RequirePermission('settings.manage')
  getStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.subscriptionsService.getSubscriptionStatus(user);
  }

  @Patch('subscription/billing-details')
  @RequirePermission('settings.manage')
  @AllowReadOnly()
  updateBillingDetails(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateBillingDetailsDto,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.updateBillingDetails(
      user,
      dto,
      this.extractIp(req),
    );
  }

  @Get('subscription/invoices')
  @RequirePermission('settings.manage')
  listInvoices(@CurrentUser() user: AuthenticatedUser) {
    return this.subscriptionsService.listPlatformInvoices(user);
  }

  @Get('subscription/invoices/:id/pdf')
  @RequirePermission('settings.manage')
  async downloadInvoicePdf(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, fileName } =
      await this.subscriptionsService.getPlatformInvoicePdf(user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Post('subscription/checkout')
  @RequirePermission('settings.manage')
  @AllowReadOnly()
  checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CheckoutSubscriptionDto,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.createCheckout(
      user,
      dto,
      this.extractIp(req),
    );
  }

  @Post('subscription/change')
  @RequirePermission('settings.manage')
  @AllowReadOnly()
  change(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangeSubscriptionDto,
    @Req() req: Request,
  ) {
    return this.subscriptionsService.changeSubscription(
      user,
      dto,
      this.extractIp(req),
    );
  }

  @Post('subscription/cancel')
  @RequirePermission('settings.manage')
  @AllowReadOnly()
  cancel(@CurrentUser() user: AuthenticatedUser, @Req() req: Request) {
    return this.subscriptionsService.cancelSubscription(
      user,
      this.extractIp(req),
    );
  }

  @Post('webhooks/razorpay')
  @Public()
  @AllowReadOnly()
  @HttpCode(HttpStatus.OK)
  handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature = '',
    @Headers('x-razorpay-event-id') eventId?: string,
  ) {
    const rawBody = req.rawBody
      ? req.rawBody.toString('utf8')
      : typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body ?? {});

    return this.subscriptionsService.ingestWebhook({
      rawBody,
      signature,
      headerEventId: eventId,
    });
  }
}
