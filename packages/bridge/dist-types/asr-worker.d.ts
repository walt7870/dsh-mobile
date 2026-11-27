export type WorkerIn = {
    type: 'start';
    id: number;
} | {
    type: 'audio';
    id: number;
    pcm: ArrayBuffer;
} | {
    type: 'finish';
    id: number;
} | {
    type: 'drop';
    id: number;
};
export type WorkerOut = {
    type: 'ready';
} | {
    type: 'failed';
    message: string;
} | {
    type: 'partial';
    id: number;
    text: string;
} | {
    type: 'pause';
    id: number;
    text: string;
} | {
    type: 'final';
    id: number;
    text: string;
};
//# sourceMappingURL=asr-worker.d.ts.map