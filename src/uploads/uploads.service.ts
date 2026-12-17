import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { AppConfig } from '../config/app-config.service';

export const UPLOAD_FOLDERS = ['products', 'brands', 'content', 'avatars'] as const;
export type UploadFolder = (typeof UPLOAD_FOLDERS)[number];

const ALLOWED_FORMATS = 'jpg,jpeg,png,webp,avif';
/** Images bundled with the storefront (public/images/...) are accepted for seed data. */
const LOCAL_IMAGE_RE = /^\/images\/[a-z0-9/_.-]+\.(?:jpe?g|png|webp|avif|svg)$/i;

/**
 * Images are uploaded by the browser directly to Cloudinary with a short-lived signature
 * issued here. File bytes never pass through the API, which keeps request bodies tiny
 * and memory flat no matter how large or how many images an admin uploads.
 */
@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly cloudName: string;
  private readonly rootFolder: string;

  constructor(private readonly config: AppConfig) {
    this.cloudName = config.get('CLOUDINARY_CLOUD_NAME');
    this.rootFolder = config.get('CLOUDINARY_FOLDER');
    cloudinary.config({
      cloud_name: this.cloudName,
      api_key: config.get('CLOUDINARY_API_KEY'),
      api_secret: config.get('CLOUDINARY_API_SECRET'),
      secure: true,
    });
  }

  createSignature(folder: UploadFolder) {
    const timestamp = Math.floor(Date.now() / 1000);
    const params = { timestamp, folder: `${this.rootFolder}/${folder}`, allowed_formats: ALLOWED_FORMATS };
    const signature = cloudinary.utils.api_sign_request(params, this.config.get('CLOUDINARY_API_SECRET'));
    return {
      ...params,
      signature,
      apiKey: this.config.get('CLOUDINARY_API_KEY'),
      cloudName: this.cloudName,
      uploadUrl: `https://api.cloudinary.com/v1_1/${this.cloudName}/image/upload`,
      maxFileSizeBytes: 5 * 1024 * 1024,
    };
  }

  /** Only our own Cloudinary assets (or bundled storefront images) may be stored as image URLs. */
  isAllowedImageUrl(url: string): boolean {
    if (LOCAL_IMAGE_RE.test(url) && !url.includes('..')) return true;
    try {
      const parsed = new URL(url);
      return (
        parsed.protocol === 'https:' &&
        parsed.hostname === 'res.cloudinary.com' &&
        parsed.pathname.startsWith(`/${this.cloudName}/image/upload/`) &&
        parsed.pathname.includes(`/${this.rootFolder}/`)
      );
    } catch {
      return false;
    }
  }

  assertAllowedImageUrls(urls: (string | null | undefined)[]): void {
    const invalid = urls.filter((url): url is string => !!url && !this.isAllowedImageUrl(url));
    if (invalid.length) {
      throw new BadRequestException('Images must be uploaded through the admin uploader');
    }
  }

  /** Best effort: a failed delete leaves an orphaned asset, never a failed request. */
  async destroy(publicIds: (string | null | undefined)[]): Promise<void> {
    const ids = publicIds.filter((id): id is string => !!id && id.startsWith(`${this.rootFolder}/`));
    if (!ids.length) return;
    try {
      await cloudinary.api.delete_resources(ids, { resource_type: 'image' });
    } catch (error) {
      this.logger.warn(`Could not delete ${ids.length} Cloudinary asset(s): ${(error as Error).message}`);
    }
  }
}
