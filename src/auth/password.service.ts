import { Injectable, OnModuleInit } from '@nestjs/common';
import * as argon2 from 'argon2';

/** Passwords longer than this are rejected before hashing, so huge inputs cannot burn CPU. */
export const PASSWORD_MAX_LENGTH = 128;

@Injectable()
export class PasswordService implements OnModuleInit {
  private readonly options: argon2.HashOptions & { raw?: false } = {
    type: argon2.argon2id,
    memoryCost: 19_456, // 19 MiB, OWASP recommended minimum for argon2id
    timeCost: 2,
    parallelism: 1,
  };

  /** Verified against when the email is unknown so both paths take the same time. */
  private dummyHash = '';

  async onModuleInit(): Promise<void> {
    this.dummyHash = await argon2.hash('timing-equaliser-not-a-real-password', this.options);
  }

  hash(password: string): Promise<string> {
    return argon2.hash(password, this.options);
  }

  async verify(hash: string | null | undefined, password: string): Promise<boolean> {
    if (password.length > PASSWORD_MAX_LENGTH) return false;
    try {
      return await argon2.verify(hash || this.dummyHash, password);
    } catch {
      return false;
    }
  }
}
