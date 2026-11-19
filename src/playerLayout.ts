const sidebarWidthStorageKey = 'player.sidebarWidthPx';

export function readPlayerSidebarPadding(): string {
  const storedValue = window.localStorage.getItem(sidebarWidthStorageKey);

  if (storedValue === null) {
    return '0px';
  }

  const normalizedValue = storedValue.trim().replace(/px$/i, '');
  const numericValue = Number.parseInt(normalizedValue, 10);

  if (!Number.isFinite(numericValue) || numericValue < 0) {
    return '0px';
  }

  return `${numericValue}px`;
}

export function readPlayerBottomPadding(): string {
  const rawReserve = Number(window.localStorage.getItem('player.sidebarBottomReservePx'));
  const reserve = Number.isFinite(rawReserve) && rawReserve > 0 ? rawReserve : 0;
  try {
    const rawConfig = window.localStorage.getItem('player.servicebarConfig');
    const config = rawConfig ? JSON.parse(rawConfig) as { alturaBarraFlat?: number } : null;
    const height = Number(config?.alturaBarraFlat);
    return `${reserve + (Number.isFinite(height) && height > 0 ? height : 0)}px`;
  } catch {
    return `${reserve}px`;
  }
}
