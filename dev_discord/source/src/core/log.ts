let secret = '';

export function protectSecret(value: string): void {
  secret = value;
}

export function redact(text: string): string {
  let out = text;
  if (secret.length >= 8) out = out.split(secret).join('[hidden]');
  return out
    .replace(/[\w-]{23,28}\.[\w-]{6,7}\.[\w-]{27,}/g, '[hidden]')
    .replace(/(interactions|webhooks)\/(\d+)\/[\w-]+/g, '$1/$2/[hidden]')
    .replace(/mysql:\/\/\S+/gi, '[hidden]')
    .replace(/password=[^;\s]+/gi, 'password=[hidden]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[hidden]');
}

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as any).code;
    return redact(`${error.message}${code ? ` (code ${code})` : ''}`).slice(0, 500);
  }
  return redact(String(error)).slice(0, 500);
}

export const log = {
  info: (message: string): void => console.log(`[dev_discord] ${redact(message)}`),
  warn: (message: string): void => console.log(`^3[dev_discord] ${redact(message)}^7`),
  error: (message: string, error?: unknown): void =>
    console.log(`^1[dev_discord] ${redact(message)}${error === undefined ? '' : `: ${describeError(error)}`}^7`),
};
