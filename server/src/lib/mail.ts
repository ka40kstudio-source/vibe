import nodemailer from 'nodemailer';
import { config } from '../config.js';

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
const brevo = Boolean(config.brevoKey && config.mailFrom);

/** Коды при регистрации и входе включаются сами, когда настроена отправка писем. */
export const mailEnabled = brevo || Boolean(transport);

// «Pulse <mail@example.com>» или просто адрес
function sender() {
  const m = /^(.*)<(.+)>$/.exec(config.mailFrom ?? '');
  return m ? { name: m[1].trim() || 'Pulse', email: m[2].trim() } : { name: 'Pulse', email: config.mailFrom! };
}

async function send(to: string, subject: string, text: string) {
  if (brevo) {
    const res = await fetch(config.brevoUrl, {
      method: 'POST',
      headers: { 'api-key': config.brevoKey!, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: sender(), to: [{ email: to }], subject, textContent: text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return;
  }
  await transport!.sendMail({ from: config.mailFrom ?? 'Pulse <no-reply@pulse.local>', to, subject, text });
}

export const sendCode = (email: string, code: string) =>
  send(email, `${code} — код Pulse`, `Ваш код для Pulse: ${code}\n\nОн действует 10 минут. Никому его не сообщайте. Если вы не запрашивали код, проигнорируйте письмо.`);

export async function sendReset(email: string, link: string) {
  if (!mailEnabled) {
    console.log(`\n[почта не настроена] Ссылка для сброса пароля ${email}:\n${link}\n`);
    return;
  }
  await send(email, 'Восстановление пароля Pulse', `Чтобы задать новый пароль, откройте ссылку (действует 1 час):\n${link}\n\nЕсли вы не запрашивали сброс, проигнорируйте письмо.`);
}
