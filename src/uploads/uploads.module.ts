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

@Global()
@Module({
  controllers: [UploadsController],
  providers: [UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}
