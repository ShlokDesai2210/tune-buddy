const INSTRUMENTS = {
  guitar: {
    standard: [
      { label: "E", octave: 2, number: 6, frequency: 82.41 },
      { label: "A", octave: 2, number: 5, frequency: 110 },
      { label: "D", octave: 3, number: 4, frequency: 146.83 },
      { label: "G", octave: 3, number: 3, frequency: 196 },
      { label: "B", octave: 3, number: 2, frequency: 246.94 },
      { label: "E", octave: 4, number: 1, frequency: 329.63 }
    ],
    "drop-d": [
      { label: "D", octave: 2, number: 6, frequency: 73.42 },
      { label: "A", octave: 2, number: 5, frequency: 110 },
      { label: "D", octave: 3, number: 4, frequency: 146.83 },
      { label: "G", octave: 3, number: 3, frequency: 196 },
      { label: "B", octave: 3, number: 2, frequency: 246.94 },
      { label: "E", octave: 4, number: 1, frequency: 329.63 }
    ]
  },
  ukulele: {
    standard: [
      { label: "G", octave: 4, number: 4, frequency: 392 },
      { label: "C", octave: 4, number: 3, frequency: 261.63 },
      { label: "E", octave: 4, number: 2, frequency: 329.63 },
      { label: "A", octave: 4, number: 1, frequency: 440 }
    ]
  }
};

const elements = {
  instrumentButtons: [...document.querySelectorAll(".instrument-button")],
  tuningSelect: document.querySelector("#tuning-select"),
  autoToggle: document.querySelector("#auto-toggle"),
  stringButtons: document.querySelector("#string-buttons"),
  stringOrder: document.querySelector("#string-order"),
  stringReference: document.querySelector("#string-reference"),
  neckArt: document.querySelector(".neck-art"),
  neckStrings: document.querySelector("#neck-strings"),
  neckTuners: document.querySelector("#neck-tuners"),
  status: document.querySelector("#status-text"),
  pitchState: document.querySelector("#pitch-state"),
  card: document.querySelector(".tuner-card"),
  note: document.querySelector("#note-name"),
  octave: document.querySelector("#note-octave"),
  frequency: document.querySelector("#frequency"),
  cents: document.querySelector("#cents-value"),
  meter: document.querySelector("#meter-track"),
  trace: document.querySelector("#pitch-trace"),
  traceCurrent: document.querySelector("#pitch-trace-current"),
  start: document.querySelector("#start-button"),
  micHint: document.querySelector("#mic-hint"),
  error: document.querySelector("#error-message")
};

let instrument = "guitar";
let selectedString = -1;
let displayedStringIndex = -1;
let audioContext;
let analyser;
let microphone;
let audioStream;
let sampleBuffer;
let animationFrame;
let smoothedCents = 0;
let previousNote = null;
let lastPitchUpdate = 0;
let tunedState = false;
let settlingFrames = 0;
let inTuneFrames = 0;
let inTuneCuePlayed = false;
let skipPitchUntil = 0;
let pluckFrequency = null;
let pluckRmsHistory = [];
let pluckPitchHistory = [];
let pluckValidated = false;
const pitchHistory = [];
const pitchCentsHistory = [];
const TRACE_HISTORY_LENGTH = 110;
const PITCH_MEDIAN_WINDOW_SIZE = 3;
const MAX_STRING_DEVIATION_CENTS = 700;
let traceIsPaused = false;

function getTuning() {
  return INSTRUMENTS[instrument][elements.tuningSelect.value];
}

