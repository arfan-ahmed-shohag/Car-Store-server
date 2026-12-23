import { Body, Controller, Delete, Get, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ResponseMessage, Roles } from '../common/decorators';
import { CouponDto, CouponQueryDto } from './coupon.dto';
import { CouponsService } from './coupons.service';

@Controller('admin/coupons')
@Roles('ADMIN')
export class AdminCouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Get()
  list(@Query() query: CouponQueryDto) {
    return this.coupons.list(query);
  }

  @Post()
  @ResponseMessage('Coupon created')
  create(@Body() dto: CouponDto) {
    return this.coupons.create(dto);
  }

  @Put(':id')
  @ResponseMessage('Coupon updated')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CouponDto) {
    return this.coupons.update(id, dto);
  }

  @Delete(':id')
  @ResponseMessage('Coupon deleted')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.coupons.remove(id);
  }
}

@Module({ controllers: [AdminCouponsController], providers: [CouponsService] })
export class CouponsModule {}
