// UniLecture Live mic capture: forwards mono microphone samples to the page
// for 16 kHz PCM streaming to Gemini Live. Served same-origin so the
// AudioWorklet module load passes the strict CSP (blob: worklets are blocked).
class PcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) {
      this.port.postMessage(channel.slice(0));
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCaptureProcessor);
