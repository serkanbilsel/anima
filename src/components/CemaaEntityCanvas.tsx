import React, { useEffect, useRef } from 'react';
import {
  AppState,
  Dimensions,
  GestureResponderEvent,
  PixelRatio,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { GLView, ExpoWebGLRenderingContext } from 'expo-gl';
import * as Haptics from 'expo-haptics';
import * as THREE from 'three';
import {
  CemaaSceneController,
  SceneUpdateProps,
} from '../three/cemaaSceneController';
import { loadArkitHead } from '../three/arkitHead';

interface CemaaEntityCanvasProps extends SceneUpdateProps {
  onEntityTouch?: () => void;
}

const IDLE_FRAME_MS = 33; // ~30fps when nothing is animating fast
const MAX_DPR = 1.5;

export const CemaaEntityCanvas: React.FC<CemaaEntityCanvasProps> = React.memo(
  ({ xp, emotion, isSpeaking, isThinking, isBorn, isListening, onEntityTouch }) => {
    const controllerRef = useRef<CemaaSceneController | null>(null);
    const rafRef = useRef<number | null>(null);
    const runningRef = useRef(true);
    const lastFrameRef = useRef(0);
    const webContainerRef = useRef<any>(null);
    const latestPropsRef = useRef<SceneUpdateProps>({
      xp, emotion, isSpeaking, isThinking, isBorn, isListening,
    });

    useEffect(() => {
      latestPropsRef.current = { xp, emotion, isSpeaking, isThinking, isBorn, isListening };
      controllerRef.current?.updateState(latestPropsRef.current);
    }, [xp, emotion, isSpeaking, isThinking, isBorn, isListening]);

    // Shared, throttled render loop. Pauses completely while the app is in background.
    const startLoop = (draw: () => void) => {
      const tick = () => {
        rafRef.current = requestAnimationFrame(tick);
        if (!runningRef.current) return;
        const controller = controllerRef.current;
        if (!controller) return;
        const now = Date.now();
        if (!controller.needsFullRate() && now - lastFrameRef.current < IDLE_FRAME_MS) return;
        lastFrameRef.current = now;
        controller.renderFrame();
        draw();
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    useEffect(() => {
      const sub = AppState.addEventListener('change', (s) => {
        runningRef.current = s === 'active';
      });
      return () => {
        sub.remove();
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        controllerRef.current?.dispose();
        controllerRef.current = null;
      };
    }, []);

    // Web
    useEffect(() => {
      if (Platform.OS !== 'web') return;
      const node = webContainerRef.current as unknown as HTMLElement | null;
      if (!node || typeof document === 'undefined') return;

      const canvas = document.createElement('canvas');
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      node.innerHTML = '';
      node.appendChild(canvas);

      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
      renderer.setPixelRatio(dpr);
      const controller = new CemaaSceneController(
        renderer,
        node.clientWidth || window.innerWidth,
        node.clientHeight || window.innerHeight
      );
      controller.setPixelRatio(dpr);
      controller.updateState(latestPropsRef.current);
      controllerRef.current = controller;
      loadArkitHead().then((h) => {
        if (h && controllerRef.current === controller) controller.attachArkitHead(h);
      });

      const onResize = () =>
        controller.resize(node.clientWidth || window.innerWidth, node.clientHeight || window.innerHeight);
      window.addEventListener('resize', onResize);
      startLoop(() => {});
      return () => window.removeEventListener('resize', onResize);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Native (expo-gl)
    const handleNativeContextCreate = async (gl: ExpoWebGLRenderingContext) => {
      const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
      const canvasShim: any = {
        width, height, style: {},
        addEventListener: () => {}, removeEventListener: () => {},
        clientHeight: height, clientWidth: width,
      };
      const renderer = new THREE.WebGLRenderer({
        canvas: canvasShim,
        context: gl as unknown as WebGLRenderingContext,
        antialias: false,
      });
      const controller = new CemaaSceneController(renderer, width, height);
      controller.setPixelRatio(Math.min(PixelRatio.get(), MAX_DPR));
      controller.updateState(latestPropsRef.current);
      controllerRef.current = controller;
      loadArkitHead().then((h) => {
        if (h && controllerRef.current === controller) controller.attachArkitHead(h);
      });
      startLoop(() => gl.endFrameEXP());
    };

    const handleTouch = (e: GestureResponderEvent, first: boolean) => {
      const { width, height } = Dimensions.get('window');
      const { pageX, pageY } = e.nativeEvent;
      controllerRef.current?.triggerTouch(
        (pageX / Math.max(width, 1) - 0.5) * 2,
        (pageY / Math.max(height, 1) - 0.5) * 2
      );
      if (first) {
        if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onEntityTouch?.();
      }
    };

    return (
      <View
        style={styles.fullscreen}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => handleTouch(e, true)}
        onResponderMove={(e) => handleTouch(e, false)}
      >
        {Platform.OS === 'web' ? (
          <View ref={webContainerRef} style={styles.fullscreen} />
        ) : (
          <GLView style={styles.fullscreen} onContextCreate={handleNativeContextCreate} />
        )}
      </View>
    );
  }
);
CemaaEntityCanvas.displayName = 'CemaaEntityCanvas';

const styles = StyleSheet.create({
  fullscreen: {
    position: 'absolute',
    top: 0, right: 0, bottom: 0, left: 0,
    backgroundColor: '#F3F5FA',
  },
});
