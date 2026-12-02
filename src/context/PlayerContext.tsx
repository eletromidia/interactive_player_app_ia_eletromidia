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
  type ScreenEnvironment,
  detectScreenEnvironment,
} from '../screenEnvironment';
import {
  type LocationContext,
  type PlayerRuntimeContext,
  type PlayerRuntimeContextSource,
  type PlayerScreenDimensions,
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

const DEFAULT_READY_TIMEOUT_MS = 1500;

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

export function PlayerContextProvider({
  children,
  readyTimeoutMs = DEFAULT_READY_TIMEOUT_MS,
}: {
  children: ReactNode;
  readyTimeoutMs?: number;
}) {
  const [environment] = useState<ScreenEnvironment>(() =>
    detectScreenEnvironment(),
  );
  const [source, setSource] = useState<PlayerContextSource>('none');
  const [location, setLocation] = useState<LocationContext>({});
  const [locationInstructions, setLocationInstructions] = useState('');
  const [dimensions, setDimensions] = useState<PlayerScreenDimensions | null>(
    null,
  );
  const [playerAppliedScale, setPlayerAppliedScale] = useState(false);
  const [sidebarPadding, setSidebarPadding] = useState('0px');
  const [bottomPadding, setBottomPadding] = useState('0px');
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
  const readySettledRef = useRef(false);
  const xmlSettledRef = useRef(false);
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
    readySettledRef.current = true;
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

        const canResolve =
          environment === 'mub-rua' ||
          postMessageHasLocationRef.current ||
          xmlSettledRef.current;

        if (canResolve) {
          setIsReady(true);
          flushReadyWaiters();
        }
        return;
      }

      const parsedAction = parsePlayerAppActionMessage(event.data);
      if (parsedAction) {
        emitAction(parsedAction);
      }
    };

    const handleResize = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener('resize', handleResize);

    postReadyHandshake(environment);

    let readyTimer: ReturnType<typeof setTimeout> | undefined;

    if (environment === 'container') {
      void loadPlayerRuntimeContext('container')
        .catch(
          (): PlayerRuntimeContext => ({
            source: 'none',
            location: {},
            dimensions: null,
            locationInstructions: '',
          }),
        )
        .then((ctx) => {
          xmlSettledRef.current = true;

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
          }

          setIsReady(true);
          flushReadyWaiters();
        });
    } else if (readyTimeoutMs <= 0) {
      setIsReady(true);
      flushReadyWaiters();
    } else {
      readyTimer = setTimeout(() => {
        setIsReady(true);
        flushReadyWaiters();
      }, readyTimeoutMs);
    }

    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('resize', handleResize);
      if (readyTimer !== undefined) {
        clearTimeout(readyTimer);
      }
    };
  }, [
    currentRuntimeSnapshot,
    emitAction,
    environment,
    flushReadyWaiters,
    readyTimeoutMs,
  ]);

  const ensureReady = useCallback((): Promise<PlayerRuntimeContext> => {
    if (readySettledRef.current) {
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
