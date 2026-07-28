// @vitest-environment jsdom
//
// The session hook is where the asynchronous edges live: permission, capture
// and the header rule are all awaited, and the panel can close during any of
// them. These drive those windows directly, because the failure they guard
// against — a microphone left open behind a closed panel — is invisible in the
// UI and would only ever show up on a device.

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CaptureCallbacks, CaptureHandle } from '../entrypoints/inputview/voice/audio';
import { startCapture } from '../entrypoints/inputview/voice/audio';
import { readCredentials } from '../entrypoints/inputview/voice/credentials';
import { micPermission, watchMicPermission } from '../entrypoints/inputview/voice/permission';
import { installHeaderRule, openTransport, type TransportCallbacks } from '../entrypoints/inputview/voice/transport';
import { useVoiceSession } from '../entrypoints/inputview/voice/use-voice-session';

vi.mock('../entrypoints/inputview/voice/audio', async original => ({
  ...(await original<object>()),
  startCapture: vi.fn(),
}));
vi.mock('../entrypoints/inputview/voice/credentials', () => ({ readCredentials: vi.fn() }));
vi.mock('../entrypoints/inputview/voice/permission', () => ({
  micPermission: vi.fn(),
  watchMicPermission: vi.fn(() => () => {}),
}));
vi.mock('../entrypoints/inputview/voice/transport', async original => ({
  ...(await original<object>()),
  installHeaderRule: vi.fn(),
  openTransport: vi.fn(),
  newSessionIds: () => ({ requestId: 'r', connectId: 'c' }),
}));

/** Runs an action inside act() and lets the hook's pending microtasks settle —
 *  every entry point here is fire-and-forget, so the assertions come after. */
async function settled(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

/** A promise plus the handle to settle it, so a test can hold the hook inside
 *  one specific await and act while it is there. */
function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { settle = resolve; });
  return { promise, settle };
}

const stop = vi.fn(() => Promise.resolve());
const sendAudio = vi.fn(() => Promise.resolve());
const closeTransport = vi.fn();

let captured: CaptureCallbacks;
let transportCallbacks: TransportCallbacks;

function setup(consent = true) {
  const onCommit = vi.fn();
  const onConsentGiven = vi.fn();
  const view = renderHook(({ agreed }: { agreed: boolean }) => useVoiceSession({
    onCommit,
    consent: agreed,
    onConsentGiven,
    uid: 'uid',
  }), { initialProps: { agreed: consent } });
  return { ...view, onCommit, onConsentGiven };
}

beforeEach(() => {
  vi.mocked(readCredentials).mockReturnValue({ apiKey: 'k', resourceId: 'r' });
  vi.mocked(micPermission).mockResolvedValue('granted');
  vi.mocked(watchMicPermission).mockReturnValue(() => {});
  vi.mocked(installHeaderRule).mockResolvedValue(undefined);
  vi.mocked(startCapture).mockImplementation((callbacks) => {
    captured = callbacks;
    return Promise.resolve({ stop } as CaptureHandle);
  });
  vi.mocked(openTransport).mockImplementation((options) => {
    transportCallbacks = options.callbacks;
    return { sendAudio, close: closeTransport };
  });
});

afterEach(() => vi.clearAllMocks());

describe('a session abandoned while it was still starting', () => {
  it('does not open a microphone behind a closed panel', async () => {
    // The panel closes while permission is still being read. close() can only
    // tear down handles that exist, and none do yet — so without a generation
    // check the continuation goes on to acquire a microphone that nothing will
    // ever stop, with no sign of it in the UI.
    const permission = deferred<'granted'>();
    vi.mocked(micPermission).mockReturnValue(permission.promise);

    const { result } = setup();
    act(() => { result.current.open(); });
    act(() => { result.current.close(); });

    await act(async () => {
      permission.settle('granted');
      await permission.promise;
    });

    expect(startCapture).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('releases a microphone that was already granted by the time it closed', async () => {
    // Here the await that outlives the panel is capture acquisition itself, so
    // a handle really does come back — and has to be handed straight back.
    const handle = deferred<CaptureHandle>();
    vi.mocked(startCapture).mockReturnValue(handle.promise);

    const { result } = setup();
    await settled(() => { result.current.open(); });
    act(() => { result.current.close(); });

    await act(async () => {
      handle.settle({ stop });
      await handle.promise;
    });

    expect(stop).toHaveBeenCalled();
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('ignores a stale capture ending after a new session began', async () => {
    const { result } = setup();
    await settled(() => { result.current.open(); });
    const stale = captured;

    act(() => { result.current.close(); });
    await settled(() => { result.current.open(); });

    // The abandoned capture stops long after its session was replaced; it must
    // not finalise or fail the one that took its place.
    act(() => { stale.onEnd('silence'); });
    expect(result.current.state.kind).toBe('listening');
  });
});

describe('the first generation check', () => {
  it('abandons an attempt whose header rule finished after the panel closed', async () => {
    // The rule is installed and the socket opened between two awaits; without a
    // check here the transport is created behind a closed panel and stays open.
    const rule = deferred<void>();
    vi.mocked(installHeaderRule).mockReturnValue(rule.promise);

    const { result } = setup();
    await settled(() => { result.current.open(); });
    act(() => { result.current.close(); });

    await act(async () => {
      rule.settle();
      await rule.promise;
    });

    expect(openTransport).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ kind: 'idle' });
  });

  it('stops the microphone it had already opened when the panel closed', async () => {
    const { result } = setup();
    await settled(() => { result.current.open(); });
    expect(result.current.state.kind).toBe('listening');

    act(() => { result.current.close(); });
    expect(stop).toHaveBeenCalled();
    expect(closeTransport).toHaveBeenCalled();
  });
});

describe('consent', () => {
  it('starts on the first press, without asking again', async () => {
    // onConsentGiven only schedules the App's state update, so the options ref
    // still reads consent: false. Starting without saying otherwise shows the
    // consent card a second time on a user's very first attempt.
    const { result, onConsentGiven } = setup(false);
    await settled(() => { result.current.open(); });
    expect(result.current.state).toEqual({ kind: 'blocked', reason: 'consent' });

    await settled(() => { result.current.consent(); });

    expect(onConsentGiven).toHaveBeenCalledOnce();
    expect(result.current.state.kind).toBe('listening');
  });
});

describe('stopping before the socket is up', () => {
  it('still tells the server to finalise once it connects', async () => {
    const rule = deferred<void>();
    vi.mocked(installHeaderRule).mockReturnValue(rule.promise);

    const { result } = setup();
    await settled(() => { result.current.open(); });

    // Capture is live but the transport is not: a stop here would otherwise
    // drop the final packet, the server would never emit its last sentence,
    // and the finalise timeout would discard the transcript.
    act(() => { captured.onEnd('caller'); });
    expect(sendAudio).not.toHaveBeenCalled();

    await act(async () => {
      rule.settle();
      await rule.promise;
    });
    act(() => { transportCallbacks.onReady(); });

    await waitFor(() => expect(sendAudio).toHaveBeenCalled());
    const [, last] = vi.mocked(sendAudio).mock.calls.at(-1) as unknown as [Int16Array, boolean];
    expect(last).toBe(true);
  });
});
