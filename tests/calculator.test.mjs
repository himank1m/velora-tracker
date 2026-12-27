import assert from 'node:assert/strict';
import test from 'node:test';
import { initial, calculate, shortcutFor } from '../src/services/calculator.mjs';

const run = input => [...input].reduce(calculate, initial);

test('basic calculator uses sequential arithmetic and rounds decimal noise', () => {
  assert.equal(run('8+4*2=').display, '24');
  assert.equal(run('0.1+0.2=').display, '0.3');
  assert.equal(run('6+*3=').display,'18');
  assert.equal(run('5±/2=').display,'-2.5');
  assert.equal(run('8/2=9').display,'9');
  assert.equal(calculate(run('125'), 'Backspace').display,'12');
});

test('relative percentages and error recovery', () => {
  assert.equal(run('200-15%=').display,'170');
  assert.equal(run('200*15%=').display,'30');
  assert.equal(run('15%').display,'0.15');
  assert.equal(run('1/0=').error,'Cannot divide by zero');
  assert.equal(run('1/0=7+1=').display,'8');
  assert.deepEqual(calculate(run('123+'), 'AC'),initial);
});

test('shortcuts preserve normal typing, Spotlight and common browser commands', () => {
  assert.equal(shortcutFor({key:'F9'}),'F9');
  assert.equal(shortcutFor({key:'C',altKey:true,shiftKey:true}),'Alt+Shift+C');
  assert.equal(shortcutFor({key:'k',metaKey:true}),'');
  assert.equal(shortcutFor({key:'r',ctrlKey:true}),'');
  assert.equal(shortcutFor({key:'9'}),'');
  assert.equal(shortcutFor({key:'c'}),'');
});
