import { applyRoll, createRace, getRanks, isCloseFinish, makeRecording, racers, referenceRules, throwDice } from './engine.mjs?v=close-finish';
import { LiveRoom, normalizeCode, roomRequest } from './rooms.mjs';
import { santaLines } from './santa-lines.mjs?v=bill';

const $ = id => document.getElementById(id);
const settings = {sound:true, voice:true, pace:2};
try {
  const old = JSON.parse(localStorage.getItem('reindeer-royale-settings'));
  for (const key of Object.keys(settings)) {
    if (old && typeof old[key] === typeof settings[key]) settings[key] = old[key];
  }
} catch {}
if (settings.pace < .5 || settings.pace > 5 || !Number.isInteger(settings.pace * 2)) settings.pace = 2;

const colors = ['#a8d9fa','#a8d9fa','#ffc27d','#ffadba','#ffe3a2','#ffadba','#ffc27d','#a8d9fa','#a8d9fa'];
const seriesLength = 4;
let phase = 'home', round = 1, game = null, state = createRace();
let countdown = 0, timer, trackRows, audio, screenMode = false;
let santaBuffer, santaLoading, santaPlaying, santaPending;
let closeCallPlayed = false;
let modalKind, pausedForMenu = false;
let liveRoom = null;
let paintedRace;
const diceFaces = [...$('dice').children];
for (const face of diceFaces) face.innerHTML = '<i></i>'.repeat(9);
const gallopArt = new Image();
gallopArt.src = 'assets/gallop.webp';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function saveSettings() {
  try { localStorage.setItem('reindeer-royale-settings', JSON.stringify(settings)); } catch {}
}

