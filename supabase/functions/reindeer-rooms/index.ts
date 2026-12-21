import {makeRecording} from '../../../engine.mjs';

type Dice = [number, number];
type Room = {
  code: string;
  host_hash: string;
  game_number: number;
  pace_ms: number;
  races: Dice[][];
  round: number;
  revision: number;
  started_ms: number | null;
  elapsed_ms: number;
  phase: 'ready' | 'running' | 'paused' | 'ended';
  expires_at: string;
};

const countdownMs = 2280;
const roomAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const url = Deno.env.get('SUPABASE_URL') + '/rest/v1/';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Cache-Control': 'no-store',
};

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}

function failed(message: string, status: number) {
  return respond({error:message}, status);
}

function database(path: string, method = 'GET', body?: unknown) {
  return fetch(url + path, {
    method,
    headers: {
      apikey:serviceKey,
      Authorization:'Bearer ' + serviceKey,
      'Content-Type':'application/json',
      Prefer:'return=representation',
    },
    body:body === undefined ? undefined : JSON.stringify(body),
  });
}

function roomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => roomAlphabet[byte & 31]).join('');
}

async function hashKey(key: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function timeline(room: Room, now: number) {
  const elapsed = room.elapsed_ms + (room.started_ms === null ? 0 : Math.max(0, now - room.started_ms));
  const tape = room.races[room.round - 1];
  const rollCount = Math.max(0, Math.min(tape.length, Math.floor((elapsed - countdownMs) / room.pace_ms)));
  const finished = rollCount === tape.length && room.phase !== 'ended';
  const phase = finished ? 'finished' : room.phase === 'running' && elapsed < countdownMs ? 'countdown' : room.phase;
  return {elapsed, rollCount, phase, tape};
}

function snapshot(room: Room, now = Date.now()) {
  const frame = timeline(room, now);
  return {
    code:room.code, number:room.game_number, pace:room.pace_ms,
    round:room.round, revision:room.revision, phase:frame.phase,
    countdown:frame.phase === 'countdown' ? Math.ceil((countdownMs - frame.elapsed) / 760) : 0,
    rolls:frame.tape.slice(0, frame.rollCount),
  };
}

async function create(number: unknown, pace: unknown) {
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 0 || number > 15 ||
      typeof pace !== 'number' || pace < 500 || pace > 5000 || pace % 500 !== 0) {
    return failed('Choose a valid game and race pace.',400);
  }
  const hostKey = crypto.randomUUID();
  const hostHash = await hashKey(hostKey);
  const races = makeRecording(number);
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await database('rpc/reindeer_create_room', 'POST', {
      p_code:roomCode(), p_host_hash:hostHash, p_game_number:number,
      p_pace_ms:number ? 2000 : pace, p_races:races,
    });
    const data = await res.json();
    if (res.ok) return respond({hostKey, room:snapshot(data)});
    if (data.code === '23505') continue;
    if (data.code === 'P0001') return failed('Rooms are at capacity. Please try again later.',503);
    console.error('Room creation failed',res.status,data.code);
    break;
  }
  return failed('Could not create a room. Please try again.',503);
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
  if (request.method !== 'POST') return failed('Use POST for room requests.',405);
  try {
    const raw = await request.text();
    if (raw.length > 1000) return failed('Room request is too large.',413);
    let body;
    try { body = JSON.parse(raw); } catch { return failed('Invalid room request.',400); }
    if (!body || typeof body.action !== 'string') return failed('Choose a room action.',400);
    const {action, code, hostKey, revision} = body;
    if (action === 'create') return await create(body.number,body.pace);
    if (typeof code !== 'string' || !/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return failed('Enter an eight-character room code.',400);
    const path = 'reindeer_rooms?code=eq.' + code;
    const res = await database(path);
    if (!res.ok) return failed('The room service is temporarily unavailable.',503);
    const [room] = await res.json() as Room[];
    const now = Date.now();
    if (!room || Date.parse(room.expires_at) <= now) return failed('This room was not found or has expired.',404);
    if (action === 'view') return respond({room:snapshot(room,now)});
    if (typeof hostKey !== 'string' || hostKey.length !== 36 || await hashKey(hostKey) !== room.host_hash) {
      return failed('Only the host can control this room.',403);
    }
    if (revision !== room.revision) return respond({room:snapshot(room,now)},409);
    const frame = timeline(room,now);
    const change: Partial<Room> = {revision:room.revision+1};
    if (action === 'start' && frame.phase === 'ready') {
      Object.assign(change,{phase:'running',started_ms:now});
    } else if (action === 'pause' && ['running','countdown'].includes(frame.phase)) {
      Object.assign(change,{phase:'paused',elapsed_ms:frame.elapsed,started_ms:null});
    } else if (action === 'resume' && frame.phase === 'paused') {
      Object.assign(change,{phase:'running',started_ms:now});
    } else if (action === 'next' && frame.phase === 'finished' && room.round < 4) {
      Object.assign(change,{phase:'ready',round:room.round+1,elapsed_ms:0,started_ms:null});
    } else if (action === 'end' && room.phase !== 'ended') {
      Object.assign(change,{phase:'ended',elapsed_ms:frame.elapsed,started_ms:null,expires_at:new Date(now+600_000).toISOString()});
    } else {
      return respond({room:snapshot(room,now)},409);
    }
    const write = await database(path + '&revision=eq.' + room.revision,'PATCH',change);
    if (!write.ok) return failed('Could not update the race. Please try again.',503);
    const [updated] = await write.json() as Room[];
    if (!updated) return failed('The room changed. Please try again.',409);
    return respond({room:snapshot(updated)});
  } catch {
    return failed('The room service is temporarily unavailable.',503);
  }
});
