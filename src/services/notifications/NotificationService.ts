export interface NotificationCapability {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  isNativeAndroid: boolean;
}

export interface LocalNotificationOptions {
  onClick?: () => void;
  requireInteraction?: boolean;
  showWhenVisible?: boolean;
  renotify?: boolean;
  vibrate?: number[];
  data?: Record<string, unknown>;
  actions?: Array<{ action: string; title: string }>;
}

export interface NotificationActionPayload {
  action: string;
  tag: string;
  callId: string;
  kind: string;
  url?: string;
}

// Track fallback Window Notification instances so we can close/replace them cleanly
const activeWindowNotifications = new Map<string, Notification>();

async function getActiveServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing && existing.active) return existing;
    return null;
  } catch {
    return null;
  }
}

export function getNotificationCapability(): NotificationCapability {
  const isNativeAndroid =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { supported: false, permission: 'unsupported', isNativeAndroid };
  }

  return {
    supported: true,
    permission: Notification.permission,
    isNativeAndroid,
  };
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function closeCallNotification(tag?: string): void {
  if (tag) {
    const prev = activeWindowNotifications.get(tag);
    if (prev) {
      try {
        prev.close();
      } catch {
        // Ignore
      }
      activeWindowNotifications.delete(tag);
    }
  } else {
    for (const [k, n] of activeWindowNotifications.entries()) {
      if (k.startsWith('call-')) {
        try {
          n.close();
        } catch {
          // Ignore
        }
        activeWindowNotifications.delete(k);
      }
    }
  }

  void getActiveServiceWorkerRegistration().then((reg) => {
    if (!reg || typeof reg.getNotifications !== 'function') return;
    reg
      .getNotifications(tag ? { tag } : undefined)
      .then((list) => {
        for (const item of list) {
          if (!tag && !item.tag.startsWith('call-')) continue;
          try {
            item.close();
          } catch {
            // Ignore
          }
        }
      })
      .catch(() => {});
  });
}

export function showLocalNotification(
  title: string,
  body: string,
  tag?: string,
  options?: LocalNotificationOptions
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  const isVisible = typeof document !== 'undefined' && document.visibilityState === 'visible';
  if (isVisible && !options?.showWhenVisible) return;

  const resolvedTag = tag || 'afx-call';
  const requireInteraction = options?.requireInteraction ?? resolvedTag.startsWith('call-');

  void (async () => {
    // Prefer Service Worker registration (required for Chrome Android & action buttons)
    const reg = await getActiveServiceWorkerRegistration();
    if (reg && typeof reg.showNotification === 'function') {
      try {
        const swOptions: NotificationOptions & {
          renotify?: boolean;
          vibrate?: number[];
          actions?: Array<{ action: string; title: string }>;
        } = {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: resolvedTag,
          requireInteraction,
          renotify: options?.renotify ?? resolvedTag.startsWith('call-'),
          data: {
            url: '/',
            ...(options?.data || {}),
          },
        };
        if (options?.vibrate && options.vibrate.length > 0) {
          swOptions.vibrate = options.vibrate;
        }
        if (options?.actions && options.actions.length > 0) {
          swOptions.actions = options.actions;
        }
        await reg.showNotification(title, swOptions);
        return;
      } catch {
        // Fall through to window Notification fallback
      }
    }

    try {
      const prev = activeWindowNotifications.get(resolvedTag);
      if (prev) prev.close();

      const notification = new Notification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: resolvedTag,
        requireInteraction,
      });
      activeWindowNotifications.set(resolvedTag, notification);
      notification.onclose = () => {
        if (activeWindowNotifications.get(resolvedTag) === notification) {
          activeWindowNotifications.delete(resolvedTag);
        }
      };
      notification.onclick = () => {
        window.focus();
        options?.onClick?.();
        notification.close();
      };
    } catch {
      // Fallback ignored if browser blocks Notification constructor in SW-only contexts
    }
  })();
}

export function showIncomingCallNotification(
  callId: string,
  callerName: string,
  callerAfxId: string,
  onClick?: () => void
): void {
  showLocalNotification(
    'Incoming AFX CALL',
    `${callerName} (${callerAfxId}) is calling you...`,
    `call-${callId}`,
    {
      onClick,
      showWhenVisible: true,
      requireInteraction: true,
      renotify: true,
      vibrate: [300, 160, 300, 160, 300],
      data: { kind: 'incoming_call', callId },
      actions: [
        { action: 'accept', title: 'Accept' },
        { action: 'decline', title: 'Decline' },
      ],
    }
  );
}

export function showOutgoingCallNotification(
  callId: string,
  calleeName: string,
  calleeAfxId: string,
  statusLabel: string,
  onClick?: () => void
): void {
  showLocalNotification(
    `${statusLabel} · ${calleeName}`,
    `AFX CALL · ${calleeAfxId}`,
    `call-${callId}`,
    {
      onClick,
      showWhenVisible: true,
      requireInteraction: false,
      renotify: false,
      data: { kind: 'outgoing_call', callId },
      actions: [{ action: 'hangup', title: 'End Call' }],
    }
  );
}

export function showMissedCallNotification(
  callerName: string,
  callerAfxId: string,
  onClick?: () => void
): void {
  showLocalNotification(
    'Missed AFX CALL',
    `${callerName} (${callerAfxId}) called you`,
    `missed-${callerAfxId}`,
    {
      onClick,
      showWhenVisible: false,
      requireInteraction: false,
      data: { kind: 'missed_call' },
    }
  );
}

export function subscribeToNotificationActions(
  handler: (payload: NotificationActionPayload) => void
): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  const listener = (event: MessageEvent) => {
    const data = event.data as (NotificationActionPayload & { type?: string }) | undefined;
    if (!data || data.type !== 'AFX_NOTIFICATION_ACTION') return;
    handler({
      action: data.action || 'open',
      tag: data.tag || '',
      callId: data.callId || '',
      kind: data.kind || 'call',
      url: data.url,
    });
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}

export function dispatchCallWindowEvent(
  event: 'incoming' | 'calling' | 'ringing' | 'connected' | 'ended' | 'missed',
  detail: { callId: string; peerName: string; peerAfxId: string }
): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('afx-call-event', { detail: { event, ...detail } }));
  } catch {
    // Ignore
  }
}

export function updateDocumentBadgeTitle(unseenMissedCount: number): void {
  if (typeof document === 'undefined') return;
  if (unseenMissedCount > 0) {
    const label = unseenMissedCount > 99 ? '99+' : String(unseenMissedCount);
    document.title = `(${label}) AFX CALL`;
  } else {
    document.title = 'AFX CALL';
  }
}

