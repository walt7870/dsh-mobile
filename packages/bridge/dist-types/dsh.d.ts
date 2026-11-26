/**
 * The slice of the DSH 0.2.x Host API this plugin uses, written out so it depends on no DSH
 * package (the Host provides the real objects): cordis contexts, the command runtime, the
 * Connection service's in-process Peers and the API Gateway's wire dispatchers.
 */
export type Listener = (...args: any[]) => unknown;
export interface DshContext {
    on(event: string, listener: Listener, options?: {
        prepend?: boolean;
    }): () => void;
    get(name: string): unknown;
    effect?(body: () => () => unknown): void;
}
export interface DshAgent {
    readonly id: string;
    readonly session: {
        readonly id: string;
    };
}
export type CommandResult = {
    readonly kind: 'success';
    readonly text?: string;
} | {
    readonly kind: 'error';
    readonly text: string;
};
export interface CommandDefinition {
    readonly name: string;
    readonly description: string;
    readonly input?: {
        readonly hint: string;
    };
    readonly handler: (invocation: {
        agent: DshAgent;
        rawInput: string;
    }) => CommandResult | Promise<CommandResult>;
}
export interface CommandRuntime {
    register(definition: CommandDefinition): () => void;
}
/** `@deepseek-ai/dsh-client-connection` Peer: one caller identity with its own lifetime scope. */
export interface Peer {
    readonly id: string;
    readonly principal: {
        kind: string;
    };
    readonly signal: AbortSignal;
    dispose(): Promise<void> | void;
}
/** `ctx.connection` on the Host. */
export interface ConnectionService {
    createPeer(options: {
        principal: {
            kind: 'owner';
        };
        interactions?: 'answer' | 'none';
    }): Peer;
}
/** `ctx.typertGateway` on the Host. */
export interface ApiGateway {
    dispatchRpc(endpoint: string, payload: unknown, signal: AbortSignal, peer: Peer): Promise<unknown>;
    openWireStream(endpoint: string, payload: unknown, uplink: AsyncIterable<unknown>, peer: Peer, signal: AbortSignal, control: AbortController, uplinkWindow: {
        maxBytes: number;
        frameOverheadBytes: number;
    }): Promise<AsyncIterable<unknown>>;
    wireStream?: {
        failure?: (error: unknown) => {
            code: string;
            message: string;
        };
    };
}
//# sourceMappingURL=dsh.d.ts.map