export interface NotificationCapability {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  isNativeAndroid: boolean;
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

export function showLocalNotification(title: string, body: string, tag?: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible') return;

  try {
    const notification = new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: tag || 'afx-call',
      requireInteraction: tag?.startsWith('call-'),
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // Fallback ignored if browser blocks Notification constructor in SW-only contexts
  }
}
