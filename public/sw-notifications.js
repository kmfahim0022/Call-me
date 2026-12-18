/* global self, clients */

// Handles click & action button interactions for AFX CALL OS/system notifications
self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action || 'open';
  const data = notification && notification.data ? notification.data : {};

  if (notification && typeof notification.close === 'function') {
    notification.close();
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      const payload = {
        type: 'AFX_NOTIFICATION_ACTION',
        action,
        tag: notification ? notification.tag : '',
        callId: data.callId || '',
        kind: data.kind || 'call',
        url: data.url || '/',
      };

      for (const client of windowClients) {
        if ('focus' in client) {
          client.focus();
          client.postMessage(payload);
          return;
        }
      }

      if (clients.openWindow) {
        return clients.openWindow(data.url || '/');
      }
      return undefined;
    })
  );
});
