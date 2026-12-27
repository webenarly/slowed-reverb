const $ = id => document.getElementById(id);
let ctx, analyser, buffer, live, fileName = 'song';
let playing = false, seeking = false, offset = 0, startedAt = 0, rate = 0.8, angle = 0, last = 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const say = msg => document.querySelectorAll('.status').forEach(el => el.textContent = msg);
const clock = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const TAIL = 4;

// Fake room echo: decaying noise
function impulse(c) {
  const len = c.sampleRate * TAIL;
  const ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  }
  return ir;
}

// Same chain is used for preview and download
function build(c) {
  const src = c.createBufferSource();
  const bass = c.createBiquadFilter();
  const dry = c.createGain(), wet = c.createGain(), conv = c.createConvolver();
  src.buffer = buffer;
  bass.type = 'lowshelf';
  bass.frequency.value = 200;
  conv.buffer = impulse(c);
  const pan = c.createStereoPanner(), lfo = c.createOscillator(), depth = c.createGain();
  lfo.frequency.value = 0.12;
  lfo.connect(depth).connect(pan.pan);
  lfo.start();
  pan.connect(c === ctx ? analyser : c.destination);
  src.connect(bass);
  bass.connect(dry).connect(pan);
  bass.connect(conv).connect(wet).connect(pan);
  return { src, bass, dry, wet, lfo, depth };
}

function apply(g) {
  const mix = $('reverb').value / 100;
  g.src.playbackRate.value = +$('speed').value;
  g.bass.gain.value = +$('bass').value;
  g.dry.gain.value = 1 - mix * 0.5;
  g.wet.gain.value = mix;
  g.depth.gain.value = $('eight').checked ? 0.85 : 0;
}

const position = () =>
  playing ? Math.min(offset + (ctx.currentTime - startedAt) * rate, buffer.duration) : offset;

function stop() {
  if (!playing) return;
  offset = position();
  playing = false;
  live.src.onended = null;
  live.src.stop();
  live.lfo.stop();
  $('play').textContent = 'Play';
}

function play() {
  ctx.resume();
  if (offset >= buffer.duration) offset = 0;
  live = build(ctx);
  apply(live);
  rate = +$('speed').value;
  startedAt = ctx.currentTime;
  live.src.start(0, offset);
  const { lfo } = live;
  live.src.onended = () => { lfo.stop(); playing = false; offset = 0; $('play').textContent = 'Play'; };
  playing = true;
  $('play').textContent = 'Pause';
}

function setup() {
  if (ctx) return;
  ctx = new AudioContext();
  analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  analyser.connect(ctx.destination);
}

function ready(next, name) {
  stop();
  buffer = next;
  fileName = name.replace(/\.[^.]+$/, '');
  $('name').textContent = name;
  $('studio').hidden = false;
  $('studio').scrollIntoView();
  say('');
  offset = 0;
  ['play', 'seek', 'save'].forEach(id => $(id).disabled = false);
}

async function load(file) {
  if (!file) return;
  stop();
  setup();
  say('Loading…');
  try {
    ready(await ctx.decodeAudioData(await file.arrayBuffer()), file.name);
  } catch {
    say('Could not read this file. Try an MP3, WAV or MP4 with sound.');
  }
}

// Short chord loop generated in the browser, so there is no licensed audio
async function sample() {
  setup();
  say('Loading…');
  const sr = 44100, off = new OfflineAudioContext(2, sr * 12, sr);
  const chords = [[220, 261.63, 329.63], [174.61, 220, 261.63], [130.81, 164.81, 196], [196, 246.94, 293.66]];
  const note = (freq, at, len, vol, type) => {
    const o = off.createOscillator(), g = off.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, at + len);
    o.connect(g).connect(off.destination);
    o.start(at);
    o.stop(at + len);
  };
  chords.forEach((chord, i) => {
    const at = i * 3;
    chord.forEach(f => note(f, at, 2.9, 0.09, 'triangle'));
    note(chord[0] / 2, at, 2.5, 0.22, 'sine');
    [0, 1, 2, 1, 2, 0].forEach((n, k) => note(chord[n] * 2, at + k * 0.5, 0.6, 0.08, 'sine'));
  });
  ready(await off.startRendering(), 'Sample loop');
}

function update() {
  if (playing) { offset = position(); startedAt = ctx.currentTime; }
  rate = +$('speed').value;
  if (live) apply(live);
  $('speedOut').textContent = rate.toFixed(2) + 'x';
  $('reverbOut').textContent = $('reverb').value + '%';
  $('bassOut').textContent = $('bass').value + ' dB';
  const now = [$('speed').value, $('reverb').value, $('bass').value, +$('eight').checked].map(Number).join();
  document.querySelectorAll('[data-p]').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === now));
}

