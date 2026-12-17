import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Public, ResponseMessage, Roles } from '../common/decorators';
import { CatalogService } from './catalog.service';
import { AdminOptionQueryDto, CreateCatalogOptionDto, UpdateCatalogOptionDto } from './dto/catalog.dto';

@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Public()
  @Get('options')
  options() {
    return this.catalog.publicOptions();
  }
}

@Controller('admin/catalog/options')
@Roles('ADMIN')
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  list(@Query() query: AdminOptionQueryDto) {
    return this.catalog.adminList(query.group);
  }

  @Post()
  @ResponseMessage('Option added')
  create(@Body() dto: CreateCatalogOptionDto) {
    return this.catalog.create(dto);
  }

  @Patch(':id')
  @ResponseMessage('Option updated')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCatalogOptionDto) {
    return this.catalog.update(id, dto);
  }

  @Delete(':id')
  @ResponseMessage('Option deleted')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.remove(id);
  }
}
