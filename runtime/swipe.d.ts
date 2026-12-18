export type Gesture = (action: string, amount?: number) => void
export function bindSwipe(
  surface: HTMLElement,
  enabled: () => boolean,
  send: Gesture,
  hostPort?: MessagePort,
): () => void