function toWav(buf) {
  const ch = buf.numberOfChannels, len = buf.length, size = len * ch * 2;
  const data = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  let peak = 1;
  for (const d of data) for (const s of d) peak = Math.max(peak, Math.abs(s));
  const view = new DataView(new ArrayBuffer(44 + size));
  const text = (at, s) => [...s].forEach((x, i) => view.setUint8(at + i, x.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + size, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, ch, true);
  view.setUint32(24, buf.sampleRate, true); view.setUint32(28, buf.sampleRate * ch * 2, true);
  view.setUint16(32, ch * 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, size, true);
  let at = 44;
  for (let i = 0; i < len; i++)
    for (let c = 0; c < ch; c++, at += 2) view.setInt16(at, data[c][i] / peak * 32767, true);
  return new Blob([view], { type: 'audio/wav' });
}

async function save() {
  $('save').disabled = true;
  say('Making your file…');
  try {
    const tail = +$('reverb').value ? TAIL : 0;
    const seconds = buffer.duration / $('speed').value + tail;
    const off = new OfflineAudioContext(2, Math.ceil(seconds * buffer.sampleRate), buffer.sampleRate);
    const g = build(off);
    apply(g);
    g.src.start();
    const url = URL.createObjectURL(toWav(await off.startRendering()));
    Object.assign(document.createElement('a'), { href: url, download: fileName + ' (slowed-revia).wav' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    say('Downloaded.');
  } catch {
    say('Download failed. Try a shorter song.');
  }
  $('save').disabled = false;
}

$('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
$('sample').onclick = sample;
// A file dropped outside the box should not replace the page
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => e.preventDefault());
$('drop').ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); load(e.dataTransfer.files[0]); };
$('play').onclick = () => playing ? stop() : play();
$('save').onclick = save;
$('seek').oninput = () => seeking = true;
$('seek').onchange = e => {
  seeking = false;
  const was = playing;
  stop();
  offset = e.target.value / 1000 * buffer.duration;
  if (was) play();
};
$('eight').onchange = update;
['speed', 'reverb', 'bass'].forEach(id => $(id).oninput = update);
document.querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
  const [speed, reverb, bass, eight] = b.dataset.p.split(',');
  $('speed').value = speed;
  $('reverb').value = reverb;
  $('bass').value = bass;
  $('eight').checked = eight === '1';
  update();
});

const viz = $('viz').getContext('2d');
function draw() {
  const data = new Uint8Array(64);
  analyser?.getByteFrequencyData(data);
  viz.clearRect(0, 0, 720, 720);

  // radial spectrum
  viz.save();
  viz.translate(360, 360);
  viz.lineCap = 'round';
  viz.lineWidth = 6;
  for (let i = 0; i < 80; i++) {
    const v = data[i < 40 ? i : 79 - i] / 255;
    viz.rotate(Math.PI / 40);
    viz.strokeStyle = `rgba(127, 224, 200, ${0.25 + v * 0.75})`;
    viz.beginPath();
    viz.moveTo(0, -262);
    viz.lineTo(0, -272 - v * 76);
    viz.stroke();
  }

  // record
  viz.rotate(angle * Math.PI / 180);
  const disc = (r, fill) => { viz.beginPath(); viz.arc(0, 0, r, 0, Math.PI * 2); viz.fillStyle = fill; viz.fill(); };
  disc(240, '#030d0f');
  viz.lineWidth = 2;
  viz.strokeStyle = '#ffffff12';
  for (let r = 105; r < 232; r += 14) { viz.beginPath(); viz.arc(0, 0, r, 0, Math.PI * 2); viz.stroke(); }
  viz.strokeStyle = '#ffffff40';
  viz.lineWidth = 8;
  viz.beginPath(); viz.arc(0, 0, 180, -0.5, 0.3); viz.stroke();
  disc(86, '#ffb454');
  viz.fillStyle = '#1c1204';
  viz.fillRect(-44, -36, 88, 8);
  disc(10, '#071a1e');
  viz.restore();
}

const menu = on => {
  document.querySelector('nav').classList.toggle('open', on);
  $('menu').setAttribute('aria-expanded', on);
};
$('menu').onclick = () => menu($('menu').getAttribute('aria-expanded') !== 'true');
document.querySelector('nav').onclick = () => menu(false);

function frame(now) {
  if (playing && !calm.matches) angle += (now - last) * 0.12 * rate;
  last = now;
  if (buffer) {
    draw();
    const p = position();
    if (!seeking) $('seek').value = p / buffer.duration * 1000;
    $('time').textContent = `${clock(p / rate)} / ${clock(buffer.duration / rate)}`;
  }
  requestAnimationFrame(frame);
}

// hero waveform bars
document.querySelector('.wave').append(...Array.from({ length: 36 }, (_, i) => {
  const bar = document.createElement('i');
  bar.style.maxHeight = 30 + 70 * Math.sin((i + 1) / 37 * Math.PI) + '%';
  bar.style.animationDelay = -(i % 9) * 0.23 - (i % 4) * 0.11 + 's';
  return bar;
}));

// fade sections in on scroll
const seen = new IntersectionObserver(list => list.forEach(e => {
  if (e.isIntersecting) { e.target.classList.remove('wait'); seen.unobserve(e.target); }
}), { threshold: 0.12 });
document.querySelectorAll('.reveal').forEach(el => {
  if (el.getBoundingClientRect().top > innerHeight) { el.classList.add('wait'); seen.observe(el); }
});

update();
requestAnimationFrame(frame);
