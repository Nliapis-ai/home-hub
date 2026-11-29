// Only nonsecret fields belong in a renderable draft. The password stays in its DOM input.
export function credentialDraft(config) {
  return { url: typeof config.url === 'string' ? config.url : '', allowInsecure: config.allowInsecure === true };
}
export function preserveCredentialView(view, hidden) {
  return !hidden && view === 'connect';
}
