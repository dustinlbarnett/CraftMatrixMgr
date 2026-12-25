/* CraftMatrix Web Push service worker handlers (imported by Workbox) */

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    if (event.data) {
      payload = event.data.json();
    }
  } catch {
    try {
      payload = {
        title: 'CraftMatrix Alert',
        body: event.data ? event.data.text() : 'New server notification.',
      };
    } catch {
      payload = {
        title: 'CraftMatrix Alert',
        body: 'New server notification.',
      };
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 120)
      : 'CraftMatrix Alert';
  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim().slice(0, 400)
      : 'Open CraftMatrix to inspect this alert.';
  const tag =
    typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim().slice(0, 80)
      : 'craftmatrix-alert';
  const rawUrl = typeof payload.url === 'string' ? payload.url.trim() : '/';
  const safeUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';

  const options = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    renotify: true,
    requireInteraction: payload.severity === 'critical',
    timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
    data: {
      url: safeUrl,
      category: typeof payload.category === 'string' ? payload.category : 'general',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const rawUrl = typeof data.url === 'string' ? data.url.trim() : '/';
  const safeUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';
  const targetUrl = new URL(safeUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            return client.focus().then((focused) => {
              if (focused && 'navigate' in focused && focused.url !== targetUrl) {
                return focused.navigate(targetUrl).catch(() => focused);
              }
              return focused;
            });
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
