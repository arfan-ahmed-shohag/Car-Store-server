import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Public, ResponseMessage, Roles } from '../common/decorators';
import { AdminProductQueryDto, CompareQueryDto, ProductInputDto, ProductQueryDto, UpdateProductStatusDto, UpdateStockDto } from './dto/product.dto';
import { ProductsService } from './products.service';

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  /** Storefront catalogue: filters, search, sorting and pagination. */
  @Public()
  @Get()
  list(@Query() query: ProductQueryDto) {
    return this.products.list(query);
  }

  /** Full details for 2 to 4 cars in one request (declared before ':idOrSlug'). */
  @Public()
  @Get('compare')
  compare(@Query() query: CompareQueryDto) {
    return this.products.compare(query.ids);
  }

  /** Accepts the product id or its slug. */
  @Public()
  @Get(':idOrSlug')
  findOne(@Param('idOrSlug') idOrSlug: string) {
    return this.products.findPublic(idOrSlug.slice(0, 160));
  }

  @Public()
  @Get(':idOrSlug/similar')
  similar(@Param('idOrSlug') idOrSlug: string) {
    return this.products.similar(idOrSlug.slice(0, 160));
  }
}

@Controller('admin/products')
@Roles('ADMIN')
export class AdminProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query() query: AdminProductQueryDto) {
    return this.products.adminList(query);
  }

  @Get('summary')
  summary() {
    return this.products.adminSummary();
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.adminGet(id);
  }

  @Post()
  @ResponseMessage('Product created')
  create(@Body() dto: ProductInputDto) {
    return this.products.create(dto);
  }

  @Put(':id')
  @ResponseMessage('Product updated')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductInputDto) {
    return this.products.update(id, dto);
  }

  @Patch(':id/status')
  @ResponseMessage('Product status updated')
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProductStatusDto) {
    return this.products.setStatus(id, dto.status);
  }

  @Patch('variants/:variantId/stock')
  @ResponseMessage('Stock updated')
  updateStock(@Param('variantId', ParseUUIDPipe) variantId: string, @Body() dto: UpdateStockDto) {
    return this.products.updateVariantStock(variantId, dto.stock);
  }

  @Delete(':id')
  @ResponseMessage('Product removed')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.remove(id);
  }
}
