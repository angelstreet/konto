/** Logs the cause and answers without it: messages can carry SQL, paths or a provider's reply. */
export function serverError(c: any, where: string, err: unknown, status: 500 | 502 = 500) {
  console.error(`[${where}]`, err);
  return c.json({ error: 'Something went wrong. Try again in a moment.' }, status);
}
