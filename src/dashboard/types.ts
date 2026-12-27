export interface TerminalStream {
  isTTY?: boolean;
  columns?: number;
  write(chunk: string): boolean;
  on?(event: 'resize', listener: () => void): void;
  off?(event: 'resize', listener: () => void): void;
  removeListener?(event: 'resize', listener: () => void): void;
}

export interface DashboardOptions {
  targetUrl: string;
  method: string;
  noProgress?: boolean;
  stream?: TerminalStream;
  isCI?: boolean;
  env?: Record<string, string | undefined>;
}
