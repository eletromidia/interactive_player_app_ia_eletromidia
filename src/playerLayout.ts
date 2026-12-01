import type { CSSProperties } from 'react';

import type { ScreenEnvironment } from './screenEnvironment';
import type { PlayerScreenDimensions } from './services/locationContext';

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

export interface ComputePlayerLayoutStyleParams {
  environment: ScreenEnvironment;
  dimensions: PlayerScreenDimensions | null;
  sidebarPadding: string;
  bottomPadding: string;
  viewportWidth: number;
  viewportHeight: number;
  playerAppliedScale: boolean;
}

export function computePlayerLayoutStyle({
  environment,
  dimensions,
  sidebarPadding,
  bottomPadding,
  viewportWidth,
  viewportHeight,
  playerAppliedScale,
}: ComputePlayerLayoutStyleParams): CSSProperties {
  // No container (elevador/totem via iframe), preserva exatamente o contrato
  // de reservas de sidebar/barra sem alterar dimensoes nem escala.
  if (environment === 'container') {
    return {
      paddingRight: sidebarPadding,
      paddingBottom: bottomPadding,
    };
  }

  const baseStyle: CSSProperties & Record<string, string | number | undefined> = {
    paddingRight: '0px',
    paddingBottom: '0px',
  };

  if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0) {
    return baseStyle;
  }

  baseStyle['--player-width'] = `${dimensions.width}px`;
  baseStyle['--player-height'] = `${dimensions.height}px`;

  if (playerAppliedScale) {
    baseStyle.width = '100%';
    baseStyle.height = '100%';
    return baseStyle;
  }

  const safeViewportW = viewportWidth > 0 ? viewportWidth : dimensions.width;
  const safeViewportH = viewportHeight > 0 ? viewportHeight : dimensions.height;
  const rotate = Number(dimensions.rotate) || 0;
  const needsRotation = rotate === 90 || rotate === 270;
  const rotatedW = needsRotation ? dimensions.height : dimensions.width;
  const rotatedH = needsRotation ? dimensions.width : dimensions.height;
  const divW = safeViewportW / rotatedW || 1;
  const divH = safeViewportH / rotatedH || 1;
  const scaleX = needsRotation ? divH : divW;
  const scaleY = needsRotation ? divW : divH;

  const rotateCss =
    rotate === 270
      ? 'rotate(-90deg)'
      : rotate === 90
        ? 'rotate(90deg)'
        : rotate === 180
          ? 'rotate(180deg)'
          : '';

  baseStyle.position = 'fixed';
  baseStyle.width = `${dimensions.width}px`;
  baseStyle.height = `${dimensions.height}px`;
  baseStyle.transformOrigin = 'left top';
  baseStyle.transform = `${rotateCss ? `${rotateCss} ` : ''}scale(${scaleX}, ${scaleY})`;
  baseStyle.top = rotate === 270 || rotate === 180 ? '100%' : '0';
  baseStyle.left = rotate === 90 || rotate === 180 ? '100%' : '0';

  return baseStyle;
}