function useAudio(preview = false) {
  const Context = window.AudioContext || window.webkitAudioContext;
  if ((!settings.sound && !settings.voice && !preview) || !Context) return;
  try {
    audio ||= new Context();
    if (audio.state !== 'running') audio.resume().then(playSanta).catch(() => {});
    if ((settings.voice || preview) && !santaBuffer && !santaLoading) {
      santaLoading = fetch(new URL('./assets/santa-race.mp3?v=bill', import.meta.url))
        .then(response => {
          if (!response.ok) throw new Error('Could not load Santa audio');
          return response.arrayBuffer();
        })
        .then(bytes => audio.decodeAudioData(bytes))
        .then(buffer => { santaBuffer = buffer; playSanta(); })
        .catch(() => {})
        .finally(() => { santaLoading = null; });
    }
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

function stopSanta() {
  santaPending = null;
  if (santaPlaying) santaPlaying.source.stop();
  santaPlaying = null;
}

function playSanta() {
  if (!santaPending || !santaBuffer || audio.state !== 'running') return;
  const {line, rank, requested} = santaPending;
  santaPending = null;
  if (performance.now()-requested > 1600) return;
  if (santaPlaying) {
    if (rank === 0 || santaPlaying.rank > rank) return;
    santaPlaying.source.stop();
  }
  const source = audio.createBufferSource();
  source.buffer = santaBuffer;
  source.connect(audio.destination);
  santaPlaying = {source,rank};
  source.onended = () => {
    source.disconnect();
    if (santaPlaying?.source === source) santaPlaying = null;
  };
  source.start(0,line[0],line[1]);
}

function say(cue, preview = false) {
  const line = santaLines[cue];
  $('announcements').textContent = line[2];
  if (!settings.voice && !preview) return;
  const rank = preview ? 4 : cue.startsWith('roll') ? 0 : cue.startsWith('win') || cue === 'cutoff' ? 3 : cue === 'close' ? 2 : 1;
  if (!santaPending || rank >= santaPending.rank || performance.now()-santaPending.requested > 1600) {
    santaPending = {line,rank,requested:performance.now()};
  }
  playSanta();
}

function buildTrack() {
  const scale = Array.from({length:referenceRules.finish}, (_, index) => {
    const space = index + 1;
    const kind = space === referenceRules.cutoff ? 'cut-label' : space === referenceRules.finish ? 'finish-label' : '';
    return '<span class="' + kind + '">' + space + '</span>';
  }).join('');
  $('track').innerHTML = '<div class="track-head" aria-hidden="true"><span>REINDEER</span><div class="scale">' + scale + '</div></div>'
    + racers.map((racer, index) =>
      '<div class="lane" style="--runner:' + colors[index] + '"><div class="runner"><b data-dice="' + racer.dice + '">' + racer.dice + '</b><span>' + racer.name
      + '</span><small title="Matching-roll bonus">+' + racer.bonus + '</small></div><div class="course" aria-hidden="true">'
      + '<span class="marker" style="--sprite-row:' + index + '"><span class="racer-art"></span><span class="gallop-art"></span></span>'
      + '</div><span class="sr-only lane-position"></span></div>').join('');
  trackRows = [...$('track').querySelectorAll('.lane')].map(row => ({
    row, marker:row.querySelector('.marker'), position:row.querySelector('.lane-position'),
  }));
}

function movementTime() {
  if (reducedMotion.matches) return 0;
  const interval = liveRoom ? game.pace : 1000 * (game.number ? 2 : settings.pace);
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

function render(animate = true) {
  $('home').hidden = phase !== 'home';
  $('race-screen').hidden = phase === 'home';
  $('race-screen').dataset.phase = phase;
  if (phase === 'home') return;
  const newRoll = animate && paintedRace !== state && state.last >= 0;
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
    if (!animate || !state.rolls) node.marker.style.setProperty('--travel-time','0ms');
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
  $('race-main').hidden = Boolean(liveRoom && !liveRoom.hostKey);
  $('race-main').textContent = {
    ready:'Start Race', countdown:'Pause Race', running:'Pause Race', paused:'Resume Race',
    finished:round < seriesLength ? 'Next Race' : liveRoom ? 'End Room' : 'Main Menu',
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
  stopSanta();
}

function prepareRace(nextRound) {
  clearTimer();
  closeCallPlayed = false;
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
    if (state.finished) {
      phase = 'finished';
    }
    announceRoll(previous);
    render();
    if (state.finished) timer = setTimeout(showResults, movementTime() + 110);
    scheduleRoll();
  }, 1000 * (game.number ? 2 : settings.pace));
}

function announceRoll(previous) {
  if (state.finished) {
    chime([523,659,784,1047], .065, .15);
    const closeWinner = 'winClose' + state.last;
    say(isCloseFinish(previous.positions,referenceRules) ? closeWinner : 'win' + state.last);
  } else if (state.closed && !previous.closed) {
    chime([440,330,262], .065, .13);
    say('cutoff');
  } else if (!state.closed && state.passed > previous.passed) {
    chime([587,784]);
    say('cross' + state.last);
  } else if (!closeCallPlayed && isCloseFinish(state.positions,referenceRules)) {
    closeCallPlayed = true;
    say('close');
  } else {
    chime(state.step > 1 ? [523,659,880] : [440], .024);
    say((state.step > 1 ? 'boost' : 'roll') + state.total);
  }
}

function countDown() {
  if (phase !== 'countdown') return;
  if (countdown === 0) {
    phase = 'running';
    say('off');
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
  if (liveRoom) detachRoom();
  clearTimer();
  if ($('modal').open) $('modal').close();
  phase = 'home';
  render();
  $('random').focus({preventScroll:true});
}

function next() {
  if (liveRoom) {
    if (round === seriesLength) leaveRoom();
    else roomCommand('next');
    return;
  }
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
    + '</strong></span></div>' + (liveRoom && !liveRoom.hostKey
      ? '<p>' + (round === seriesLength ? 'The final race is complete.' : 'Waiting for the host to start the next race.') + '</p>'
      : '<button class="primary result-next" id="result-next">' + (round < seriesLength ? 'Next Race' : liveRoom ? 'End Room' : 'Main Menu') + '</button>'));
  if ($('result-next')) {
    $('result-next').onclick = next;
    $('result-next').focus();
  }
}

$('race-main').onclick = () => {
  if (liveRoom) {
    useAudio();
    if (phase === 'finished') next();
    else roomCommand({ready:'start',countdown:'pause',running:'pause',paused:'resume'}[phase]);
    return;
  }
  if (phase === 'ready') {
    useAudio();
    phase = 'countdown';
    countdown = 3;
    say('start' + round);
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
    '<p>Each recorded game has four repeatable races.</p><div class="game-list"></div>');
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
  if (liveRoom) { leaveRoom(); return; }
  if (phase !== 'home' && (phase === 'finished' && round === seriesLength || window.confirm('Leave this game and return to the main menu?'))) home();
};

$('settings').onclick = () => {
  pausedForMenu = !liveRoom && (phase === 'running' || phase === 'countdown');
  if (pausedForMenu) pause();
  const recorded = phase !== 'home' && game.number;
  openModal('settings', 'Settings',
    '<form class="settings-form" id="settings-form">'
    + (recorded || liveRoom ? '' : '<div class="pace-row"><span id="pace-label">Seconds between rolls</span><div class="pace-control" role="group" aria-labelledby="pace-label">'
    + '<button type="button" aria-label="Faster" id="faster">−</button><output id="pace-value"></output><button type="button" aria-label="Slower" id="slower">+</button></div></div>')
    + '<div class="voice-row"><label><input id="voice-enabled" type="checkbox"> Santa commentary</label><button type="button" id="voice-preview">Preview Santa</button></div>'
    + '<small>Santa voice by <a href="https://elevenlabs.io/" target="_blank" rel="noopener noreferrer">elevenlabs.io</a></small>'
    + '<label><input id="sound-enabled" type="checkbox"> Sound effects</label>'
    + '<button class="primary">Continue</button>' + (phase === 'home' ? '' : '<button type="button" id="settings-home">Main Menu</button>') + '</form>');
  $('voice-enabled').checked = settings.voice;
  $('voice-preview').onclick = () => { useAudio(true); say('preview',true); };
  if ($('pace-value')) {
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
  }
  $('sound-enabled').checked = settings.sound;
  $('settings-form').onsubmit = event => { event.preventDefault(); $('modal').close(); };
  if ($('settings-home')) $('settings-home').onclick = () => {
    if (liveRoom) { leaveRoom(); return; }
    if (!window.confirm('Leave this game and return to the main menu?')) return;
    pausedForMenu = false;
    home();
  };
};
$('modal').addEventListener('close', () => {
  if (modalKind !== 'settings') return;
  stopSanta();
  settings.voice = $('voice-enabled').checked;
  if ($('pace-value')) settings.pace = Number($('pace-value').dataset.pace);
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

const hostStorage = 'reindeer-royale-host';
let roomOpening = false;

function roomLink(code) {
  const link = new URL(location.href);
  link.searchParams.set('room',code);
  link.hash = '';
  return link.href;
}

function detachRoom() {
  const code = liveRoom.snapshot.code;
  liveRoom.close();
  liveRoom = null;
  $('room-bar').hidden = true;
  $('race-main').disabled = false;
  try {
    if (JSON.parse(sessionStorage.getItem(hostStorage))?.code === code) sessionStorage.removeItem(hostStorage);
  } catch {}
  const link = new URL(location.href);
  link.searchParams.delete('room');
  history.replaceState(null,'',link);
}

function roomEnded() {
  home();
  openModal('room-ended','Room closed','<p>The host ended the room or the room expired.</p>');
}

function drawRoom(snapshot, initial = false) {
  if (snapshot.phase === 'ended') { roomEnded(); return; }
  const newRound = round !== snapshot.round;
  const corrected = !newRound && snapshot.rolls.length < state.rolls;
  if (newRound) {
    clearTimer();
    closeCallPlayed = false;
    round = snapshot.round;
    state = createRace();
    phase = 'ready';
    if (modalKind === 'results' && $('modal').open) $('modal').close();
  }
  if (!initial && !newRound && phase === snapshot.phase && countdown === snapshot.countdown && state.rolls === snapshot.rolls.length) return;
  if (corrected) state = createRace();
  const previous = state;
  const previousPhase = phase;
  let priorRoll = state;
  for (const dice of snapshot.rolls.slice(state.rolls)) {
    priorRoll = state;
    state = applyRoll(state,dice[0]+dice[1],referenceRules,dice);
  }
  phase = snapshot.phase;
  countdown = snapshot.countdown;
  if (phase === 'paused' && previousPhase !== 'paused') stopSanta();
  const singleRoll = !initial && !corrected && state.rolls === previous.rolls+1;
  if (singleRoll || (!initial && state.finished && previousPhase !== 'finished')) announceRoll(priorRoll);
  else if (!initial && previousPhase === 'countdown' && phase === 'running') {
    chime([523,784]);
    say('off');
  }
  render(singleRoll);
  if (phase === 'finished' && previousPhase !== 'finished') {
    timer = setTimeout(showResults, singleRoll ? movementTime()+110 : 0);
  }
}

function attachRoom(snapshot,hostKey) {
  clearTimer();
  closeCallPlayed = false;
  state = createRace();
  round = snapshot.round;
  phase = 'ready';
  game = {number:snapshot.number,pace:snapshot.pace};
  $('room-bar').hidden = false;
  $('room-role').textContent = hostKey ? 'Hosting room' : 'Watching room';
  $('room-code').textContent = snapshot.code;
  $('room-note').textContent = '';
  $('room-leave').textContent = hostKey ? 'End room' : 'Leave';
  history.replaceState(null,'',roomLink(snapshot.code));
  if (hostKey) {
    try { sessionStorage.setItem(hostStorage,JSON.stringify({code:snapshot.code,hostKey})); } catch {}
  }
  if ($('modal').open) $('modal').close();
  let initial = true;
  liveRoom = new LiveRoom(snapshot,hostKey,{
    draw:frame => { drawRoom(frame,initial); initial = false; },
    report:message => { $('room-note').textContent = message; },
    expired:roomEnded,
  });
  liveRoom.start();
}

async function roomCommand(action) {
  const current = liveRoom;
  if (!action || !current?.hostKey || current.commandPending) return;
  $('race-main').disabled = true;
  const nextButton = $('result-next');
  if (nextButton) nextButton.disabled = true;
  try {
    await current.command(action);
  } catch (error) {
    if (error.status === 404) roomEnded();
    else {
      const message = error.message || 'Could not update the room.';
      $('room-note').textContent = message;
      if ($('modal').open && modalKind === 'results') $('announcements').textContent = message;
    }
  } finally {
    if (liveRoom === current) $('race-main').disabled = false;
    if (nextButton) nextButton.disabled = false;
  }
}

function leaveRoom() {
  if (!liveRoom.hostKey) home();
  else if (window.confirm('End this room for everyone?')) roomCommand('end');
}

function openRoomPicker(code = '') {
  const games = Array.from({length:15}, (_,index) => '<option value="' + (index+1) + '">Recorded Game ' + (index+1) + '</option>').join('');
  openModal('rooms','Live Room',
    '<p>Host a race, or enter a friend’s room code to watch it live.</p>'
    + '<form id="join-room-form" class="room-form"><label for="join-code">Room code</label>'
    + '<input id="join-code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" required>'
    + '<button class="primary">Join Room</button></form>'
    + '<form id="create-room-form" class="room-form"><label for="room-game">Game to host</label>'
    + '<select id="room-game"><option value="0">Randomized Game</option>' + games + '</select>'
    + '<button>Create Room</button></form><p id="room-message" role="status"></p>');
  $('join-code').value = code;
  if (code) $('join-code').focus();
  $('join-room-form').onsubmit = event => {
    event.preventDefault();
    openRoom({action:'view',code:normalizeCode($('join-code').value)});
  };
  $('create-room-form').onsubmit = event => {
    event.preventDefault();
    openRoom({action:'create',number:Number($('room-game').value),pace:settings.pace*1000});
  };
}

async function openRoom(request, rememberedHost) {
  if (roomOpening) return;
  roomOpening = true;
  useAudio();
  const buttons = [...$('modal-body').querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  if ($('room-message')) $('room-message').textContent = 'Connecting…';
  try {
    const result = await roomRequest(request);
    if (phase === 'home' && !liveRoom) attachRoom(result.room,result.hostKey || rememberedHost);
  } catch (error) {
    if (rememberedHost && error.status === 404) {
      try { sessionStorage.removeItem(hostStorage); } catch {}
    }
    if (!liveRoom && (rememberedHost || modalKind === 'rooms')) {
      if (!$('room-message')) openRoomPicker(request.code);
      $('room-message').textContent = error.message || 'Could not connect to the room.';
    }
  } finally {
    buttons.forEach(button => { button.disabled = false; });
    roomOpening = false;
  }
}

$('live').onclick = () => openRoomPicker();
$('room-leave').onclick = leaveRoom;
$('room-invite').onclick = () => {
  const {code} = liveRoom.snapshot;
  openModal('invite','Invite friends',
    '<p>Share this link or give your friends the room code <strong>' + code + '</strong>.</p>'
    + '<div class="room-form"><label for="room-link">Invite link</label><input id="room-link" readonly>'
    + '<button type="button" id="copy-invite">Copy link</button></div><p id="copy-status" role="status"></p>');
  $('room-link').value = roomLink(code);
  $('copy-invite').onclick = async () => {
    const input = $('room-link');
    const status = $('copy-status');
    input.select();
    try { await navigator.clipboard.writeText(input.value); status.textContent = 'Link copied.'; }
    catch { status.textContent = 'Copy the selected link to share it.'; }
  };
};
document.addEventListener('visibilitychange',() => { if (!document.hidden) liveRoom?.refresh(); });
window.addEventListener('online',() => liveRoom?.refresh());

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
const invitedCode = normalizeCode(new URL(location.href).searchParams.get('room') || '');
if (invitedCode) {
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(hostStorage)); } catch {}
  if (saved?.code === invitedCode) openRoom({action:'view',code:invitedCode},saved.hostKey);
  else openRoomPicker(invitedCode);
}
if (navigator.getGamepads) {
  try { navigator.getGamepads(); watchController(); } catch {}
}
