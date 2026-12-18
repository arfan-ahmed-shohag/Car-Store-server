import { Module } from '@nestjs/common';
import { AdminUsersController, UsersController } from './users.controller';
import { UsersService } from './users.service';
import { AddressesService } from './addresses.service';

@Module({
  controllers: [UsersController, AdminUsersController],
  providers: [UsersService, AddressesService],
  exports: [AddressesService],
})
export class UsersModule {}
