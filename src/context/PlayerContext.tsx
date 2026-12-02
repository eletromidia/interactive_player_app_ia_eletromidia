import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  readPlayerBottomPadding,
  readPlayerSidebarPadding,
} from '../playerLayout';
import {
  type ScreenEnvironment,
  type SecondaryWindowCommandEvent,
  type SecondaryWindowContextPayload,
  detectScreenEnvironment,
  getSecondaryWindowBridge,
  hasPlayerAppliedLayoutScale,
  isToggleCloseCommand,
} from '../screenEnvironment';
import {
  type LocationContext,
  type PlayerRuntimeContext,
  type PlayerRuntimeContextSource,
  type PlayerScreenDimensions,
  extractPlayerRuntimeContext,
  loadPlayerRuntimeContext,
} from '../services/locationContext';
import {
  type ParsedPlayerAppAction,
  buildPlayerAppReadyMessage,
  parsePlayerAppActionMessage,
  parsePlayerAppDataMessage,
} from './playerContract';

export type PlayerContextSource = 'postmessage' | PlayerRuntimeContextSource;

export interface PlayerContextValue {
  environment: ScreenEnvironment;
  source: PlayerContextSource;
  location: LocationContext;
  locationInstructions: string;
  dimensions: PlayerScreenDimensions | null;
  playerAppliedScale: boolean;
  sidebarPadding: string;
  bottomPadding: string;
  viewport: { width: number; height: number };
  isReady: boolean;
  ensureReady: () => Promise<PlayerRuntimeContext>;
  getLocationInstructions: () => string;
  subscribeAction: (
    listener: (action: ParsedPlayerAppAction) => void,
  ) => () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

function postReadyHandshake(environment: ScreenEnvironment): void {
  if (typeof window === 'undefined') {
    return;
  }
  const msg = buildPlayerAppReadyMessage();
  if (environment === 'container') {
    if (window.parent && typeof window.parent.postMessage === 'function') {
      window.parent.postMessage(msg, '*');
    }
    return;
  }

  const targetOrigin =
    window.location.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '*';
  window.postMessage(msg, targetOrigin);
}

export function PlayerContextProvider({ children }: { children: ReactNode }) {
  const [environment] = useState<ScreenEnvironment>(() =>
    detectScreenEnvironment(),
  );
  const [source, setSource] = useState<PlayerContextSource>('none');
  const [location, setLocation] = useState<LocationContext>({});
  const [locationInstructions, setLocationInstructions] = useState('');
  const [dimensions, setDimensions] = useState<PlayerScreenDimensions | null>(
    null,
  );
  const [playerAppliedScale, setPlayerAppliedScale] = useState(() =>
    hasPlayerAppliedLayoutScale(),
  );
  const [sidebarPadding, setSidebarPadding] = useState(() =>
    readPlayerSidebarPadding(),
  );
  const [bottomPadding, setBottomPadding] = useState(() =>
    readPlayerBottomPadding(),
  );
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 0,
    height: typeof window !== 'undefined' ? window.innerHeight : 0,
  }));
  const [isReady, setIsReady] = useState(false);

  const locationRef = useRef<LocationContext>({});
  const locationInstructionsRef = useRef('');
  const dimensionsRef = useRef<PlayerScreenDimensions | null>(null);
  const sourceRef = useRef<PlayerContextSource>('none');
  const postMessageHasLocationRef = useRef(false);
  const postMessageHasDimensionsRef = useRef(false);
  const postMessageHasDataRef = useRef(false);
  const fallbackSettledRef = useRef(false);
  const fallbackPromiseRef = useRef<Promise<PlayerRuntimeContext> | null>(null);
  const readyWaitersRef = useRef<Array<(ctx: PlayerRuntimeContext) => void>>(
    [],
  );
  const actionListenersRef = useRef<
    Set<(action: ParsedPlayerAppAction) => void>
  >(new Set());

  const currentRuntimeSnapshot = useCallback(
    (): PlayerRuntimeContext => ({
      source:
        sourceRef.current === 'postmessage' ? 'player' : sourceRef.current,
      location: locationRef.current,
      dimensions: dimensionsRef.current,
      locationInstructions: locationInstructionsRef.current,
    }),
    [],
  );

  const flushReadyWaiters = useCallback(() => {
    if (readyWaitersRef.current.length === 0) {
      return;
    }
    const snapshot = currentRuntimeSnapshot();
    const waiters = readyWaitersRef.current.splice(0);
    for (const resolve of waiters) {
      resolve(snapshot);
    }
  }, [currentRuntimeSnapshot]);

  const emitAction = useCallback((action: ParsedPlayerAppAction) => {
    for (const listener of actionListenersRef.current) {
      listener(action);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const handleMessage = (event: MessageEvent) => {
      const parsedData = parsePlayerAppDataMessage(event.data);
      if (parsedData) {
        if (!parsedData.hasLocation && !parsedData.hasLayout) {
          return;
        }

        postMessageHasDataRef.current = true;

        if (parsedData.hasLocation) {
          postMessageHasLocationRef.current = true;
          locationRef.current = parsedData.location;
          locationInstructionsRef.current = parsedData.locationInstructions;
          setLocation(parsedData.location);
          setLocationInstructions(parsedData.locationInstructions);
        }

        if (parsedData.dimensions) {
          postMessageHasDimensionsRef.current = true;
          dimensionsRef.current = parsedData.dimensions;
          setDimensions(parsedData.dimensions);
        }

        if (parsedData.applyLayoutScale !== undefined) {
          setPlayerAppliedScale(parsedData.applyLayoutScale);
        }
        if (parsedData.sidebarPadding !== undefined) {
          setSidebarPadding(parsedData.sidebarPadding);
        }
        if (parsedData.bottomPadding !== undefined) {
          setBottomPadding(parsedData.bottomPadding);
        }

        sourceRef.current = 'postmessage';
        setSource('postmessage');
        setIsReady(true);
        flushReadyWaiters();
        return;
      }

      const parsedAction = parsePlayerAppActionMessage(event.data);
      if (parsedAction) {
        emitAction(parsedAction);
      }
    };

    window.addEventListener('message', handleMessage);

    const handleStorageAndResize = () => {
      setSidebarPadding(readPlayerSidebarPadding());
      setBottomPadding(readPlayerBottomPadding());
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };

    const handleResize = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
      if (environment === 'container') {
        setSidebarPadding(readPlayerSidebarPadding());
        setBottomPadding(readPlayerBottomPadding());
      }
    };

    if (environment === 'container') {
      window.addEventListener('storage', handleStorageAndResize);
    }
    window.addEventListener('resize', handleResize);

    // Fallback retrocompatível para hosts antigos (player:ready / player:command / onSecondaryWindowClosing)
    const handleLegacyReady = (event: Event) => {
      const detail = (event as CustomEvent<SecondaryWindowContextPayload>)
        .detail;
      const extracted = extractPlayerRuntimeContext(detail);
      if (extracted.locationInstructions) {
        locationRef.current = extracted.location;
        locationInstructionsRef.current = extracted.locationInstructions;
        setLocation(extracted.location);
        setLocationInstructions(extracted.locationInstructions);
      }
      if (extracted.dimensions) {
        dimensionsRef.current = extracted.dimensions;
        setDimensions(extracted.dimensions);
      }
      setPlayerAppliedScale(hasPlayerAppliedLayoutScale());
      if (!postMessageHasDataRef.current && extracted.source) {
        sourceRef.current = extracted.source;
        setSource(extracted.source);
      }
      setIsReady(true);
      flushReadyWaiters();
    };

    const handleLegacyCommand = (event: Event) => {
      const detail = (event as CustomEvent<SecondaryWindowCommandEvent>)
        .detail;
      if (!isToggleCloseCommand(detail)) {
        return;
      }
      emitAction({
        action: 'toggle-close',
        command: detail?.command,
        button: detail?.button,
        gesture: detail?.gesture,
      });
    };

    let unsubscribeClosing: (() => void) | void;
    if (environment === 'mub-rua') {
      window.addEventListener('player:ready', handleLegacyReady);
      window.addEventListener('player:command', handleLegacyCommand);

      const bridge = getSecondaryWindowBridge();
      unsubscribeClosing = bridge?.onSecondaryWindowClosing?.((payload) => {
        const reason =
          payload && typeof payload === 'object' && 'reason' in payload
            ? String(
                (payload as { reason?: unknown }).reason ?? 'player-close',
              )
            : 'player-close';
        emitAction({ action: 'closing', reason });
      });
    }

    // Inicia handshake + carregamento de fallback em paralelo
    postReadyHandshake(environment);

    fallbackPromiseRef.current = loadPlayerRuntimeContext(environment)
      .catch(
        (): PlayerRuntimeContext => ({
          source: 'none',
          location: {},
          dimensions: null,
          locationInstructions: '',
        }),
      )
      .then((ctx) => {
        fallbackSettledRef.current = true;

        if (!postMessageHasLocationRef.current && ctx.locationInstructions) {
          locationRef.current = ctx.location;
          locationInstructionsRef.current = ctx.locationInstructions;
          setLocation(ctx.location);
          setLocationInstructions(ctx.locationInstructions);
        }
        if (!postMessageHasDimensionsRef.current && ctx.dimensions) {
          dimensionsRef.current = ctx.dimensions;
          setDimensions(ctx.dimensions);
        }
        if (!postMessageHasDataRef.current) {
          const nextSource = ctx.source ?? 'none';
          sourceRef.current = nextSource;
          setSource(nextSource);
          setPlayerAppliedScale(hasPlayerAppliedLayoutScale());
        }

        setIsReady(true);
        flushReadyWaiters();
        return currentRuntimeSnapshot();
      });

    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('resize', handleResize);
      if (environment === 'container') {
        window.removeEventListener('storage', handleStorageAndResize);
      }
      if (environment === 'mub-rua') {
        window.removeEventListener('player:ready', handleLegacyReady);
        window.removeEventListener('player:command', handleLegacyCommand);
        if (typeof unsubscribeClosing === 'function') {
          unsubscribeClosing();
        }
      }
    };
  }, [currentRuntimeSnapshot, emitAction, environment, flushReadyWaiters]);

  const ensureReady = useCallback((): Promise<PlayerRuntimeContext> => {
    if (postMessageHasDataRef.current || fallbackSettledRef.current) {
      return Promise.resolve(currentRuntimeSnapshot());
    }
    return new Promise((resolve) => {
      readyWaitersRef.current.push(resolve);
    });
  }, [currentRuntimeSnapshot]);

  const getLocationInstructions = useCallback(
    () => locationInstructionsRef.current,
    [],
  );

  const subscribeAction = useCallback(
    (listener: (action: ParsedPlayerAppAction) => void) => {
      actionListenersRef.current.add(listener);
      return () => {
        actionListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const value = useMemo<PlayerContextValue>(
    () => ({
      environment,
      source,
      location,
      locationInstructions,
      dimensions,
      playerAppliedScale,
      sidebarPadding,
      bottomPadding,
      viewport,
      isReady,
      ensureReady,
      getLocationInstructions,
      subscribeAction,
    }),
    [
      bottomPadding,
      dimensions,
      ensureReady,
      environment,
      getLocationInstructions,
      isReady,
      location,
      locationInstructions,
      playerAppliedScale,
      sidebarPadding,
      source,
      subscribeAction,
      viewport,
    ],
  );

  return (
    <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>
  );
}

export function usePlayerContext(): PlayerContextValue {
  const context = useContext(PlayerContext);
  if (!context) {
    throw new Error(
      'usePlayerContext deve ser usado dentro de PlayerContextProvider',
    );
  }
  return context;
}
