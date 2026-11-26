export declare function hashPassword(password: string): Promise<string>;
export declare function verifyPassword(password: string, stored: string | null): Promise<boolean>;
export declare function token(bytes?: number): string;
export declare function sha256(value: string): string;
export declare function id(prefix: string): string;
export declare function pairCode(): string;
//# sourceMappingURL=crypto.d.ts.map