import { getEnv } from '../config/env.js';

export interface WhatsAppMessage {
  /** Recipient phone number in E.164 format (e.g. +919876543210) */
  to: string;
  /** Plain text message body (used in console/Twilio or as fallback) */
  body: string;
  /** Optional Meta Cloud API template parameters in order */
  templateParams?: string[];
  /** Optional override for Meta template name */
  templateName?: string;
}

export interface WhatsAppProvider {
  readonly name: string;
  send(message: WhatsAppMessage): Promise<void>;
}

export type WhatsAppSenderFn = (message: WhatsAppMessage) => Promise<void>;

let testWhatsAppSender: WhatsAppSenderFn | null = null;

export function setTestWhatsAppSender(sender: WhatsAppSenderFn | null): void {
  testWhatsAppSender = sender;
}

class ConsoleWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'console';

  async send(message: WhatsAppMessage): Promise<void> {
    console.log(
      [
        '============== SMARTSEAT WHATSAPP (CONSOLE DEMO MODE) ==============',
        `To:       ${message.to}`,
        `Template: ${message.templateName ?? 'text'}`,
        '--------------------------------------------------------------------',
        message.body,
        '===================================================================='
      ].join('\n')
    );
  }
}

class MetaCloudWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'meta';

  async send(message: WhatsAppMessage): Promise<void> {
    const env = getEnv();
    if (!env.WHATSAPP_META_TOKEN || !env.WHATSAPP_META_PHONE_NUMBER_ID) {
      throw new Error(
        'Meta WhatsApp Cloud API is selected but WHATSAPP_META_TOKEN or WHATSAPP_META_PHONE_NUMBER_ID is missing'
      );
    }

    const toDigits = message.to.replace(/^\+/, '');
    const templateName = message.templateName || env.WHATSAPP_META_TEMPLATE_NAME;
    const url = `https://graph.facebook.com/v21.0/${env.WHATSAPP_META_PHONE_NUMBER_ID}/messages`;

    // Business-initiated messages on Meta Cloud API use approved templates
    const payload = templateName
      ? {
          messaging_product: 'whatsapp',
          to: toDigits,
          type: 'template',
          template: {
            name: templateName,
            language: { code: env.WHATSAPP_META_TEMPLATE_LANG || 'en' },
            components:
              message.templateParams && message.templateParams.length > 0
                ? [
                    {
                      type: 'body',
                      parameters: message.templateParams.map((text) => ({
                        type: 'text',
                        text
                      }))
                    }
                  ]
                : []
          }
        }
      : {
          messaging_product: 'whatsapp',
          to: toDigits,
          type: 'text',
          text: { body: message.body }
        };

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_META_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => res.statusText);
      throw new Error(`Meta WhatsApp API error (${res.status}): ${errBody}`);
    }
  }
}

class TwilioWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'twilio';

  async send(message: WhatsAppMessage): Promise<void> {
    const env = getEnv();
    if (
      !env.TWILIO_ACCOUNT_SID ||
      !env.TWILIO_AUTH_TOKEN ||
      !env.TWILIO_WHATSAPP_FROM
    ) {
      throw new Error(
        'Twilio WhatsApp is selected but TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, or TWILIO_WHATSAPP_FROM is missing'
      );
    }

    const url = `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`;
    const fromVal = env.TWILIO_WHATSAPP_FROM.startsWith('whatsapp:')
      ? env.TWILIO_WHATSAPP_FROM
      : `whatsapp:${env.TWILIO_WHATSAPP_FROM}`;
    const toVal = message.to.startsWith('whatsapp:')
      ? message.to
      : `whatsapp:${message.to}`;

    const form = new URLSearchParams();
    form.set('From', fromVal);
    form.set('To', toVal);
    form.set('Body', message.body);

    const auth = Buffer.from(
      `${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`
    ).toString('base64');

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: form.toString()
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => res.statusText);
      throw new Error(`Twilio WhatsApp API error (${res.status}): ${errBody}`);
    }
  }
}

export function getWhatsAppProvider(): WhatsAppProvider {
  const provider = getEnv().WHATSAPP_PROVIDER;
  if (provider === 'meta') return new MetaCloudWhatsAppProvider();
  if (provider === 'twilio') return new TwilioWhatsAppProvider();
  return new ConsoleWhatsAppProvider();
}

export async function sendWhatsApp(message: WhatsAppMessage): Promise<void> {
  if (testWhatsAppSender) {
    await testWhatsAppSender(message);
    return;
  }
  const provider = getWhatsAppProvider();
  await provider.send(message);
}