function renderStrings() {
  const tuning = getTuning();
  if (selectedString >= tuning.length) selectedString = tuning.length - 1;
  const stringButtons = tuning.map((string, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `string-button${index === selectedString ? " is-selected" : ""}`;
    button.setAttribute("aria-label", `String ${string.number}, ${string.label}${string.octave}`);
    button.setAttribute("aria-pressed", String(index === selectedString));
    button.style.setProperty("--string-x", `${getStringX(222, index, tuning.length) / 420 * 100}%`);
    button.textContent = string.label;
    const number = document.createElement("span");
    number.className = "string-number";
    number.textContent = string.number;
    button.append(number);
    button.addEventListener("click", () => selectString(index));
    return button;
  });
  elements.stringButtons.replaceChildren(...stringButtons);
  elements.autoToggle.setAttribute("aria-pressed", String(selectedString === -1));
  elements.stringOrder.textContent = instrument === "ukulele" ? "UKULELE · OPEN STRINGS" : "GUITAR · OPEN STRINGS";
  elements.stringReference.textContent = `${elements.tuningSelect.value === "drop-d" ? "DROP D" : "STANDARD"} · ${tuning.map(string => string.label).join(" ")}`;
  elements.neckArt.setAttribute("aria-label", `${instrument === "ukulele" ? "Ukulele" : "Guitar"} neck with selectable open strings`);

  const svgNamespace = "http://www.w3.org/2000/svg";
  const strings = tuning.map((string, index) => {
    const fraction = tuning.length === 1 ? 0.5 : index / (tuning.length - 1);
    const line = document.createElementNS(svgNamespace, "line");
    line.setAttribute("x1", getStringX(9, index, tuning.length).toFixed(1));
    line.setAttribute("y1", "9");
    line.setAttribute("x2", getStringX(296, index, tuning.length).toFixed(1));
    line.setAttribute("y2", "296");
    line.setAttribute("aria-hidden", "true");
    line.dataset.string = string.label;
    line.classList.toggle("is-active", index === displayedStringIndex);
    line.style.opacity = String(0.82 + Math.min(fraction, 1 - fraction) * 0.2);
    return line;
  });
  elements.neckStrings.replaceChildren(...strings);
  setActiveStringDisplay(displayedStringIndex);

  const pegCount = tuning.length;
  const pegs = Array.from({ length: pegCount }, (_, index) => {
    const group = document.createElementNS(svgNamespace, "g");
    const side = index % 2 === 0 ? -1 : 1;
    const x = side < 0 ? 122 : 298;
    const y = 18 + Math.floor(index / 2) * (instrument === "ukulele" ? 34 : 27);
    const body = document.createElementNS(svgNamespace, "circle");
    body.setAttribute("class", "tuner-body");
    body.setAttribute("cx", String(x));
    body.setAttribute("cy", String(y));
    body.setAttribute("r", "8");
    const center = document.createElementNS(svgNamespace, "circle");
    center.setAttribute("class", "tuner-center");
    center.setAttribute("cx", String(x));
    center.setAttribute("cy", String(y));
    center.setAttribute("r", "3.2");
    group.append(body, center);
    return group;
  });
  elements.neckTuners.replaceChildren(...pegs);
}

function setActiveStringDisplay(index) {
  displayedStringIndex = index;
  [...elements.neckStrings.children].forEach((line, lineIndex) => {
    line.classList.toggle("is-active", lineIndex === index);
  });
  [...elements.stringButtons.children].forEach((button, buttonIndex) => {
    button.classList.toggle("is-sounding", selectedString < 0 && buttonIndex === index);
  });
}

function getStringX(y, index, count) {
  const fraction = count === 1 ? 0.5 : index / (count - 1);
  if (y <= 60) {
    const progress = y / 60;
    return 150 + progress * 5 + fraction * (120 - progress * 10);
  }
  const progress = (y - 60) / 240;
  return 155 - progress * 53 + fraction * (110 + progress * 106);
}

function selectString(index) {
  selectedString = index;
  smoothedCents = 0;
  previousNote = null;
  pitchCentsHistory.length = 0;
  lastPitchUpdate = 0;
  tunedState = false;
  inTuneFrames = 0;
  inTuneCuePlayed = false;
  resetInstrumentValidation();
  displayedStringIndex = index;
  setTuningColor(null);
  renderStrings();
  if (!audioContext) {
    const string = selectedString < 0 ? null : getTuning()[selectedString];
    elements.note.textContent = string ? string.label : "—";
    elements.octave.textContent = string ? string.octave : "";
    elements.frequency.textContent = string
      ? `${string.frequency.toFixed(1)} Hz target`
      : "Auto · play an open string";
    elements.status.textContent = string ? "STRING SELECTED" : "AUTO STRING DETECTION";
    elements.pitchState.classList.remove("is-active", "is-in-tune");
    elements.card.classList.remove("is-in-tune");
    elements.meter.style.setProperty("--needle-position", "50%");
    elements.meter.setAttribute("aria-label", string ? `${string.label}${string.octave} target string` : "Automatic open-string detection");
    elements.cents.textContent = "0 cents";
  }
}

