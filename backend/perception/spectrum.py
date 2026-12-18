"""Local spectral features. Keep scalar features, never the PCM for the whole movie."""
from __future__ import annotations
import subprocess
import tempfile

VERSION = 'fft-pts-1'
RATE, HOP, SIZE = 16000, 160, 640


def windows(path, ffmpeg, duration, progress):
    import numpy as np
    # async fills gaps from input PTS. Preserve leading silence and audio offsets.
    command = [ffmpeg, '-nostdin', '-v', 'error', '-i', path, '-map', '0:a:0', '-vn', '-ac', '1',
               '-af', 'aresample=16000:async=1:first_pts=0', '-ar', str(RATE)]
    if duration:
        command += ['-t', str(duration/1000)]
    command += ['-f', 'f32le', 'pipe:1']
    last = np.zeros(SIZE//2+1)
    window = np.hanning(SIZE)
    carry = np.zeros(SIZE-HOP, dtype='f')
    offset = 0
    with tempfile.TemporaryFile() as errors:
        proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors)
        try:
            while True:
                raw = proc.stdout.read(RATE*4)
                if not raw:
                    break
                buf = np.concatenate((carry, np.frombuffer(raw, dtype='<f4')))
                if len(buf) < SIZE:
                    break
                frames = np.lib.stride_tricks.sliding_window_view(buf, SIZE)[::HOP]
                carry = buf[len(frames)*HOP:].copy()
                spectrum = np.abs(np.fft.rfft(frames*window)) / SIZE
                diff = np.maximum(0, np.diff(spectrum, axis=0, prepend=last[None, :]))
                last = spectrum[-1].copy()
                yield np.column_stack((np.sqrt(np.mean(frames**2, axis=1)), diff.sum(axis=1),
                                       np.linalg.norm(spectrum[:, 1:9], axis=1),
                                       diff[:, 100:].sum(axis=1), (frames[:, 1:]*frames[:, :-1] < 0).mean(axis=1)))
                offset += len(frames)*10
                if progress:
                    progress(min(1, offset/max(1, duration)))
            if proc.wait() != 0:
                raise RuntimeError('音轨缺失或无法解码')
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            proc.stdout.close()


def spectral_audio(path, ffmpeg, duration, mode='auto', step=100, progress=None):
    import numpy as np
    blocks = list(windows(path, ffmpeg, duration, progress))
    if not blocks:
        raise RuntimeError('无音轨')
    rms, flux, bass, high, zcr = np.nan_to_num(np.concatenate(blocks)).T

    def relative(x, floor):
        return np.clip(x / max(floor, np.quantile(x, .985), x.max()*.12), 0, 1)

    energy = relative(rms, .004)
    low = relative(bass, .001)
    trans = relative(high, .005)
    rise = relative(np.maximum(0, np.diff(rms, prepend=0)), .001)
    positive = relative(flux, .006)
    score = (.56*positive + .30*rise + .14*trans) * np.clip((rms-.0005)/.004, 0, 1)
    # Gate relative to the local background, not just the loudest chorus.
    med = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(score, 30), 61), axis=1)
    onset = np.clip((score - med*1.2)*1.45, 0, 1)
    maxima = np.flatnonzero((onset > .17) & (onset >= np.r_[0, onset[:-1]]) & (onset > np.r_[onset[1:], 0]))
    peaks = []
    for n in maxima.tolist():
        if peaks and n-peaks[-1] < 10:
            if onset[n] > onset[peaks[-1]]:
                peaks[-1] = n
        else:
            peaks.append(n)
    # Autocorrelation on percussive peaks. Never extrapolate a beat into a rest.
    impulses = np.zeros(len(onset))
    impulses[peaks] = onset[peaks]
    pulse = np.convolve(impulses, [.4, .8, 1, .8, .4])
    norm = float(np.sum(pulse*pulse)) or 1
    confidence, period = max((float(np.sum(pulse[:-lag]*pulse[lag:]))/norm, lag) for lag in range(29, 101))
    confidence = min(1., confidence*min(1., len(peaks)/5)*1.2)
    beat = set()
    if confidence >= .36:
        for i in peaks:
            for sign in (-1, 1):
                j = i+sign*period
                if j>=0 and np.any(impulses[max(0, j-4):j+5]):
                    beat.add(i)
    events = [{'time':max(0, i*10-10), 'type':'beat' if i in beat else 'onset',
               'strength':round(float(onset[i]), 4)} for i in peaks]
    samples = []
    step = max(1, round(step/10))
    for a in range(0, len(rms), step):
        b = min(len(rms), a+step)
        i = a+int(onset[a:b].argmax())
        def peak(x):
            return round(float(x[a:b].max()), 5)
        samples.append({'time':a*10, 'end':b*10, 'valid':True,
            'audio':{'rms':peak(energy), 'spectral_flux':peak(positive), 'onset':peak(onset),
                     'beat_strength':max((float(onset[j]) for j in range(a,b) if j in beat), default=0),
                     'low_energy':peak(low), 'high_transient':peak(trans), 'tempo_confidence':confidence},
            'audio_event':{'transient_strength':peak(onset),
                           'clap_likelihood':float(onset[i]*min(1, trans[i]*.75+zcr[i])),
                           'impact_likelihood':float(onset[i]*(.3+.7*low[i])), 'rhythmic_repetition':confidence}})
    detected = 'music' if beat else 'event' if peaks else 'unknown'
    return {'available':True, 'mode':detected if mode=='auto' else mode, 'extractor_version':VERSION,
            'tempo':round(6000/period, 2) if beat else 0, 'tempo_confidence':confidence,
            'timestamp_source':'ffmpeg_pts', 'step_ms':step*10, 'samples':samples, 'events':events}

