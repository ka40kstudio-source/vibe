import nodemailer from 'nodemailer';
import { config } from '../config.js';

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;

export async function sendReset(email: string, link: string) {
  if (!transport) {
    console.log(`\n[почта не настроена] Ссылка для сброса пароля ${email}:\n${link}\n`);
    return;
  }
  await transport.sendMail({
    from: config.mailFrom,
    to: email,
    subject: 'Восстановление пароля Vibe',
    text: `Чтобы задать новый пароль, откройте ссылку (действует 1 час):\n${link}\n\nЕсли вы не запрашивали сброс, проигнорируйте письмо.`,
  });
}
