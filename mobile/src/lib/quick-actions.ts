import * as QuickActions from 'expo-quick-actions';
import { Platform } from 'react-native';

import { getPlace } from '@/data/campus';
import { findUpcoming, formatClock, type ClassEntry } from '@/lib/schedule';

// iOS draws SF Symbols; Android shortcuts show the app icon, so they go without.
const icon = (symbol: string) => (Platform.OS === 'ios' ? `symbol:${symbol}` : null);

/** The app icon menu: next class, recent places, and the two most used screens, four at most for iOS. */
export function updateQuickActions(classes: ClassEntry[], recent: string[]) {
  const items: QuickActions.Action[] = [];
  const next = findUpcoming(classes, new Date());
  // Over a break the next class can be weeks away, and nobody wants directions to it yet.
  const nextPlace = next && next.daysAhead < 7 ? getPlace(next.entry.placeId) : undefined;
  if (next && nextPlace) {
    items.push({
      id: 'next-class',
      title: `Directions to ${nextPlace.name}`,
      subtitle: `${next.entry.name} · ${formatClock(next.entry.start)}`,
      icon: icon('figure.walk'),
      params: { href: '/', placeId: nextPlace.id, room: next.entry.room },
    });
  }
  for (const id of recent) {
    const place = getPlace(id);
    if (!place || place.id === nextPlace?.id || items.length >= 2) continue;
    items.push({ id: `place-${place.id}`, title: place.name, subtitle: 'Recent', icon: icon('mappin.and.ellipse'), params: { href: `/place/${place.id}` } });
  }
  items.push({ id: 'search', title: 'Search', icon: icon('magnifyingglass'), params: { href: '/search' } });
  items.push({ id: 'classes', title: 'My classes', icon: icon('calendar'), params: { href: '/classes' } });
  void QuickActions.setItems(items.slice(0, 4)).catch(() => undefined);
}
