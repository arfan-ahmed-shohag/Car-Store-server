import { Body, Controller, Get, Put } from '@nestjs/common';
import { Public, ResponseMessage, Roles } from '../common/decorators';
import { CheckoutSettingsService } from './checkout-settings.service';
import { CheckoutSettingsDto } from './dto/checkout-settings.dto';

@Controller('checkout')
export class CheckoutController {
  constructor(private readonly settings: CheckoutSettingsService) {}

  /** Delivery fee and payment methods for the checkout page. */
  @Public()
  @Get('options')
  options() {
    return this.settings.publicOptions();
  }
}

@Controller('admin/checkout-settings')
@Roles('ADMIN')
export class AdminCheckoutSettingsController {
  constructor(private readonly settings: CheckoutSettingsService) {}

  @Get()
  get() {
    return this.settings.get();
  }

  @Put()
  @ResponseMessage('Checkout settings saved')
  put(@Body() dto: CheckoutSettingsDto) {
    return this.settings.put(dto);
  }
}
