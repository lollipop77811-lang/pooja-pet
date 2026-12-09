export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

export interface EmailAttachment {
  filename: string;
  contentBase64: string;
  contentType: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: EmailAttachment[];
}

export interface EmailSender {
  sendEmail(message: EmailMessage): Promise<void>;
}
