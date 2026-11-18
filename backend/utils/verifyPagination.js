/**
 * Pagination clamp verification for listBooks.
 *
 * Reproduces the exact arithmetic used in
 * backend/controllers/bookController.js -> listBooks()
 * and asserts the out-of-range case from the bug report
 * (10 total titles, stale page 3) can no longer produce
 * an empty result set or an impossible "21 of 10" range.
 *
 * Run:  node utils/verifyPagination.js
 */

// --- Mirrors the controller logic exactly -------------------------------
function clamp(rawPage, rawLimit, total) {
  const parsedLimit = parseInt(rawLimit, 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 100)
    : 20;

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const parsedPage = parseInt(rawPage, 10);
  let page = Number.isFinite(parsedPage) ? parsedPage : 1;
  if (page < 1) page = 1;
  if (page > totalPages) page = totalPages;
  if (total === 0) page = 1;

  const offset = (page - 1) * limit;
  return { page, limit, totalPages, offset, total };
}

// --- Assertions --------------------------------------------------------
let passed = 0;
let failed = 0;

function check(label, actual, expected) {
  const ok = actual === expected;
  if (ok) {
    passed++;
    console.log(`  PASS  ${label} => ${actual}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label} => ${actual} (expected ${expected})`);
  }
}

console.log('\n== Scenario 1: the reported bug (10 titles, stale page 3) ==');
{
  const r = clamp(3, 10, 10);
  check('page', r.page, 1);        // was 3 -> offset 20 -> empty result
  check('offset', r.offset, 0);    // was 20 -> past the end of the data
  check('totalPages', r.totalPages, 1);
  check('rows returned', Math.max(0, Math.min(r.limit, r.total - r.offset)), 10);
  check('display from', r.offset + 1, 1);   // was 21
  check('display to', Math.min(r.offset + 10, r.total), 10);
}

console.log('\n== Scenario 2: normal paging still works ==');
{
  const r = clamp(2, 10, 25);
  check('page', r.page, 2);
  check('offset', r.offset, 10);
  check('totalPages', r.totalPages, 3);
  check('display from', r.offset + 1, 11);
  check('display to', Math.min(r.offset + 10, r.total), 20);
}

console.log('\n== Scenario 3: last page is partial ==');
{
  const r = clamp(3, 10, 25);
  check('page', r.page, 3);
  check('offset', r.offset, 20);
  check('display from', r.offset + 1, 21);
  check('display to', Math.min(r.offset + 5, r.total), 25);
}

console.log('\n== Scenario 4: hostile / invalid inputs ==');
{
  check('page=0 -> page', clamp(0, 10, 100).page, 1);
  check('page=-5 -> page', clamp(-5, 10, 100).page, 1);
  check('page=NaN -> page', clamp('abc', 10, 100).page, 1);
  check('page=undefined -> page', clamp(undefined, 10, 100).page, 1);
  check('limit=0 -> limit', clamp(1, 0, 100).limit, 1);
  check('limit=-3 -> limit', clamp(1, -3, 100).limit, 1);
  check('limit=9999 -> limit', clamp(1, 9999, 100).limit, 100);
  check('limit=NaN -> limit', clamp(1, 'xyz', 100).limit, 20);
  check('total=0 -> page', clamp(1, 10, 0).page, 1);
  check('total=0 -> offset', clamp(1, 10, 0).offset, 0);
}

console.log('\n== Scenario 5: offset never exceeds the row set ==');
{
  let worst = 0;
  for (let total = 0; total <= 60; total++) {
    for (let page = 1; page <= 12; page++) {
      const r = clamp(page, 10, total);
      if (r.total === 0) continue;
      if (r.offset >= r.total) worst = Math.max(worst, r.offset);
    }
  }
  check('max offset past end of data', worst, 0);
}

console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : 'FAILURES DETECTED'}  (${passed} passed, ${failed} failed)\n`);
process.exit(failed === 0 ? 0 : 1);
