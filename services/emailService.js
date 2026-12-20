const nodemailer = require('nodemailer');
const env = require('../config/env');

let transporter = null;
if (env.flags.hasSmtp) {
    transporter = nodemailer.createTransport({
        host: env.smtp.host,
        port: env.smtp.port,
        secure: env.smtp.port === 465,
        auth: {
            user: env.smtp.user,
            pass: env.smtp.pass,
        },
    });
}

async function sendMail({ to, subject, html, text }) {
    if (!transporter) {
        console.log(`[Email DEV Fallback] To=${to} | Subject="${subject}"\n${text || html}`);
        return { delivered: false, devPreview: true };
    }
    const info = await transporter.sendMail({
        from: env.smtp.from,
        to,
        subject,
        html,
        text,
    });
    return { delivered: true, messageId: info.messageId };
}

async function sendVerificationEmail(user, token) {
    const verifyUrl = `${env.appUrl}/auth/verify-email/${token}`;
    return sendMail({
        to: user.email,
        subject: 'Verify your Grovia account',
        html: `<p>Hi ${user.firstName},</p><p>Verify your email by clicking: <a href="${verifyUrl}">${verifyUrl}</a></p>`,
        text: `Hi ${user.firstName}, verify your email: ${verifyUrl}`,
    });
}

async function sendPasswordResetEmail(user, token) {
    const resetUrl = `${env.appUrl}/reset-password/${token}`;
    return sendMail({
        to: user.email,
        subject: 'Reset your Grovia password',
        html: `<p>Hi ${user.firstName},</p><p>Reset your password here (valid for 1 hour): <a href="${resetUrl}">${resetUrl}</a></p>`,
        text: `Hi ${user.firstName}, reset your password: ${resetUrl}`,
    });
}

module.exports = {
    sendMail,
    sendVerificationEmail,
    sendPasswordResetEmail,
};
