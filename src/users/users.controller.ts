import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, ResponseMessage, Roles, type AuthUser } from '../common/decorators';
import { AddressDto, AdminUserQueryDto, CreateAdminDto, CustomerLocationQueryDto, UpdateProfileDto, UpdateUserStatusDto } from './dto/users.dto';
import { AddressesService } from './addresses.service';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly addresses: AddressesService,
  ) {}

  @Patch('me')
  @ResponseMessage('Your profile has been updated')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(user.id, dto);
  }

  @Get('me/addresses')
  listAddresses(@CurrentUser() user: AuthUser) {
    return this.addresses.list(user.id);
  }

  @Post('me/addresses')
  @ResponseMessage('Address saved')
  createAddress(@CurrentUser() user: AuthUser, @Body() dto: AddressDto) {
    return this.addresses.create(user.id, dto);
  }

  /** Replaces the whole address: the location parts are checked together. */
  @Put('me/addresses/:id')
  @ResponseMessage('Address updated')
  updateAddress(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddressDto) {
    return this.addresses.update(user.id, id, dto);
  }

  @Post('me/addresses/:id/default')
  @ResponseMessage('Default address updated')
  setDefaultAddress(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.addresses.setDefault(user.id, id);
  }

  @Delete('me/addresses/:id')
  @ResponseMessage('Address removed')
  removeAddress(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.addresses.remove(user.id, id);
  }
}

@Controller('admin/users')
@Roles('ADMIN')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@Query() query: AdminUserQueryDto) {
    return this.users.list(query);
  }

  @Get('summary')
  summary() {
    return this.users.summary();
  }

  /** Customer counts by country, region (?country=) or city (?region=), for the list filters. */
  @Get('locations')
  locations(@Query() query: CustomerLocationQueryDto) {
    return this.users.customerLocations(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.findOne(id);
  }

  @Patch(':id/status')
  @ResponseMessage('User status updated')
  setStatus(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserStatusDto) {
    return this.users.setStatus(actor.id, id, dto.status);
  }

  @Post('admins')
  @ResponseMessage('Admin account created')
  createAdmin(@Body() dto: CreateAdminDto) {
    return this.users.createAdmin(dto);
  }

  @Delete(':id')
  @ResponseMessage('User deleted')
  remove(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.users.remove(actor.id, id);
  }
}
