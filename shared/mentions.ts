export function mentionedEmails(body:string) {
  return [...new Set([...body.matchAll(/@([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi)].map(match=>match[1].toLowerCase()))];
}
