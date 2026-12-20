import { applyRoll, createRace, getRanks, racers, referenceRules, seeded, throwDice } from './engine.mjs';

const $ = id => document.getElementById(id);
const announcers = [
  {name:'Holly', pitch:1.2, rate:1.08},
  {name:'Nicholas', pitch:.82, rate:.99},
  {name:'Peppermint', pitch:1.37, rate:1.16},
  {name:'Frost', pitch:.98, rate:1.03},
];
const settings = {sound:true, voice:true, voiceId:'', announcer:0, pace:2};
try {
  const old = JSON.parse(localStorage.getItem('reindeer-royale-settings'));
  for (const key of Object.keys(settings)) {
    if (old && typeof old[key] === typeof settings[key]) settings[key] = old[key];
  }
} catch {}
if (settings.pace < .5 || settings.pace > 5 || !Number.isInteger(settings.pace * 2)) settings.pace = 2;
if (!announcers[settings.announcer]) settings.announcer = 0;

const colors = ['#a8d9fa','#a8d9fa','#ffc27d','#ffadba','#ffe3a2','#ffadba','#ffc27d','#a8d9fa','#a8d9fa'];
const seriesLength = 4;
let phase = 'home', round = 1, game = null, state = createRace();
let countdown = 0, timer, trackRows, audio, screenMode = false;
let modalKind, pausedForMenu = false;
let paintedRace;
const diceFaces = [...$('dice').children];
for (const face of diceFaces) face.innerHTML = '<i></i>'.repeat(9);
const gallopArt = new Image();
gallopArt.src = 'assets/gallop.webp';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function saveSettings() {
  try { localStorage.setItem('reindeer-royale-settings', JSON.stringify(settings)); } catch {}
}

function makeRecording(number) {
  return Array.from({length:seriesLength}, (_, index) => {
    const random = seeded(12252026 + number * 5381 + index * 4099);
    let simulation = createRace();
    const rolls = [];
    while (!simulation.finished) {
      const dice = throwDice(random);
      rolls.push(dice);
      simulation = applyRoll(simulation, dice[0] + dice[1], referenceRules, dice);
    }
    return rolls;
  });
}

function useAudio() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!settings.sound || !Context) return;
  try {
    audio ||= new Context();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch {}
}

function chime(notes, volume = .04, spacing = .10) {
  if (!settings.sound || audio?.state !== 'running') return;
  notes.forEach((note, index) => {
    const time = audio.currentTime + index * spacing;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = note;
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .02);
    gain.gain.exponentialRampToValueAtTime(.001, time + .24);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(time);
    oscillator.stop(time + .25);
  });
}

