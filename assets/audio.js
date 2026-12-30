/* ---- Shared soft-audio helper: one context, a volume ceiling, a limiter, and a mute switch ---- */
window.AhaanAudio = (function () {
  let ctx = null, master = null, volume = 0.5, muted = false, rotor = null, analyser = null, weather = null;
  const CEILING = 0.3;                                   // loudest the master can ever be
  const level = () => (muted ? 0 : volume * CEILING);
  function ensure() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = level();
    const lim = ctx.createDynamicsCompressor();          // safety net against stacked notes
    lim.threshold.value = -24; lim.knee.value = 12; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.25;
    analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
    master.connect(analyser); analyser.connect(lim); lim.connect(ctx.destination);
    return true;
  }
  function apply() { if (master) master.gain.setTargetAtTime(level(), ctx.currentTime, 0.03); }
  function stopRotor() {
    if (!rotor || !ctx) return;
    const sound = rotor;
    rotor = null;
    const end = ctx.currentTime + 0.14;
    sound.gain.gain.cancelScheduledValues(ctx.currentTime);
    sound.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.04);
    sound.oscillators.forEach(function (osc) { try { osc.stop(end); } catch (e) {} });
  }
  return {
    // A bell with its own timbre. partials: [ratio, gain, decayFactor]. Always soft: capped peak, slow fade-in, fade-out.
    strike(freq, o) {
      o = o || {};
      if (muted || volume === 0 || !ensure()) return;
      const t = ctx.currentTime + (o.when || 0);
      const decay = Math.min(o.decay || 2.2, 4), peak = Math.min(o.peak || 0.1, 0.12), attack = Math.max(o.attack || 0.06, 0.05);
      (o.partials || [[1, 1, 1], [2.76, 0.3, 0.6]]).forEach(function (p) {
        const osc = ctx.createOscillator(), g = ctx.createGain(), end = t + decay * (p[2] || 1);
        osc.type = "sine"; osc.frequency.value = freq * p[0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(peak * p[1], t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(g); g.connect(master); osc.start(t); osc.stop(end + 0.1);
      });
    },
    setVolume(v) { volume = Math.max(0, Math.min(1, v)); apply(); },
    setMuted(m) { muted = !!m; apply(); },
    // A soft bell: gentle fade-in, long fade-out, never clicks. Peak per partial stays small.
    bell(freq, when, peak) {
      if (muted || volume === 0 || !ensure()) return;
      const t = ctx.currentTime + (when || 0);
      [[1, 1], [2.76, 0.3]].forEach(function (p) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine"; o.frequency.value = freq * p[0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime((peak || 0.1) * p[1], t + 0.07);   // 70 ms fade-in
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);             // ~2 s fade-out
        o.connect(g); g.connect(master); o.start(t); o.stop(t + 2.3);
      });
    },
    startRotor() {
      if (rotor || muted || volume === 0 || !ensure()) return;
      const gain = ctx.createGain(), pulse = ctx.createOscillator(), pulseGain = ctx.createGain();
      gain.gain.value = 0.009;
      gain.connect(master);
      pulse.type = "sine"; pulse.frequency.value = 6.4;
      pulseGain.gain.value = 0.006;
      pulse.connect(pulseGain); pulseGain.connect(gain.gain);
      pulse.start();
      const oscillators = [pulse];
      [92, 98].forEach(function (freq) {
        const osc = ctx.createOscillator();
        osc.type = "sine"; osc.frequency.value = freq;
        osc.connect(gain); osc.start();
        oscillators.push(osc);
      });
      rotor = { gain: gain, oscillators: oscillators };
    },
    stopRotor: stopRotor,
    // Create/resume the context from a user gesture (browser autoplay rule).
    unlock() { const ok = ensure(); return ok && ctx ? ctx.state : "none"; },
    // Weather soundscape: one looping noise buffer through two gentle
    // filtered branches - rain patter (band) and wind (low rumble with a
    // slow swell). Levels are set by the park; everything stays soft.
    startWeather() {
      if (weather || muted || volume === 0 || !ensure()) return;
      const len = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const source = ctx.createBufferSource();
      source.buffer = buffer; source.loop = true;
      const rainFilter = ctx.createBiquadFilter(); rainFilter.type = "bandpass"; rainFilter.frequency.value = 1500; rainFilter.Q.value = 0.45;
      const rainGain = ctx.createGain(); rainGain.gain.value = 0;
      source.connect(rainFilter); rainFilter.connect(rainGain); rainGain.connect(master);
      const windFilter = ctx.createBiquadFilter(); windFilter.type = "lowpass"; windFilter.frequency.value = 300; windFilter.Q.value = 0.8;
      const windGain = ctx.createGain(); windGain.gain.value = 0;
      source.connect(windFilter); windFilter.connect(windGain); windGain.connect(master);
      const lfo = ctx.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 0.07;
      const lfoGain = ctx.createGain(); lfoGain.gain.value = 90;
      lfo.connect(lfoGain); lfoGain.connect(windFilter.frequency); lfo.start();
      source.start();
      weather = { source, rainGain, windGain, lfo };
    },
    setWeatherLevels(rain, wind) {
      if (!weather || !ctx) return;
      const t = ctx.currentTime;
      weather.rainGain.gain.setTargetAtTime(Math.max(0, Math.min(1, rain)) * 0.5, t, 0.45);
      weather.windGain.gain.setTargetAtTime(Math.max(0, Math.min(1, wind)) * 0.34, t, 0.6);
    },
    stopWeather() {
      if (!weather || !ctx) return;
      const w = weather; weather = null;
      const t = ctx.currentTime;
      w.rainGain.gain.setTargetAtTime(0.0001, t, 0.1);
      w.windGain.gain.setTargetAtTime(0.0001, t, 0.1);
      setTimeout(() => { try { w.source.stop(); } catch (e) {} try { w.lfo.stop(); } catch (e) {} }, 700);
    },
    // Verification without ears: context state + live RMS on the master bus.
    audioDebug() {
      if (!ctx || !analyser) return { state: "none", rms: 0, weather: false };
      const arr = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(arr);
      let sum = 0;
      for (let i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
      return { state: ctx.state, rms: Math.sqrt(sum / arr.length), weather: !!weather };
    }
  };
})();
