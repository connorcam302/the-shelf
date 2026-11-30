import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INTRO_STEPS, drawStepState, introStepDone, parseIntroStep, readyShelves, type IntroFacts } from './intro-tour';
import { ROOM_PANELS } from './room-panels';

const facts = (change: Partial<IntroFacts> = {}): IntroFacts => ({
  sizes: { game: 0, film: 0, music: 0 }, minimum: 5, joined: [], open: ['game', 'film', 'music'], customised: false, ...change,
});

test('a new member starts with every setup step still to do', () => {
  assert.equal(introStepDone('shelf', facts()), false);
  assert.equal(introStepDone('draw', facts()), false);
  assert.equal(introStepDone('customise', facts()), false);
  for (const id of ['welcome', 'room', 'friends', 'done'] as const) assert.equal(introStepDone(id, facts()), true);
});

test('one shelf at the club minimum is enough to take part', () => {
  assert.deepEqual(readyShelves(facts({ sizes: { game: 4, film: 5, music: 0 } })), ['film']);
  assert.equal(introStepDone('shelf', facts({ sizes: { game: 4, film: 0, music: 0 } })), false);
  assert.equal(introStepDone('shelf', facts({ sizes: { game: 3, film: 0, music: 0 }, minimum: 3 })), true);
});

test('the draw step knows whether you can join yet', () => {
  assert.equal(drawStepState(facts()), 'fill-first');
  assert.equal(drawStepState(facts({ sizes: { game: 5, film: 0, music: 0 } })), 'can-join');
  // A full shelf only helps if its own draw is open.
  assert.equal(drawStepState(facts({ sizes: { game: 5, film: 0, music: 0 }, open: ['film'] })), 'fill-first');
  assert.equal(drawStepState(facts({ open: [] })), 'none-open');
  assert.equal(drawStepState(facts({ joined: ['music'] })), 'in');
});

test('saved steps outside the tour start it again from the welcome', () => {
  assert.equal(parseIntroStep('3'), 3);
  for (const value of [null, '', '-1', '1.5', String(INTRO_STEPS.length), 'abc']) assert.equal(parseIntroStep(value), 0);
});

test('the tour only walks to places, never to panel routes', () => {
  const panels = new Set<string>(Object.values(ROOM_PANELS).map(panel => panel.href));
  for (const step of INTRO_STEPS) if (step.place) assert.equal(panels.has(step.place), false, `${step.id} navigates to a panel route`);
});
