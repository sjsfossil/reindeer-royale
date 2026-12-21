import assert from 'node:assert/strict';
import test from 'node:test';
import {applyRoll,createRace,finishRace,getRanks,isCloseFinish,referenceRules,seeded} from './engine.mjs';

test('close-finish commentary needs two late contenders within one space',()=>{
  assert.equal(isCloseFinish([10,10,3,2,0,0,0,0,0],referenceRules),false);
  assert.equal(isCloseFinish([11,10,3,2,0,0,0,0,0],referenceRules),true);
  assert.equal(isCloseFinish([12,10,3,2,0,0,0,0,0],referenceRules),false);
  assert.equal(isCloseFinish([14,14,3,2,0,0,0,0,0],referenceRules),true);
  assert.equal(isCloseFinish([15,14,3,2,0,0,0,0,0],referenceRules),false);
});

test('shared dice sums pair up and a different result resets the bonus',()=>{
  let state=createRace();
  const totals=[2,3,3,2,7,2,3];
  const distances=[1,5,6,10,10,11,15];
  for(const [index,total] of totals.entries()){
    state=applyRoll(state,total,referenceRules);
    assert.equal(state.positions[0],distances[index]);
  }
  assert.equal(state.eyes,3);
  assert.equal(state.finished,true);
});

test('third reindeer closes predictions, with no roll accepted after the finish',()=>{
  const rules={...referenceRules,finish:5,cutoff:2};
  let state=createRace();
  for(const total of [6,6,7,7,8]) state=applyRoll(state,total,rules);
  assert.equal(state.closed,false);
  state=applyRoll(state,8,rules);
  assert.equal(state.closed,true);
  assert.equal(state.finished,false);
  for(const total of [6,6]) state=applyRoll(state,total,rules);
  assert.equal(state.positions[3],6);
  assert.equal(state.finished,true);
  assert.equal(applyRoll(state,7,rules),state);
});

test('competition rank pays every tied second for place and show',()=>{
  const ranks=getRanks([15,12,12,11,8,8,5,4,3]);
  assert.deepEqual(ranks,[1,2,2,4,5,5,7,8,9]);
});

test('seeded races are reproducible and live simulations match subsequent real rolls',()=>{
  const rules=referenceRules;
  const initial=applyRoll(createRace(),2,rules);
  const simulation=Array(9);
  const count=finishRace(initial,rules,seeded(47),simulation);
  let state=initial;
  const replay=seeded(47);
  while(!state.finished){
    const draw=Math.floor(replay()*36);
    state=applyRoll(state,2+Math.floor(draw/6)+draw%6,rules);
  }
  assert.equal(state.rolls,count);
  assert.deepEqual(state.positions,simulation);
});

test('one million default races agree with the supplied opening odds',()=>{
  const random=seeded(20261219), start=createRace(), positions=Array(9), ranks=Array(9);
  let rolls=0;
  const count=1000000;
  const outcomes=Array.from({length:9},()=>[0,0,0]);
  for(let i=0;i<count;i++){
    rolls+=finishRace(start,referenceRules,random,positions);
    getRanks(positions,ranks);
    for(const [index,rank] of ranks.entries()){
      for(let threshold=1;threshold<=3;threshold++){
        if(rank<=threshold) outcomes[index][threshold-1]++;
      }
    }
  }
  const reference=[
    [.048282,.127522,.206482], [.047973,.126584,.205795], [.110365,.254894,.381096],
    [.182407,.390722,.549643], [.221395,.478313,.655352], [.183778,.391653,.549811],
    [.110289,.254656,.380484], [.047792,.126871,.205575], [.047719,.126764,.205789],
  ];
  for(const [index,rates] of reference.entries()){
    for(const [level,rate] of rates.entries()) assert.ok(Math.abs(outcomes[index][level]/count-rate)<.0025);
  }
  assert.ok(Math.abs(rolls/count-63.988375)<.10);
});
