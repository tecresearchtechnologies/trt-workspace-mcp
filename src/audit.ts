export function audit(event: string, details: Record<string, string | number | boolean> = {}): void {
  process.stderr.write(`${JSON.stringify({ timestamp: new Date().toISOString(), event, ...details })}\n`);
}
