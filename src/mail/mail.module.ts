import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { AppConfig } from '../config/app-config.service';
import { brandLogo, LOGO_CID } from '../common/brand';
import { emailParagraph, renderEmail } from './mail-layout';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** `cid` makes an attachment an inline image the HTML can show with `src="cid:…"`. */
  attachments?: { filename: string; content: Buffer; contentType: string; cid?: string }[];
}

/** Embeds the logo when the HTML shows it, so it appears even when remote images are blocked. */
function withLogo(message: MailMessage): MailMessage {
  const logo = brandLogo();
  if (!logo || !message.html.includes(`cid:${LOGO_CID}`)) return message;
  const inline = { filename: 'autosphere-logo.png', content: logo, contentType: 'image/png', cid: LOGO_CID };
  return { ...message, attachments: [inline, ...(message.attachments ?? [])] };
}

/**
 * Sends transactional email over SMTP. Without SMTP_HOST, development prints the message
 * to the log so flows can be tested locally; production refuses to log message bodies
 * (they contain one-time links) and only warns that mail is not configured.
 */
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;

  constructor(private readonly config: AppConfig) {
    const host = config.get('SMTP_HOST');
    const user = config.get('SMTP_USER');
    this.transporter = host
      ? createTransport({
          host,
          port: config.get('SMTP_PORT'),
          secure: config.get('SMTP_SECURE'),
          auth: user ? { user, pass: config.get('SMTP_PASS') } : undefined,
          // Fail fast instead of holding a request open on a dead SMTP server.
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        })
      : null;
    if (!this.transporter) {
      this.logger.warn('SMTP_HOST is not set: emails are not sent.');
    }
  }

  async send(message: MailMessage): Promise<void> {
    if (!this.transporter) {
      if (this.config.isProduction) {
        this.logger.error(`Email to ${message.to} was not sent because SMTP is not configured.`);
      } else {
        this.logger.log(`[dev email] To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}${message.attachments?.length ? `\n\n[attached: ${message.attachments.map((file) => file.filename).join(', ')}]` : ''}`);
      }
      return;
    }
    await this.transporter.sendMail({ from: this.config.get('MAIL_FROM'), ...withLogo(message) });
  }

  passwordResetMessage(to: string, firstName: string, link: string, minutes: number): MailMessage {
    const name = firstName || 'there';
    return {
      to,
      subject: 'Reset your AutoSphere password',
      text: [
        `Hi ${name},`,
        '',
        'We received a request to reset the password for your AutoSphere account.',
        `Open this link to choose a new password. It works once and expires in ${minutes} minutes:`,
        '',
        link,
        '',
        "If you didn't ask for this, you can ignore this email. Your password stays the same.",
      ].join('\n'),
      html: renderEmail({
        clientUrl: this.config.get('CLIENT_URL'),
        preheader: `Choose a new password. The link expires in ${minutes} minutes.`,
        eyebrow: 'Account security',
        heading: 'Reset your password',
        body: [
          emailParagraph(`Hi ${name},`),
          emailParagraph('We received a request to reset the password for your AutoSphere account. Use the button below to choose a new one.'),
          emailParagraph(`The link works once and expires in ${minutes} minutes.`, true),
        ].join(''),
        cta: { label: 'Choose a new password', href: link },
        reason: "If you didn't ask for this, you can ignore this email: your password stays the same.",
      }),
    };
  }

  onModuleDestroy() {
    this.transporter?.close();
  }
}

@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
