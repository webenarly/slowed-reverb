const $ = id => document.getElementById(id);
let ctx, rec, recorder, endAt = 0, cover, analyser, buffer, live, fileName = 'song';
let playing = false, offset = 0, startedAt = 0, rate = 0.8, angle = 0, last = 0;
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
  live.src.onended = () => { playing = false; offset = 0; $('play').textContent = 'Play'; };
  playing = true;
  $('play').textContent = 'Pause';
}

async function load(file) {
  if (!file) return;
  stop();
  if (!ctx) {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.connect(ctx.destination);
    rec = ctx.createMediaStreamDestination();
    analyser.connect(rec);
  }
  $('status').textContent = 'Loading…';
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    $('status').textContent = 'Could not read this file. Try an MP3 or WAV.';
    return;
  }
  fileName = file.name.replace(/\.[^.]+$/, '');
  $('name').textContent = file.name;
  $('studio').hidden = false;
  $('studio').scrollIntoView();
  $('status').textContent = '';
  offset = 0;
  ['play', 'seek', 'save', 'savev'].forEach(id => $(id).disabled = false);
}

function update() {
  if (playing) { offset = position(); startedAt = ctx.currentTime; }
  rate = +$('speed').value;
  if (live) apply(live);
  $('speedOut').textContent = rate.toFixed(2) + 'x';
  $('reverbOut').textContent = $('reverb').value + '%';
  $('bassOut').textContent = $('bass').value + ' dB';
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
  $('status').textContent = 'Making your file…';
  try {
    const tail = +$('reverb').value ? TAIL : 0;
    const seconds = buffer.duration / $('speed').value + tail;
    const off = new OfflineAudioContext(2, Math.ceil(seconds * buffer.sampleRate), buffer.sampleRate);
    const g = build(off);
    apply(g);
    g.src.start();
    const url = URL.createObjectURL(toWav(await off.startRendering()));
    Object.assign(document.createElement('a'), { href: url, download: fileName + ' (velvet tempo).wav' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('status').textContent = 'Downloaded.';
  } catch {
    $('status').textContent = 'Download failed. Try a shorter song.';
  }
  $('save').disabled = false;
}

$('file').onchange = e => load(e.target.files[0]);
$('drop').ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); load(e.dataTransfer.files[0]); };
$('play').onclick = () => playing ? stop() : play();
$('save').onclick = save;
$('seek').onchange = e => {
  const was = playing;
  stop();
  offset = e.target.value / 1000 * buffer.duration;
  if (was) play();
};
$('eight').onchange = update;
['speed', 'reverb', 'bass'].forEach(id => $(id).oninput = update);
document.querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
  [$('speed').value, $('reverb').value, $('bass').value] = b.dataset.p.split(',');
  update();
});

const viz = $('viz').getContext('2d');
function draw() {
  const data = new Uint8Array(64);
  analyser?.getByteFrequencyData(data);
  viz.fillStyle = '#0f2e33';
  viz.fillRect(0, 0, 720, 720);
  viz.save();
  viz.translate(360, 300);
  viz.rotate(angle * Math.PI / 180);
  viz.beginPath();
  viz.arc(0, 0, 220, 0, 7);
  viz.fillStyle = '#061518';
  viz.fill();
  viz.clip();
  if (cover) {
    const k = 440 / Math.min(cover.width, cover.height);
    viz.drawImage(cover, -cover.width * k / 2, -cover.height * k / 2, cover.width * k, cover.height * k);
  } else {
    viz.fillStyle = '#ffb454';
    viz.fillRect(-70, -70, 140, 140);
    viz.fillStyle = '#17424a';
    viz.fillRect(-190, -4, 100, 8);
  }
  viz.restore();
  viz.fillStyle = '#ffb454';
  data.slice(0, 40).forEach((v, i) => {
    const h = 8 + v / 255 * 110;
    viz.fillRect(62 + i * 15, 650 - h, 9, h);
  });
  viz.fillStyle = '#e6f4f1';
  viz.font = '28px system-ui';
  viz.textAlign = 'center';
  viz.fillText(fileName, 360, 695, 660);
}

function lock(on) {
  $('controls').disabled = on;
  ['play', 'seek', 'save', 'file', 'link'].forEach(id => $(id).disabled = on);
  $('linkForm').querySelector('button').disabled = on;
  $('savev').textContent = on ? 'Cancel video' : 'Download video';
}

function saveVideo() {
  if (recorder) { recorder.cancelled = true; stop(); recorder.stop(); return; }
  const type = window.MediaRecorder && ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
    .find(t => MediaRecorder.isTypeSupported(t));
  if (!type) { $('status').textContent = 'This browser cannot record video. Try Chrome.'; return; }
  stop();
  offset = 0;
  play();
  const stream = new MediaStream([...$('viz').captureStream(30).getVideoTracks(), ...rec.stream.getAudioTracks()]);
  const r = recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4e6 });
  const parts = [];
  r.ondataavailable = e => parts.push(e.data);
  r.onstop = () => {
    recorder = null;
    endAt = 0;
    lock(false);
    $('status').textContent = r.cancelled ? 'Video cancelled.' : 'Video downloaded.';
    if (r.cancelled) return;
    const url = URL.createObjectURL(new Blob(parts, { type }));
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    Object.assign(document.createElement('a'), { href: url, download: `${fileName} (velvet tempo).${ext}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  r.start(1000);
  lock(true);
  $('status').textContent = 'Recording video. It takes as long as the song, so keep this tab open.';
}

$('savev').onclick = saveVideo;
$('cover').onchange = async e => {
  if (e.target.files[0]) cover = await createImageBitmap(e.target.files[0]);
};
$('linkForm').onsubmit = async e => {
  e.preventDefault();
  $('status').textContent = 'Loading link…';
  try {
    const url = new URL($('link').value);
    if (/youtube\.com|youtu\.be|spotify\.com|soundcloud\.com|tiktok\.com|facebook\.com/.test(url.hostname))
      throw new Error('YouTube, Spotify and similar links are not supported. Upload a file you have the right to use.');
    const res = await fetch(url).catch(() => null);
    if (!res?.ok) throw new Error('This site does not allow the file to be loaded. Upload it instead.');
    const blob = await res.blob();
    await load(new File([blob], decodeURIComponent(url.pathname.split('/').pop()) || 'song'));
  } catch (err) {
    $('status').textContent = err.message;
  }
};

function frame(now) {
  if (playing || !matchMedia('(prefers-reduced-motion: reduce)').matches)
    angle += (now - last) * (playing ? 0.12 * rate : 0);
  last = now;
  draw();
  if (recorder && !playing) {
    endAt ||= now + (+$('reverb').value ? TAIL * 1000 : 200);
    if (now > endAt && recorder.state === 'recording') recorder.stop();
  }
  if (buffer) {
    const p = position(), s = Math.floor(p / rate);
    if (document.activeElement !== $('seek')) $('seek').value = p / buffer.duration * 1000;
    $('time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  requestAnimationFrame(frame);
}
update();
requestAnimationFrame(frame);
