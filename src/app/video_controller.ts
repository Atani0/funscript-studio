export const clampTime = (timeMs: number, durationMs: number) =>
  Math.max(0, Math.min(Math.max(0, durationMs), timeMs));

export const formatTime = (ms: number) => {
  const totalSeconds = Math.max(0, ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const millis = Math.floor(ms % 1000);
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
};