function resetTuningSelection() {
  elements.tuningSelect.value = "standard";
  selectedString = -1;
  renderStrings();
  selectString(-1);
}

elements.instrumentButtons.forEach(button => {
  button.addEventListener("click", () => {
    instrument = button.dataset.instrument;
    elements.instrumentButtons.forEach(option => {
      const selected = option === button;
      option.classList.toggle("is-selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
    const isGuitar = instrument === "guitar";
    elements.tuningSelect.replaceChildren(
      new Option("Standard tuning", "standard"),
      ...(isGuitar ? [new Option("Drop D", "drop-d")] : [])
    );
    resetTuningSelection();
    if (audioContext) elements.status.textContent = "PLAY A STRING";
  });
});

elements.tuningSelect.addEventListener("change", () => {
  selectedString = -1;
  renderStrings();
  selectString(-1);
});

elements.autoToggle.addEventListener("click", () => {
  selectString(selectedString === -1 ? 0 : -1);
});

function getPitchReference(frequency) {
  const tuning = getTuning();
  if (selectedString >= 0) return tuning[selectedString];
  return tuning.reduce((closest, string) => {
    const distance = Math.abs(Math.log2(frequency / string.frequency));
    const closestDistance = Math.abs(Math.log2(frequency / closest.frequency));
    return distance < closestDistance ? string : closest;
  });
}

function renderPitchHistory() {
  const top = 6;
  const bottom = 114;
  const step = pitchHistory.length > 1
    ? (bottom - top) / (pitchHistory.length - 1)
    : 0;
  const segments = [];
  let segment = "";
  let currentPoint = null;

  pitchHistory.forEach((cents, index) => {
    if (cents === null) {
      if (segment) segments.push(segment);
      segment = "";
      return;
    }

    const x = 150 + Math.max(-50, Math.min(50, cents)) * 0.5;
    const y = pitchHistory.length === 1 ? bottom : top + index * step;
    segment += `${segment ? " L" : "M"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    if (index === pitchHistory.length - 1) currentPoint = { x, y };
  });
  if (segment) segments.push(segment);

  elements.trace.setAttribute("d", segments.join(" "));
  if (currentPoint) {
    elements.traceCurrent.setAttribute("transform", `translate(${currentPoint.x.toFixed(1)} ${currentPoint.y.toFixed(1)})`);
    elements.traceCurrent.hidden = false;
  } else {
    elements.traceCurrent.hidden = true;
  }
}

function recordPitchHistory(cents) {
  pitchHistory.push(cents);
  if (pitchHistory.length > TRACE_HISTORY_LENGTH) pitchHistory.shift();
  renderPitchHistory();
}

function getHarmonicSupport(signal, sampleRate, frequency, windowSum) {
  let support = 0;
  for (let harmonic = 1; harmonic <= 8; harmonic++) {
    const harmonicFrequency = frequency * harmonic;
    if (harmonicFrequency >= sampleRate / 2) break;

    const coefficient = 2 * Math.cos(2 * Math.PI * harmonicFrequency / sampleRate);
    let previous = 0;
    let current = 0;
    for (let i = 0; i < signal.length; i++) {
      const next = signal[i] + coefficient * current - previous;
      previous = current;
      current = next;
    }

    const power = current * current + previous * previous - coefficient * current * previous;
    support += 2 * Math.sqrt(Math.max(0, power)) / windowSum / Math.sqrt(harmonic);
  }
  return support;
}

function detectPitch(buffer, sampleRate) {
  const downsampleFactor = 4;
  const signal = new Float32Array(Math.floor(buffer.length / downsampleFactor));
  let mean = 0;
  for (let i = 0; i < signal.length; i++) {
    const offset = i * downsampleFactor;
    signal[i] = (buffer[offset] + buffer[offset + 1] + buffer[offset + 2] + buffer[offset + 3]) / downsampleFactor;
    mean += signal[i];
  }
  mean /= signal.length;

  let rms = 0;
  for (let i = 0; i < signal.length; i++) {
    signal[i] -= mean;
    rms += signal[i] * signal[i];
  }
  rms = Math.sqrt(rms / signal.length);
  if (rms < 0.0008) return null;

  const reducedSampleRate = sampleRate / downsampleFactor;
  const windowedSignal = new Float32Array(signal.length);
  let windowSum = 0;
  for (let i = 0; i < signal.length; i++) {
    const window = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (signal.length - 1));
    windowedSignal[i] = signal[i] * window;
    windowSum += window;
  }
  const minLag = Math.max(2, Math.floor(reducedSampleRate / 1100));
  const maxLag = Math.min(Math.floor(reducedSampleRate / 55), Math.floor(signal.length / 2));
  if (maxLag <= minLag) return null;

  const normalizedDifferences = new Float32Array(maxLag + 1);
  const comparisonLength = signal.length - maxLag;
  let cumulativeDifference = 0;
  const tuning = getTuning();
  for (let lag = 1; lag <= maxLag; lag++) {
    let difference = 0;
    for (let i = 0; i < comparisonLength; i++) {
      const delta = signal[i] - signal[i + lag];
      difference += delta * delta;
    }
    cumulativeDifference += difference;
    normalizedDifferences[lag] = cumulativeDifference === 0 ? 1 : difference * lag / cumulativeDifference;
  }

  let bestCandidate = null;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const confidence = normalizedDifferences[lag];
    if (confidence > 0.2 || confidence > normalizedDifferences[lag - 1] || confidence > normalizedDifferences[lag + 1]) continue;

    const before = normalizedDifferences[lag - 1];
    const after = normalizedDifferences[lag + 1];
    const denominator = 2 * (2 * confidence - before - after);
    const adjustment = denominator ? (after - before) / denominator : 0;
    const period = lag + Math.max(-1, Math.min(1, adjustment));
    const frequency = reducedSampleRate / period;
    const reference = selectedString < 0 ? getPitchReference(frequency) : tuning[selectedString];
    const centsFromString = Math.abs(1200 * Math.log2(frequency / reference.frequency));
    if (centsFromString > MAX_STRING_DEVIATION_CENTS) {
      continue;
    }
    const support = getHarmonicSupport(windowedSignal, reducedSampleRate, frequency, windowSum) / rms;
    const score = support - confidence * 0.25 - centsFromString * 0.0005;
    if (!bestCandidate || score > bestCandidate.score) bestCandidate = { frequency, score };
  }
  return bestCandidate ? { frequency: bestCandidate.frequency, rms } : null;
}

function resetInstrumentValidation() {
  pluckFrequency = null;
  pluckRmsHistory = [];
  pluckPitchHistory = [];
  pluckValidated = false;
}

// A decaying, stable pitch envelope reduces voice pickup but cannot identify sources perfectly.
function isInstrumentLike(frequency, rms) {
  if (pluckFrequency === null || Math.abs(1200 * Math.log2(frequency / pluckFrequency)) > 120) {
    resetInstrumentValidation();
    pluckFrequency = frequency;
  }

  const now = performance.now();
  pluckRmsHistory.push({ time: now, rms });
  pluckPitchHistory.push({ time: now, cents: 1200 * Math.log2(frequency / pluckFrequency) });
  pluckRmsHistory = pluckRmsHistory.filter(sample => now - sample.time <= 240);
  pluckPitchHistory = pluckPitchHistory.filter(sample => now - sample.time <= 240);
  if (pluckRmsHistory.length < 6 || now - pluckRmsHistory[0].time < 80) return false;

  const midpoint = Math.floor(pluckRmsHistory.length / 2);
  const earlyRms = pluckRmsHistory.slice(0, midpoint).reduce((total, sample) => total + sample.rms, 0) / midpoint;
  const lateSamples = pluckRmsHistory.slice(midpoint);
  const lateRms = lateSamples.reduce((total, sample) => total + sample.rms, 0) / lateSamples.length;
  const pitchValues = pluckPitchHistory.map(sample => sample.cents);
  const pitchSpread = Math.max(...pitchValues) - Math.min(...pitchValues);
  if (pitchSpread > 35) {
    pluckValidated = false;
    return false;
  }
  if (earlyRms >= lateRms * 1.03) pluckValidated = true;
  return pluckValidated;
}

function playInTuneCue() {
  if (!audioContext || audioContext.state !== "running") return;
  const startAt = audioContext.currentTime;
  const gain = audioContext.createGain();
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(0.035, startAt + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.13);
  gain.connect(audioContext.destination);
  [1046.5, 1396.9].forEach((frequency, index, notes) => {
    const oscillator = audioContext.createOscillator();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    oscillator.connect(gain);
    oscillator.onended = () => {
      oscillator.disconnect();
      if (index === notes.length - 1) gain.disconnect();
    };
    oscillator.start(startAt + index * 0.055);
    oscillator.stop(startAt + index * 0.065);
  });
  skipPitchUntil = startAt + 0.17;
}

function updateReadout(frequency) {
  const note = getPitchReference(frequency);
  const cents = 1200 * Math.log2(frequency / note.frequency);
  const noteKey = `${note.label}${note.octave}`;
  const now = performance.now();
  if (noteKey !== previousNote) {
    smoothedCents = cents;
    pitchCentsHistory.length = 0;
    inTuneFrames = 0;
    inTuneCuePlayed = false;
    tunedState = false;
  } else {
    pitchCentsHistory.push(cents);
    if (pitchCentsHistory.length > PITCH_MEDIAN_WINDOW_SIZE) pitchCentsHistory.shift();
    const centsSamples = [...pitchCentsHistory];
    const medianCents = centsSamples.sort((left, right) => left - right)[Math.floor(centsSamples.length / 2)];
    const elapsed = lastPitchUpdate ? Math.min(0.1, (now - lastPitchUpdate) / 1000) : 1 / 60;
    const smoothing = 1 - Math.exp(-elapsed / 0.035);
    smoothedCents += (medianCents - smoothedCents) * smoothing;
  }
  if (!pitchCentsHistory.length) pitchCentsHistory.push(cents);
  previousNote = noteKey;
  lastPitchUpdate = now;
  setActiveStringDisplay(getTuning().indexOf(note));
  setTuningColor(smoothedCents);
  const absoluteCents = Math.abs(smoothedCents);
  tunedState = tunedState ? absoluteCents <= 8 : absoluteCents <= 4;
  const isInTune = tunedState;
  const roundedCents = Math.round(smoothedCents);
  const centsLabel = roundedCents === 0
    ? "0 cents"
    : `${roundedCents < 0 ? "−" : "+"}${Math.abs(roundedCents)} cents`;
  const position = Math.max(2, Math.min(98, 50 + smoothedCents));
  elements.note.textContent = note.label;
  elements.octave.textContent = note.octave;
  elements.frequency.textContent = `${frequency.toFixed(1)} Hz`;
  elements.cents.textContent = centsLabel;
  elements.meter.style.setProperty("--needle-position", `${position}%`);
  elements.meter.setAttribute("aria-label", `${note.label}${note.octave}, ${roundedCents === 0 ? "in tune" : `${roundedCents > 0 ? "plus" : "minus"} ${Math.abs(roundedCents)} cents`}`);
  recordPitchHistory(smoothedCents);
  traceIsPaused = false;
  elements.pitchState.classList.toggle("is-in-tune", isInTune);
  elements.card.classList.toggle("is-in-tune", isInTune);
  elements.pitchState.classList.add("is-active");
  elements.status.textContent = isInTune ? "IN TUNE" : smoothedCents < 0 ? "A LITTLE FLAT" : "A LITTLE SHARP";
  if (isInTune) {
    inTuneFrames++;
    if (inTuneFrames >= 4 && !inTuneCuePlayed) {
      playInTuneCue();
      inTuneCuePlayed = true;
    }
  } else if (Math.abs(smoothedCents) > 8) {
    inTuneFrames = 0;
    inTuneCuePlayed = false;
  }
}

function getTuningColor(cents) {
  const distance = Math.min(50, Math.abs(cents));
  const stops = [
    { distance: 5, color: [99, 214, 143] },
    { distance: 25, color: [244, 201, 93] },
    { distance: 50, color: [239, 91, 94] }
  ];
  const lower = distance <= stops[1].distance ? stops[0] : stops[1];
  const upper = distance <= stops[1].distance ? stops[1] : stops[2];
  const amount = Math.max(0, Math.min(1, (distance - lower.distance) / (upper.distance - lower.distance)));
  const rgb = lower.color.map((channel, index) => Math.round(channel + (upper.color[index] - channel) * amount));
  return `rgb(${rgb.join(", ")})`;
}

function setTuningColor(cents) {
  elements.card.style.setProperty("--tuning-color", Number.isFinite(cents) ? getTuningColor(cents) : "var(--accent)");
}

function listen() {
  if (!analyser || !sampleBuffer) return;
  if (audioContext.currentTime < skipPitchUntil) {
    animationFrame = requestAnimationFrame(listen);
    return;
  }
  analyser.getFloatTimeDomainData(sampleBuffer);
  const pitch = detectPitch(sampleBuffer, audioContext.sampleRate);
  const pitchIsPresent = pitch && pitch.frequency >= 55 && pitch.frequency <= 1100;
  if (pitchIsPresent && isInstrumentLike(pitch.frequency, pitch.rms)) {
    settlingFrames = 0;
    updateReadout(pitch.frequency);
  } else {
    settlingFrames++;
    if (settlingFrames > 8) {
      elements.status.textContent = pitchIsPresent ? "PLUCK A STRING" : "PLAY A STRING";
      elements.pitchState.classList.remove("is-in-tune");
      elements.card.classList.remove("is-in-tune");
      elements.cents.textContent = "0 cents";
      elements.frequency.textContent = "Listening for a note…";
      elements.note.textContent = "—";
      elements.octave.textContent = "";
      elements.meter.style.setProperty("--needle-position", "50%");
      elements.meter.setAttribute("aria-label", "No pitch detected");
      setTuningColor(null);
      setActiveStringDisplay(selectedString);
      if (!traceIsPaused) {
        recordPitchHistory(null);
        traceIsPaused = true;
      }
      inTuneFrames = 0;
      inTuneCuePlayed = false;
      tunedState = false;
      smoothedCents = 0;
      previousNote = null;
      pitchCentsHistory.length = 0;
      lastPitchUpdate = 0;
      if (!pitchIsPresent) resetInstrumentValidation();
    }
  }
  animationFrame = requestAnimationFrame(listen);
}

function showError(message) {
  elements.error.textContent = message;
  elements.error.hidden = false;
  elements.status.textContent = "MICROPHONE UNAVAILABLE";
  setTuningColor(null);
  elements.pitchState.classList.remove("is-active", "is-in-tune");
  elements.card.classList.remove("is-in-tune");
}

async function startTuning() {
  elements.error.hidden = true;
  setTuningColor(null);
  setActiveStringDisplay(selectedString);
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showError("Microphone access needs a secure connection. Open Tune Buddy on localhost or HTTPS and try again.");
    return;
  }

  elements.start.disabled = true;
  elements.start.querySelector("span").textContent = "Connecting…";
  try {
    audioStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("This browser does not support live audio tuning.");
    audioContext = new AudioContextClass({ latencyHint: "interactive" });
    await audioContext.resume();
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0;
    microphone = audioContext.createMediaStreamSource(audioStream);
    microphone.connect(analyser);
    const silentOutput = audioContext.createGain();
    silentOutput.gain.value = 0;
    analyser.connect(silentOutput);
    silentOutput.connect(audioContext.destination);
    sampleBuffer = new Float32Array(analyser.fftSize);
    elements.start.classList.add("is-listening");
    elements.start.querySelector("span").textContent = "Stop tuning";
    elements.start.querySelector("svg").innerHTML = '<path d="M6 6h8v8H6z" fill="currentColor"/>';
    elements.micHint.textContent = "Live mic · play one string at a time";
    elements.status.textContent = "PLAY A STRING";
    elements.pitchState.classList.add("is-active");
    elements.frequency.textContent = "Listening for a note…";
    elements.note.textContent = "—";
    elements.octave.textContent = "";
    elements.cents.textContent = "0 cents";
    elements.meter.style.setProperty("--needle-position", "50%");
    elements.meter.setAttribute("aria-label", "Automatic open-string detection");
    pitchHistory.length = 0;
    traceIsPaused = false;
    renderPitchHistory();
    previousNote = null;
    smoothedCents = 0;
    pitchCentsHistory.length = 0;
    lastPitchUpdate = 0;
    tunedState = false;
    resetInstrumentValidation();
    settlingFrames = 0;
    inTuneFrames = 0;
    inTuneCuePlayed = false;
    skipPitchUntil = 0;
    listen();
  } catch (error) {
    if (audioStream) audioStream.getTracks().forEach(track => track.stop());
    audioStream = null;
    audioContext = null;
    showError(error.name === "NotAllowedError" || error.name === "PermissionDeniedError"
      ? "Microphone permission was denied. Allow microphone access in your browser settings, then try again."
      : error.message || "Could not start the microphone. Check your audio input and try again.");
  } finally {
    elements.start.disabled = false;
    elements.start.querySelector("span").textContent = audioContext ? "Stop tuning" : "Start tuning";
  }
}

async function stopTuning() {
  if (animationFrame) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  if (audioStream) audioStream.getTracks().forEach(track => track.stop());
  if (audioContext && audioContext.state !== "closed") await audioContext.close();
  audioContext = null;
  analyser = null;
  microphone = null;
  audioStream = null;
  sampleBuffer = null;
  previousNote = null;
  smoothedCents = 0;
  pitchCentsHistory.length = 0;
  lastPitchUpdate = 0;
  tunedState = false;
  resetInstrumentValidation();
  settlingFrames = 0;
  inTuneFrames = 0;
  inTuneCuePlayed = false;
  skipPitchUntil = 0;
  elements.start.classList.remove("is-listening");
  elements.start.querySelector("span").textContent = "Start tuning";
  elements.start.querySelector("svg").innerHTML = '<path d="M7.5 5.5v9l7-4.5-7-4.5Z" fill="currentColor"/>';
  elements.micHint.textContent = "Your mic only listens while tuning";
  elements.status.textContent = "READY WHEN YOU ARE";
  elements.pitchState.classList.remove("is-active", "is-in-tune");
  elements.card.classList.remove("is-in-tune");
  setTuningColor(null);
  setActiveStringDisplay(selectedString);
  elements.note.textContent = "—";
  elements.octave.textContent = "";
  elements.frequency.textContent = selectedString >= 0
    ? `${getTuning()[selectedString].frequency.toFixed(1)} Hz target`
    : "Auto · play an open string";
  elements.cents.textContent = "0 cents";
  elements.meter.style.setProperty("--needle-position", "50%");
  elements.meter.setAttribute("aria-label", selectedString >= 0
    ? `${getTuning()[selectedString].label}${getTuning()[selectedString].octave} target string`
    : "Automatic open-string detection");
  pitchHistory.length = 0;
  traceIsPaused = false;
  renderPitchHistory();
}

elements.start.addEventListener("click", () => {
  if (audioContext) stopTuning();
  else startTuning();
});

renderStrings();
selectString(-1);
renderPitchHistory();
