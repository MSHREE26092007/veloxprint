import type { SignedTicket, Stage } from "./simulation";

// The two tabs keep the queue in memory. Never send an operator key or a
// pickup PIN. A deployment with separate sites uses exact origin checks in
// both directions. Local installs use a session-specific BroadcastChannel.
export type Submission = { order: SignedTicket; screenshot?: Blob };
type Update = { id: string; stage: Stage };
type Reply = (update: Update) => void;

export function listenForTests(pass: string, customerOrigin: string | null,
  receive: (message: Submission, reply: Reply) => void) {
  if (!customerOrigin || customerOrigin === location.origin) {
    const channel = new BroadcastChannel(pass);
    channel.onmessage = event => receive(event.data, update => channel.postMessage(update));
    return () => channel.close();
  }
  const session = pass.split(".")[2];
  function listen(event: MessageEvent) {
    const source = event.source as Window | null;
    if (!source || event.origin !== customerOrigin || event.data?.session !== session) return;
    // Keep only the window and origin for replies, never the screenshot event.
    const origin = event.origin;
    receive(event.data, update => source.postMessage({ session, ...update }, origin));
  }
  window.addEventListener("message", listen);
  return () => window.removeEventListener("message", listen);
}

export function connectToAdmin(pass: string, adminOrigin: string | null, receive: Reply) {
  if (!adminOrigin || adminOrigin === location.origin || !window.opener) {
    const channel = new BroadcastChannel(pass);
    channel.onmessage = event => receive(event.data);
    return { send: (message: Submission) => channel.postMessage(message), close: () => channel.close() };
  }
  const session = pass.split(".")[2];
  const admin = window.opener as Window | null;
  function listen(event: MessageEvent) {
    if (event.origin === adminOrigin && event.source === admin && event.data?.session === session)
      receive(event.data);
  }
  window.addEventListener("message", listen);
  return {
    send: (message: Submission) => admin?.postMessage({ session, ...message }, adminOrigin),
    close: () => window.removeEventListener("message", listen),
  };
}
