export interface MailConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
}
export interface Mailer {
    sendCode(to: string, code: string, minutes: number): Promise<void>;
}
export declare function createMailer(config: MailConfig): Mailer;
//# sourceMappingURL=mailer.d.ts.map