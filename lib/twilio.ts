import twilio from 'twilio';

type TwilioClient = ReturnType<typeof twilio>;

let twilioClientInstance: TwilioClient | null | undefined;

export function getTwilioClient(): TwilioClient | null {
    if (twilioClientInstance === undefined) {
        const accountSid = process.env.TWILIO_ACCOUNT_SID;
        const authToken = process.env.TWILIO_AUTH_TOKEN;
        twilioClientInstance = accountSid && authToken ? twilio(accountSid, authToken) : null;
    }
    return twilioClientInstance;
}

export function getTwilioPhoneNumber(): string | undefined {
    return process.env.TWILIO_PHONE_NUMBER;
}

export function isTwilioConfigured(): boolean {
    return Boolean(getTwilioClient() && getTwilioPhoneNumber());
}

export function hasValidPhone(phone?: string | null): phone is string {
    return Boolean(phone && phone.replace(/\D/g, '').length >= 10);
}

export function formatPhoneE164(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
    return phone.startsWith('+') ? phone : `+${digits}`;
}

export interface SMSRecipient {
    name: string;
    phone: string;
}

export async function sendBulkSMS(
    recipients: SMSRecipient[],
    body: string,
    logPrefix = '[SMS]'
): Promise<{ sentCount: number; failCount: number }> {
    const client = getTwilioClient();
    const from = getTwilioPhoneNumber();
    if (!client || !from) {
        return { sentCount: 0, failCount: recipients.length };
    }

    let sentCount = 0;
    let failCount = 0;

    await Promise.all(
        recipients.map(async (recipient) => {
            try {
                const to = formatPhoneE164(recipient.phone);
                await client.messages.create({ body, from, to });
                sentCount++;
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                console.error(`${logPrefix} Failed to send to ${recipient.name}:`, msg);
                failCount++;
            }
        })
    );

    return { sentCount, failCount };
}
