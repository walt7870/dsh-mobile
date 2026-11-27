import { type AsrEvent } from '@dsh-mobile/protocol';
export declare const ASR_MODEL: {
    id: string;
    files: {
        name: string;
        bytes: number;
        sha256: string;
    }[];
};
export declare class AsrError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export interface Utterance {
    /** base64 Int16 PCM at 16 kHz; buffered until the recognizer is ready. */
    audio(pcmBase64: string): void;
    /** No more audio: resolves with the full text. */
    finish(): Promise<string>;
    drop(): void;
}
export declare class Asr {
    private readonly options;
    private worker;
    private starting;
    private downloading;
    private readonly progress;
    private readonly waiting;
    private nextId;
    private idle;
    constructor(options: {
        relayUrl: () => string | undefined;
        log: (message: string) => void;
    });
    get modelDir(): string;
    modelReady(): boolean;
    get active(): number;
    open(emit: (event: AsrEvent) => void, onError: (error: AsrError) => void): Utterance;
    dispose(): Promise<void>;
    private scheduleIdle;
    private ensureWorker;
    private spawn;
    private ensureModel;
    private download;
    private lastReport;
    private report;
}
//# sourceMappingURL=asr.d.ts.map