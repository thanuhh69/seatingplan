import nodemailer from 'nodemailer';
import { getEnv } from '../config/env.js';

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
}

export type EmailSenderFn = (message: EmailMessage) => Promise<void>;

let testSenderOverride: EmailSenderFn | null = null;

export function setTestEmailSender(sender: EmailSenderFn | null): void {
  testSenderOverride = sender;
}

/**
 * Sends email via SMTP settings in .env, or prints to console in Demo Mode
 * when SMTP_HOST is not configured.
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  if (testSenderOverride) {
    await testSenderOverride(message);
    return;
  }

  const env = getEnv();
  if (!env.SMTP_HOST) {
    const attachmentSummary =
      message.attachments && message.attachments.length > 0
        ? message.attachments
            .map((a) => `${a.filename} (${a.content.length} bytes)`)
            .join(', ')
        : 'None';
    console.log(
      [
        '================ SMARTSEAT EMAIL (CONSOLE DEMO MODE) ================',
        `From:        ${env.SMTP_FROM}`,
        `To:          ${message.to}`,
        `Subject:     ${message.subject}`,
        `Attachments: ${attachmentSummary}`,
        '---------------------------------------------------------------------',
        message.text,
        '====================================================================='
      ].join('\n')
    );
    return;
  }

  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth:
      env.SMTP_USER && env.SMTP_PASS
        ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
        : undefined
  });

  await transporter.sendMail({
    from: env.SMTP_FROM,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments: message.attachments
  });
}