function say(line) {
  $('announcements').textContent = line;
  if (!settings.voice || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
  try {
    const profile = announcers[settings.announcer];
    const message = new SpeechSynthesisUtterance(line);
    const voice = speechSynthesis.getVoices().find(option => option.voiceURI === settings.voiceId);
    if (voice) message.voice = voice;
    message.lang = voice?.lang || 'en-US';
    message.pitch = profile.pitch;
    message.rate = profile.rate * (!game?.number && settings.pace < 1.5 ? 1.25 : 1.03);
    speechSynthesis.cancel();
    speechSynthesis.speak(message);
  } catch {}
}

function buildTrack() {
  const scale = Array.from({length:referenceRules.finish}, (_, index) => {
    const space = index + 1;
    const kind = space === referenceRules.cutoff ? 'cut-label' : space === referenceRules.finish ? 'finish-label' : '';
    return '<span class="' + kind + '">' + space + '</span>';
  }).join('');
  $('track').innerHTML = '<div class="track-head" aria-hidden="true"><span>REINDEER</span><div class="scale">' + scale + '</div></div>'
    + racers.map((racer, index) =>
      '<div class="lane" style="--runner:' + colors[index] + '"><div class="runner"><b>' + racer.dice + '</b><span>' + racer.name
      + '</span><small title="Matching-roll bonus">+' + racer.bonus + '</small></div><div class="course" aria-hidden="true">'
      + '<span class="marker" style="--sprite-row:' + index + '"><span class="racer-art"></span><span class="gallop-art"></span></span>'
      + '</div><span class="sr-only lane-position"></span></div>').join('');
  trackRows = [...$('track').querySelectorAll('.lane')].map(row => ({
    row, marker:row.querySelector('.marker'), position:row.querySelector('.lane-position'),
  }));
}

function movementTime() {
  if (reducedMotion.matches) return 0;
  const interval = 1000 * (game.number ? 2 : settings.pace);
  return Math.min(interval - 45, state.step > 1 ? 640 : 385);
}

function gallop(marker, duration) {
  if (!duration || !gallopArt.naturalWidth || !marker.animate) return;
  const [standing, stride] = marker.children;
  const cycles = duration >= 530 ? 2 : 1;
  stride.animate(
    [{opacity:1,backgroundPositionX:'0%'}, {opacity:1,backgroundPositionX:'100%'}],
    {duration:duration / cycles, iterations:cycles, easing:'steps(6, jump-none)'},
  );
  standing.animate([{opacity:0}, {opacity:0}], {duration});
}

function render() {
  $('home').hidden = phase !== 'home';
  $('race-screen').hidden = phase === 'home';
  $('race-screen').dataset.phase = phase;
  if (phase === 'home') return;
  const newRoll = paintedRace !== state && state.last >= 0;
  $('series-name').textContent = game.number ? 'Recorded Game ' + game.number : 'Randomized Game';
  $('round').textContent = 'Race ' + round + ' of ' + seriesLength;
  $('status').className = 'status' + (state.finished ? '' : state.closed && phase === 'running' ? ' closed' : phase === 'running' ? '' : ' wait');
  $('status').lastElementChild.textContent =
    phase === 'finished' ? racers[state.last].name + ' wins!'
    : phase === 'countdown' ? 'Starting in ' + countdown
    : phase === 'paused' ? 'Paused'
    : phase === 'ready' ? 'Ready at the gate'
    : state.closed ? 'No more bets!' : 'Bets open';
  for (const [index, node] of trackRows.entries()) {
    node.row.classList.toggle('active', state.last === index);
    node.row.classList.toggle('winner', state.finished && state.last === index);
    node.marker.classList.toggle('bonus', state.last === index && state.step > 1);
    if (!state.rolls) node.marker.style.setProperty('--travel-time','0ms');
    if (newRoll && state.last === index) {
      const duration = movementTime();
      node.marker.style.setProperty('--travel-time',duration + 'ms');
      gallop(node.marker, duration);
    }
    node.marker.style.setProperty('--progress', Math.min(state.positions[index] / referenceRules.finish, 1) * 100 + '%');
    node.position.textContent = 'Position ' + Math.min(state.positions[index], referenceRules.finish);
  }
  paintedRace = state;
  $('crossings').textContent = Math.min(state.passed, referenceRules.crossings) + ' / ' + referenceRules.crossings;
  $('dice').setAttribute('aria-label', state.dice ? 'Dice rolled ' + state.dice.join(' and ') : 'No roll yet');
  for (const [index, die] of diceFaces.entries()) die.dataset.face = state.dice?.[index] || 0;
  $('roll-label').textContent = state.dice
    ? (state.total === 2 ? 'Snake eyes' : state.total === 12 ? 'Boxcars' : state.total) + ' · ' + racers[state.last].name + ' +' + state.step
    : 'Waiting for first roll';
  $('show-results').hidden = phase !== 'finished';
  $('race-main').textContent = {
    ready:'Start Race', countdown:'Pause Race', running:'Pause Race', paused:'Resume Race',
    finished:round < seriesLength ? 'Next Race' : 'Main Menu',
  }[phase];
}

function openModal(kind, title, content) {
  modalKind = kind;
  $('modal-title').textContent = title;
  $('modal-body').innerHTML = content;
  if (!$('modal').open) $('modal').showModal();
}

function clearTimer() {
  clearTimeout(timer);
  window.speechSynthesis?.cancel();
}

function prepareRace(nextRound) {
  clearTimer();
  round = nextRound;
  state = createRace();
  countdown = 0;
  phase = 'ready';
  render();
  $('race-main').focus({preventScroll:true});
}

function enterGame(number = 0) {
  useAudio();
  game = {number, rolls:number ? makeRecording(number) : null};
  if ($('modal').open) $('modal').close();
  prepareRace(1);
}

function scheduleRoll() {
  if (phase !== 'running') return;
  timer = setTimeout(() => {
    const dice = game.rolls?.[round - 1][state.rolls] ?? throwDice();
    const previous = state;
    state = applyRoll(state, dice[0] + dice[1], referenceRules, dice);
    const name = racers[state.last].name;
    if (state.finished) {
      phase = 'finished';
      chime([523,659,784,1047], .065, .15);
      say(name + ' wins!');
      render();
      timer = setTimeout(showResults, movementTime() + 110);
      return;
    }
    if (state.closed && !previous.closed) {
      chime([440,330,262], .065, .13);
      say('No more bets!');
    } else if (!state.closed && state.passed > previous.passed) {
      chime([587,784]);
      say(name + ' crosses the line.');
    } else {
      const roll = state.total === 2 ? 'Snake eyes' : state.total === 12 ? 'Boxcars' : state.total;
      chime(state.step > 1 ? [523,659,880] : [440], .024);
      say(state.step > 1 ? roll + '! ' + name + ' surges!' : String(roll));
    }
    render();
    scheduleRoll();
  }, 1000 * (game.number ? 2 : settings.pace));
}

function countDown() {
  if (phase !== 'countdown') return;
  if (countdown === 0) {
    phase = 'running';
    say('And the reindeer are off!');
    chime([523,784]);
    render();
    scheduleRoll();
  } else {
    chime([440]);
    render();
    timer = setTimeout(() => { countdown--; countDown(); }, 760);
  }
}

function pause() {
  clearTimer();
  phase = 'paused';
  render();
}

function resume() {
  useAudio();
  phase = countdown ? 'countdown' : 'running';
  if (countdown) countDown();
  else { render(); scheduleRoll(); }
}

function home() {
  clearTimer();
  if ($('modal').open) $('modal').close();
  phase = 'home';
  render();
  $('random').focus({preventScroll:true});
}

function next() {
  if (round === seriesLength) home();
  else {
    if ($('modal').open) $('modal').close();
    prepareRace(round + 1);
  }
}

function showResults() {
  if (phase !== 'finished' || ($('modal').open && modalKind !== 'results')) return;
  const ranks = getRanks(state.positions);
  const medals = ['Win', 'Place + Show', 'Show'];
  const rows = [...new Set(ranks)].sort((a,b) => a-b).map(rank => {
    const names = racers.filter((_, racer) => ranks[racer] === rank).map(racer => racer.name + ' (' + racer.dice + ')');
    const label = medals[rank-1] || '#' + rank;
    return '<li' + (rank > 3 ? ' class="other-rank"' : '') + '><strong>' + label
      + (names.length > 1 ? ' · tie' : '') + '</strong><span>' + names.join(' / ') + '</span></li>';
  }).join('');
  openModal('results', round === seriesLength ? 'Game Complete' : 'Race ' + round + ' Results',
    '<div class="winner-card"><span class="racer-art" style="--sprite-row:' + state.last + '" aria-hidden="true"></span><div><small>FIRST ACROSS THE LINE</small><strong>' + racers[state.last].name + '</strong></div></div>'
    + '<ul class="results">' + rows + '</ul><div class="result-stats"><span>Snake eyes <strong>' + state.eyes
    + '×</strong></span><span>Boxcars <strong>' + state.cars + '×</strong></span><span>Total rolls <strong>' + state.rolls
    + '</strong></span></div><button class="primary result-next" id="result-next">' + (round === seriesLength ? 'Main Menu' : 'Next Race') + '</button>');
  $('result-next').onclick = next;
  $('result-next').focus();
}

$('race-main').onclick = () => {
  if (phase === 'ready') {
    useAudio();
    phase = 'countdown';
    countdown = 3;
    say('Race ' + round + ' starts in three.');
    countDown();
  } else if (phase === 'countdown' || phase === 'running') pause();
  else if (phase === 'paused') resume();
  else if (phase === 'finished') next();
};
$('show-results').onclick = showResults;
$('random').onclick = () => enterGame();
$('help').onclick = () => openModal('help', 'How to Play',
  '<p>Set up your tabletop betting board. Choose a game and start each race when everyone is ready.</p>'
  + '<p>The app rolls the dice and moves the matching reindeer. Place bets at the table until the third reindeer reaches the cutoff. Check the results after each race to settle your bets.</p>'
  + '<a class="rules-link" href="https://www.alderac.com/ready-set-bet/" target="_blank" rel="noopener noreferrer">Publisher’s tabletop rules ↗</a>');
$('choose').onclick = () => {
  openModal('choose', 'Select a Game',
    '<p>Each recorded game has four repeatable races.</p><label class="chooser">Announcer <select id="game-voice"></select></label><div class="game-list"></div>');
  for (const [index, announcer] of announcers.entries()) $('game-voice').add(new Option(announcer.name,index));
  $('game-voice').value = settings.announcer;
  $('game-voice').onchange = () => { settings.announcer = Number($('game-voice').value); saveSettings(); };
  const list = $('modal-body').querySelector('.game-list');
  for (let number = 1; number <= 15; number++) {
    const button = document.createElement('button');
    button.textContent = 'Game ' + number;
    button.onclick = () => enterGame(number);
    list.append(button);
  }
};
$('home-link').onclick = event => {
  event.preventDefault();
  if (phase !== 'home' && (phase === 'finished' && round === seriesLength || window.confirm('Leave this game and return to the main menu?'))) home();
};

function syncVoiceOptions() {
  const select = $('voice-choice');
  if (!select) return;
  const selected = select.value || settings.voiceId;
  select.replaceChildren(new Option('Device default', ''));
  for (const voice of window.speechSynthesis?.getVoices() || []) {
    if (voice.lang.startsWith('en')) select.add(new Option(voice.name, voice.voiceURI));
  }
  select.value = [...select.options].some(option => option.value === selected) ? selected : '';
}

$('settings').onclick = () => {
  pausedForMenu = phase === 'running' || phase === 'countdown';
  if (pausedForMenu) pause();
  const recorded = phase !== 'home' && game.number;
  openModal('settings', 'Settings',
    '<form class="settings-form" id="settings-form">'
    + (recorded ? '' : '<div class="pace-row"><span id="pace-label">Seconds between rolls</span><div class="pace-control" role="group" aria-labelledby="pace-label">'
    + '<button type="button" aria-label="Faster" id="faster">−</button><output id="pace-value"></output><button type="button" aria-label="Slower" id="slower">+</button></div></div>'
    + '<label><input id="voice-enabled" type="checkbox"> Commentary</label><label>Device voice <select id="voice-choice"></select></label>')
    + '<label><input id="sound-enabled" type="checkbox"> Sound effects</label>'
    + '<button class="primary">Continue</button>' + (phase === 'home' ? '' : '<button type="button" id="settings-home">Main Menu</button>') + '</form>');
  if (!recorded) {
    $('voice-enabled').checked = settings.voice;
    let pace = settings.pace;
    const showPace = () => {
      $('pace-value').value = pace + ' s';
      $('pace-value').dataset.pace = pace;
      $('faster').disabled = pace <= .5;
      $('slower').disabled = pace >= 5;
    };
    $('faster').onclick = () => { pace -= .5; showPace(); if ($('faster').disabled) $('slower').focus(); };
    $('slower').onclick = () => { pace += .5; showPace(); if ($('slower').disabled) $('faster').focus(); };
    showPace();
    syncVoiceOptions();
  }
  $('sound-enabled').checked = settings.sound;
  $('settings-form').onsubmit = event => { event.preventDefault(); $('modal').close(); };
  if ($('settings-home')) $('settings-home').onclick = () => {
    if (!window.confirm('Leave this game and return to the main menu?')) return;
    pausedForMenu = false;
    home();
  };
};
window.speechSynthesis?.addEventListener('voiceschanged', syncVoiceOptions);
$('modal').addEventListener('close', () => {
  if (modalKind !== 'settings') return;
  if ($('voice-enabled')) {
    settings.voice = $('voice-enabled').checked;
    settings.voiceId = $('voice-choice').value;
    settings.pace = Number($('pace-value').dataset.pace);
  }
  settings.sound = $('sound-enabled').checked;
  saveSettings();
  useAudio();
  if (pausedForMenu) resume();
  pausedForMenu = false;
});

function setTv(enabled) {
  screenMode = enabled;
  document.body.classList.toggle('tv', enabled);
  $('tv').setAttribute('aria-pressed', String(enabled));
}
$('tv').onclick = async () => {
  setTv(!screenMode);
  try {
    if (screenMode) await document.documentElement.requestFullscreen?.();
    else if (document.fullscreenElement) await document.exitFullscreen?.();
  } catch {}
};
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setTv(false); });

