import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { normaliseEmail, trim } from '../auth/dto/auth.dto';
import { Public, ResponseMessage, Roles } from '../common/decorators';
import { paginated, PaginationQueryDto, skipTake } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';

const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.toUpperCase() : value);

class ContactDto {
  @Transform(trim) @IsString() @MinLength(2) @MaxLength(120)
  name: string;

  @Transform(normaliseEmail) @IsEmail() @MaxLength(254)
  email: string;

  @Transform(trim) @IsString() @MinLength(10) @MaxLength(5000)
  message: string;
}

class NewsletterDto {
  @Transform(normaliseEmail) @IsEmail() @MaxLength(254)
  email: string;
}

class ContactQueryDto extends PaginationQueryDto {
  @IsOptional() @Transform(upper) @IsIn(['NEW', 'READ', 'ARCHIVED'])
  status?: 'NEW' | 'READ' | 'ARCHIVED';
}

class ContactStatusDto {
  @Transform(upper) @IsIn(['NEW', 'READ', 'ARCHIVED'])
  status: 'NEW' | 'READ' | 'ARCHIVED';
}

@Injectable()
export class ContactService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: ContactDto) {
    await this.prisma.contactMessage.create({ data: dto });
    return null;
  }

  /** Same response whether or not the address was already subscribed (no email probing). */
  async subscribe(dto: NewsletterDto) {
    await this.prisma.newsletterSubscriber.upsert({ where: { email: dto.email }, update: {}, create: { email: dto.email } });
    return null;
  }

  async list(query: ContactQueryDto) {
    const where = { status: query.status };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.contactMessage.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(query) }),
      this.prisma.contactMessage.count({ where }),
    ]);
    return paginated(rows, total, query);
  }

  setStatus(id: string, status: 'NEW' | 'READ' | 'ARCHIVED') {
    return this.prisma.contactMessage.update({ where: { id }, data: { status } });
  }
}

@Controller()
export class ContactController {
  constructor(private readonly contact: ContactService) {}

  @Public()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('contact')
  @ResponseMessage('Thanks for reaching out. Our team will get back to you soon.')
  create(@Body() dto: ContactDto) {
    return this.contact.create(dto);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('newsletter')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("You're subscribed. Watch your inbox for new arrivals and offers.")
  subscribe(@Body() dto: NewsletterDto) {
    return this.contact.subscribe(dto);
  }

  @Roles('ADMIN')
  @Get('admin/contact-messages')
  list(@Query() query: ContactQueryDto) {
    return this.contact.list(query);
  }

  @Roles('ADMIN')
  @Patch('admin/contact-messages/:id')
  @ResponseMessage('Message updated')
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ContactStatusDto) {
    return this.contact.setStatus(id, dto.status);
  }
}

@Module({ controllers: [ContactController], providers: [ContactService] })
export class ContactModule {}
