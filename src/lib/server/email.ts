// Sends email through Resend's API (no package needed). Without RESEND_API_KEY nothing is sent: in development
// the email is printed to the console instead.
import { getSecret } from 'astro:env/server';
import { site } from '../../config/site';

/** Resend's shared test sender: works without a verified domain, but only delivers to your own Resend email. */
const TEST_FROM = 'Moya Aroma Therapy <onboarding@resend.dev>';

export type Email = {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /** Same key within 24 hours: Resend sends it only once (safe to retry). */
  idempotencyKey?: string;
};

export const emailConfigured = () => Boolean(getSecret('RESEND_API_KEY'));

/** Returns true when Resend accepted the email. Never throws. */
export async function sendEmail(email: Email): Promise<boolean> {
  const key = getSecret('RESEND_API_KEY');
  if (!key) {
    if (import.meta.env.DEV) console.info(`[email] RESEND_API_KEY not set; would send "${email.subject}" to ${email.to}\n${email.text}`);
    else console.error(`[email] RESEND_API_KEY not set; "${email.subject}" was not sent.`);
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(email.idempotencyKey ? { 'Idempotency-Key': email.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: getSecret('EMAIL_FROM') || TEST_FROM,
        to: [email.to],
        subject: email.subject,
        html: email.html,
        text: email.text,
        reply_to: email.replyTo ?? site.email,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error(`[email] Resend refused "${email.subject}" (${res.status}): ${await res.text()}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[email] sending "${email.subject}" failed`, err);
    return false;
  }
}