function watchController() {
  let previous = [];
  function poll() {
    const pad = Array.from(navigator.getGamepads()).find(Boolean);
    if (pad) {
      const axis = index => pad.axes[index] || 0;
      const pressed = [pad.buttons[0]?.pressed,pad.buttons[1]?.pressed,pad.buttons[12]?.pressed || axis(1)<-.55,
        pad.buttons[13]?.pressed || axis(1)>.55,pad.buttons[14]?.pressed || axis(0)<-.55,pad.buttons[15]?.pressed || axis(0)>.55];
      const action = pressed.findIndex((down,index) => down && !previous[index]);
      previous = pressed;
      if (action >= 0) {
        document.body.classList.add('controller');
        const menu = $('modal').open ? $('modal') : document;
        const controls = [...menu.querySelectorAll('button,a,select,input')].filter(control => control.getClientRects().length);
        const index = controls.indexOf(document.activeElement);
        if (action === 1 && $('modal').open) $('modal').close();
        else if (action === 0) {
          if (index < 0) controls[0]?.focus();
          else if (controls[index].tagName === 'SELECT') { try { controls[index].showPicker?.(); } catch {} }
          else controls[index].click();
        } else if (action >= 2) {
          const step = action === 2 || action === 4 ? -1 : 1;
          controls[index < 0 ? 0 : (index + step + controls.length) % controls.length]?.focus();
        }
      }
    } else previous = [];
    requestAnimationFrame(poll);
  }
  requestAnimationFrame(poll);
}

buildTrack();
if (navigator.getGamepads) {
  try { navigator.getGamepads(); watchController(); } catch {}
}
