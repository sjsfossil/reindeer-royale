export const racers = [
  {name:'Dasher', dice:'2/3', color:'#8ba9ff', bonus:3},
  {name:'Dancer', dice:'4', color:'#81c2f5', bonus:3},
  {name:'Prancer', dice:'5', color:'#f1a86c', bonus:2},
  {name:'Vixen', dice:'6', color:'#ef8794', bonus:1},
  {name:'Rudolph', dice:'7', color:'#f4c76f', bonus:0},
  {name:'Comet', dice:'8', color:'#f092a4', bonus:1},
  {name:'Cupid', dice:'9', color:'#f3a575', bonus:2},
  {name:'Donner', dice:'10', color:'#8bceaa', bonus:3},
  {name:'Blitzen', dice:'11/12', color:'#b6a7f7', bonus:3},
];

export const referenceRules = {finish:15, cutoff:10, crossings:3, bonuses:racers.map(racer=>racer.bonus)};
const mapping = [0,0,1,2,3,4,5,6,7,8,8];
const diePairs = Array.from({length:36}, (_, index)=>[1+Math.floor(index/6), 1+index%6]);

export function seeded(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), value | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

export function throwDice(random = Math.random) {
  return diePairs[Math.floor(random()*36)];
}

export function makeRecording(number) {
  return Array.from({length:4}, (_, index) => {
    const random = number ? seeded(12252026 + number * 5381 + index * 4099) : Math.random;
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

export function createRace() {
  return {positions:Array(9).fill(0), last:-1, eligible:false, rolls:0, passed:0, closed:false,
    finished:false, eyes:0, cars:0, dice:null, total:null, step:0};
}

function advance(positions, racer, eligible, rules) {
  const step = 1 + (eligible ? rules.bonuses[racer] : 0);
  positions[racer] += step;
  return step;
}

export function applyRoll(state, total, rules, dice = null) {
  if (state.finished || !Number.isInteger(total) || total < 2 || total > 12) return state;
  const racer = mapping[total-2];
  const bonus = racer === state.last && state.eligible;
  const positions = state.positions.slice();
  const step = advance(positions, racer, bonus, rules);
  const passed = positions.filter(position=>position>=rules.cutoff).length;
  const finished = positions[racer] >= rules.finish;
  return {positions, last:racer, eligible:!bonus, step, total, dice, passed, finished,
    closed:finished || passed>=rules.crossings, rolls:state.rolls+1,
    eyes:state.eyes+Number(total===2), cars:state.cars+Number(total===12)};
}

export function finishRace(start, rules, random, positions = Array(9)) {
  for (let index=0; index<9; index++) positions[index] = start.positions[index];
  let {last, eligible, rolls, finished} = start;
  while (!finished) {
    const dice = throwDice(random);
    const racer = mapping[dice[0]+dice[1]-2];
    const bonus = racer === last && eligible;
    advance(positions, racer, bonus, rules);
    rolls++;
    eligible = !bonus;
    last = racer;
    finished = positions[racer]>=rules.finish;
  }
  return rolls;
}

export function getRanks(positions, ranks = Array(9)) {
  for (let index=0; index<9; index++) {
    let rank=1;
    for (const position of positions) if (position>positions[index]) rank++;
    ranks[index]=rank;
  }
  return ranks;
}

export function isCloseFinish(positions, rules) {
  const leader = Math.max(...positions);
  return leader >= rules.finish - 4 && leader < rules.finish
    && positions.filter(position => position >= leader - 1).length >= 2;
}
