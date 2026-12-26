import { useCallback, useEffect, useState } from 'react';

export type Tab = 'browse' | 'genie' | 'orders';

export type AppRoute =
  | { tab: 'browse'; restaurantId: string | null }
  | { tab: 'genie'; conversationId: string | null }
  | { tab: 'orders'; orderId: string | null };

export function parseRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const parts = clean.split('/').filter(Boolean);

  if (parts.length === 0) {
    return { tab: 'browse', restaurantId: null };
  }

  if (parts[0] === 'restaurants' && parts[1]) {
    return { tab: 'browse', restaurantId: decodeURIComponent(parts[1]) };
  }

  if (parts[0] === 'genie') {
    return {
      tab: 'genie',
      conversationId: parts[1] ? decodeURIComponent(parts[1]) : null,
    };
  }

  if (parts[0] === 'orders') {
    return {
      tab: 'orders',
      orderId: parts[1] ? decodeURIComponent(parts[1]) : null,
    };
  }

  return { tab: 'browse', restaurantId: null };
}

export function routeToPath(route: AppRoute): string {
  if (route.tab === 'browse') {
    return route.restaurantId
      ? `/restaurants/${encodeURIComponent(route.restaurantId)}`
      : '/';
  }
  if (route.tab === 'genie') {
    return route.conversationId
      ? `/genie/${encodeURIComponent(route.conversationId)}`
      : '/genie';
  }
  return route.orderId ? `/orders/${encodeURIComponent(route.orderId)}` : '/orders';
}

export function useAppRoute() {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRoute(window.location.pathname),
  );

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((next: AppRoute, options?: { replace?: boolean }) => {
    const targetPath = routeToPath(next);
    if (window.location.pathname !== targetPath) {
      if (options?.replace) {
        window.history.replaceState(null, '', targetPath);
      } else {
        window.history.pushState(null, '', targetPath);
      }
    }
    setRoute(next);
  }, []);

  return { route, navigate };
}
