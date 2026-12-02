// Source-level checks that Withdraw Money is part of the shared savings-goal UI, not per-goal code.
// Run with:  node frontend-react/tests/withdraw-ui.test.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', 'src', p), 'utf8');

const page = read('pages/SavingsGoals.jsx');
const actions = read('components/SavingsGoalActions.jsx');
const modal = read('components/WithdrawMoneyModal.jsx');

// every goal card is produced by ONE goals.map(...) and renders the shared action row
const mapStart = page.indexOf('goals.map(');
assert.ok(mapStart > 0, 'cards are rendered from goals.map');
const afterMap = page.slice(mapStart);
assert.ok(/<SavingsGoalActions[\s\S]*?goal=\{goal\}/.test(afterMap), 'each card renders <SavingsGoalActions goal={goal} />');
assert.strictEqual((page.match(/<SavingsGoalActions/g) || []).length, 1, 'a single shared action row');

// the action row always offers Withdraw (only disabled when nothing is saved)
assert.ok(actions.includes('Withdraw') && actions.includes('onWithdraw(goal)'));
assert.ok(/disabled=\{!hasSavings\}/.test(actions));

// the dialog works from whatever goal it is given and posts to the generic endpoint
assert.ok(modal.includes('/api/savings/${withdrawGoal._id}/withdrawals'));
assert.ok(/<WithdrawMoneyModal[\s\S]*?goal=\{withdrawGoal\}/.test(page));

// nothing is hard-coded to a particular goal
for (const src of [actions, modal]) {
  assert.ok(!/goal\.(name|_id)\s*===/.test(src) && !/_id\s*===\s*['"]/.test(src), 'no per-goal conditions');
}
console.log('WITHDRAW UI STRUCTURE TESTS PASSED');
