'use strict';

/**
 * Layanan pengiriman email transaksional ringan (reset password & verifikasi email).
 * - Mendukung webhook HTTP generik (MAIL_WEBHOOK_URL) atau API Resend (RESEND_API_KEY).
 * - Bila penyedia email belum dikonfigurasi, fallback aman ke log server (pada mode non-produksi)
 *   tanpa membocorkan token ke respons HTTP.
 */
function createMailerService({ config, fetchImpl = fetch, onSend = null }) {
  async function kirimEmail({ to, subject, text, html, meta = {} }) {
    const payload = {
      from: config.MAIL_FROM || 'no-reply@deteksi-plagiarisme.local',
      to: String(to || '').trim(),
      subject: String(subject || ''),
      text: String(text || ''),
      html: String(html || ''),
    };

    if (typeof onSend === 'function') {
      onSend({ ...payload, meta });
    }

    // 1. Webhook email generik (mis. relay SMTP / worker internal)
    if (config.MAIL_WEBHOOK_URL) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
        if (config.MAIL_WEBHOOK_SECRET) {
          headers.Authorization = `Bearer ${config.MAIL_WEBHOOK_SECRET}`;
        }
        const resp = await fetchImpl(config.MAIL_WEBHOOK_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        return { sent: true, transport: 'webhook' };
      } catch (err) {
        console.error(`[mailer] gagal mengirim email via webhook ke ${payload.to}: ${err.message}`);
        return { sent: false, transport: 'webhook', error: err.message };
      } finally {
        clearTimeout(timer);
      }
    }

    // 2. Resend HTTP API bila dikonfigurasi
    if (config.RESEND_API_KEY) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${config.RESEND_API_KEY}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        return { sent: true, transport: 'resend' };
      } catch (err) {
        console.error(`[mailer] gagal mengirim email via Resend ke ${payload.to}: ${err.message}`);
        return { sent: false, transport: 'resend', error: err.message };
      } finally {
        clearTimeout(timer);
      }
    }

    // 3. Fallback aman ke log server (hanya mencetak tautan/token saat bukan produksi)
    if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') {
      console.log(`[mailer:dev] To=${payload.to} | Subject="${payload.subject}"\n${payload.text}`);
    } else if (process.env.NODE_ENV === 'production') {
      console.warn(`[mailer] Penyedia email (MAIL_WEBHOOK_URL / RESEND_API_KEY) belum dikonfigurasi; email untuk ${payload.to} tidak terkirim.`);
    }
    return { sent: true, transport: 'console' };
  }

  function sendPasswordResetEmail({ to, nama, token, resetUrl, expiresMinutes }) {
    const teks = [
      `Halo ${nama || 'Pengguna'},`,
      '',
      'Kami menerima permintaan reset password untuk akun Deteksi Plagiarisme TA milikmu.',
      `Gunakan tautan berikut untuk mengatur password baru (berlaku ${expiresMinutes} menit):`,
      resetUrl,
      '',
      'Jika kamu tidak meminta reset password, abaikan pesan ini.',
    ].join('\n');

    const html = `<p>Halo <strong>${nama || 'Pengguna'}</strong>,</p>`
      + '<p>Kami menerima permintaan reset password untuk akun Deteksi Plagiarisme TA milikmu.</p>'
      + `<p><a href="${resetUrl}">Reset Password Sekarang</a> (berlaku ${expiresMinutes} menit)</p>`
      + '<p>Jika kamu tidak meminta reset password, abaikan email ini.</p>';

    return kirimEmail({
      to,
      subject: 'Reset Password — Deteksi Plagiarisme TA',
      text: teks,
      html,
      meta: { type: 'password_reset', token, resetUrl, expiresMinutes },
    });
  }

  function sendVerificationEmail({ to, nama, token, verifyUrl, expiresHours }) {
    const teks = [
      `Halo ${nama || 'Pengguna'},`,
      '',
      'Terima kasih telah mendaftar di Deteksi Plagiarisme TA.',
      `Konfirmasi alamat emailmu melalui tautan berikut (berlaku ${expiresHours} jam):`,
      verifyUrl,
    ].join('\n');

    const html = `<p>Halo <strong>${nama || 'Pengguna'}</strong>,</p>`
      + '<p>Terima kasih telah mendaftar di Deteksi Plagiarisme TA.</p>'
      + `<p><a href="${verifyUrl}">Verifikasi Email Sekarang</a> (berlaku ${expiresHours} jam)</p>`;

    return kirimEmail({
      to,
      subject: 'Verifikasi Email — Deteksi Plagiarisme TA',
      text: teks,
      html,
      meta: { type: 'email_verification', token, verifyUrl, expiresHours },
    });
  }

  return {
    kirimEmail,
    sendPasswordResetEmail,
    sendVerificationEmail,
  };
}

module.exports = { createMailerService };
