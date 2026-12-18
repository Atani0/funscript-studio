/** Consume firmware logs so its transmit buffer cannot fill and block its motion loop.
 * Bytes are deliberately discarded: firmware logs are NOT positional telemetry. */
export async function drainSerialInput(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    while (true) {
      const { done } = await reader.read();
      if (done) return;
    }
  } finally {
    reader.releaseLock();
  }
}
