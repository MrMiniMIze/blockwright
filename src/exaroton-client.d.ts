// Minimal types for the parts of the `exaroton` package we use (it ships none).
declare module "exaroton" {
  import { EventEmitter } from "node:events";

  export class Server extends EventEmitter {
    id: string;
    name: string;
    status: number;
    get(): Promise<this>;
    start(useOwnCredits?: boolean): Promise<unknown>;
    executeCommand(command: string): Promise<unknown>;
    extendStopTime(seconds: number): Promise<unknown>;
    stop(): Promise<unknown>;
    restart(): Promise<unknown>;
    /** A file on the server; .getConfig().getOptions() reads server.properties as a Map of options. */
    getFile(path: string): {
      getConfig(): { getOptions(update?: boolean): Promise<Map<string, { getValue(): unknown; setValue(v: unknown): void }>>; save(): Promise<unknown> };
    };
    subscribe(streams?: string | string[]): boolean;
    unsubscribe(streams?: string | string[]): boolean;
    getWebsocketClient(): { getStream(name: string): EventEmitter };
    on(event: "console:line", listener: (data: { line: string; rawLine: string }) => void): this;
    on(event: "status", listener: (server: Server) => void): this;
    on(event: string, listener: (...args: any[]) => void): this;
  }

  export class Client {
    constructor(apiToken: string);
    server(id: string): Server;
  }

  export const ServerStatus: {
    OFFLINE: 0; ONLINE: 1; STARTING: 2; STOPPING: 3; RESTARTING: 4;
    SAVING: 5; LOADING: 6; CRASHED: 7; PENDING: 8; PREPARING: 10;
  };
}
