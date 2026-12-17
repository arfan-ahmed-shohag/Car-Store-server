import { Body, Controller, Delete, Get, Module, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { Public, ResponseMessage, Roles } from '../common/decorators';
import { DealDto, HeroSlideDto, PromotionDto, SettingKeyParam } from './content.dto';
import { ContentService } from './content.service';

@Controller('content')
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @Public()
  @Get('home')
  home() {
    return this.content.home();
  }
}

@Controller('admin/content')
@Roles('ADMIN')
export class AdminContentController {
  constructor(private readonly content: ContentService) {}

  @Get('hero-slides') listSlides() { return this.content.listSlides(); }
  @Post('hero-slides') @ResponseMessage('Slide added') createSlide(@Body() dto: HeroSlideDto) { return this.content.createSlide(dto); }
  @Put('hero-slides/:id') @ResponseMessage('Slide updated') updateSlide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: HeroSlideDto) { return this.content.updateSlide(id, dto); }
  @Delete('hero-slides/:id') @ResponseMessage('Slide deleted') removeSlide(@Param('id', ParseUUIDPipe) id: string) { return this.content.removeSlide(id); }

  @Get('promotions') listPromotions() { return this.content.listPromotions(); }
  @Post('promotions') @ResponseMessage('Promotion added') createPromotion(@Body() dto: PromotionDto) { return this.content.createPromotion(dto); }
  @Put('promotions/:id') @ResponseMessage('Promotion updated') updatePromotion(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PromotionDto) { return this.content.updatePromotion(id, dto); }
  @Delete('promotions/:id') @ResponseMessage('Promotion deleted') removePromotion(@Param('id', ParseUUIDPipe) id: string) { return this.content.removePromotion(id); }

  @Get('deals') listDeals() { return this.content.listDeals(); }
  @Post('deals') @ResponseMessage('Deal added') createDeal(@Body() dto: DealDto) { return this.content.createDeal(dto); }
  @Put('deals/:id') @ResponseMessage('Deal updated') updateDeal(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DealDto) { return this.content.updateDeal(id, dto); }
  @Delete('deals/:id') @ResponseMessage('Deal deleted') removeDeal(@Param('id', ParseUUIDPipe) id: string) { return this.content.removeDeal(id); }

  @Get('settings/:key') getSetting(@Param() params: SettingKeyParam) { return this.content.getSetting(params.key); }
  /** Body is validated against the schema for that key (newsletter or cta). */
  @Put('settings/:key') @ResponseMessage('Saved') putSetting(@Param() params: SettingKeyParam, @Body() body: Record<string, unknown>) {
    return this.content.putSetting(params.key, body);
  }
}

@Module({ controllers: [ContentController, AdminContentController], providers: [ContentService] })
export class ContentModule {}
