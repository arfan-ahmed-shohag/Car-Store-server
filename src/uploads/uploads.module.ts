import { Controller, Get, Global, Module, Query } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../common/decorators';
import { UPLOAD_FOLDERS, UploadsService, type UploadFolder } from './uploads.service';

class SignatureQueryDto {
  @IsIn(UPLOAD_FOLDERS)
  folder: UploadFolder;
}

@Controller('admin/uploads')
@Roles('ADMIN')
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  /** Returns the parameters the browser needs to upload one image straight to Cloudinary. */
  @Get('signature')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  signature(@Query() query: SignatureQueryDto) {
    return this.uploads.createSignature(query.folder);
  }
}

@Controller('uploads')
export class UserUploadsController {
  constructor(private readonly uploads: UploadsService) {}

  /** Any signed-in user may upload a profile picture (into the avatars folder only). */
  @Get('avatar-signature')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  avatarSignature() {
    return this.uploads.createSignature('avatars');
  }
}

@Global()
@Module({
  controllers: [UploadsController, UserUploadsController],
  providers: [UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}
