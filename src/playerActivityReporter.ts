const playerActivityMessageType = 'PLAYER_IFRAME_USER_ACTIVITY';
const activityThrottleMs = 500;
const activityEvents: (keyof DocumentEventMap)[] = [
  'pointerdown',
  'pointermove',
  'touchstart',
  'touchmove',
  'wheel',
  'keydown',
  'scroll',
  'focus',
  'blur'
];

export function installPlayerActivityReporter(targetWindow: Window = window): () => void {
  if (targetWindow.parent === targetWindow) {
    return () => undefined;
  }

  let lastMessageAt = 0;
  let pendingMessageTimer: number | undefined;

  const sendActivityMessage = (): void => {
    targetWindow.parent.postMessage({ type: playerActivityMessageType }, '*');
  };

  const reportActivity = (): void => {
    const now = Date.now();
    const elapsedMs = now - lastMessageAt;

    if (elapsedMs >= activityThrottleMs) {
      lastMessageAt = now;
      sendActivityMessage();
      return;
    }

    if (pendingMessageTimer !== undefined) {
      return;
    }

    pendingMessageTimer = targetWindow.setTimeout(() => {
      pendingMessageTimer = undefined;
      lastMessageAt = Date.now();
      sendActivityMessage();
    }, activityThrottleMs - elapsedMs);
  };

  for (const eventName of activityEvents) {
    targetWindow.document.addEventListener(eventName, reportActivity, { capture: true, passive: true });
  }
  targetWindow.addEventListener('blur', reportActivity, { capture: true, passive: true });

  return () => {
    if (pendingMessageTimer !== undefined) {
      targetWindow.clearTimeout(pendingMessageTimer);
    }

    for (const eventName of activityEvents) {
      targetWindow.document.removeEventListener(eventName, reportActivity, { capture: true });
    }
    targetWindow.removeEventListener('blur', reportActivity, { capture: true });
  };
}
